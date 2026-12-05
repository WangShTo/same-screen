import type { Connection, ConnectionContext, WSMessage } from 'partyserver'
import { YServer } from 'y-partyserver'
import { applyUpdate, Doc, encodeStateAsUpdate } from 'yjs'
import {
  base64ToBytes,
  decodeStoredPayload,
  encodeStoredPayload,
  gunzipBytes,
  gzipBytes,
} from './codec'

type StoredUpdateEntry = { seq: number; t: number; u: string; z?: 1 }
type StoredSnapshotEntry = { seq: number; t: number; s: string; z?: 1 }
type LegacyReplayStore = { startedAt: number; log: StoredUpdateEntry[]; snaps: StoredSnapshotEntry[] }

type ReplayMeta = {
  startedAt: number
  seq: number
  lastT: number
  lastActivityAt: number
}

type DocMeta = {
  chunks: number
  compressed: boolean
  rawBytes: number
  storedBytes: number
  updatedAt: number
}

type PendingEntry = { seq: number; t: number; bytes: Uint8Array }

const SNAPSHOT_EVERY_MS = 30_000
const SNAPSHOT_EVERY_UPDATES = 50
const MAX_ENTRIES = 4000
const MAX_SNAPSHOTS = 20
const FLUSH_DELAY_MS = 1500
/** Cloudflare DO storage 批量 put/delete 上限为 128 个 key */
const STORAGE_BATCH = 128
/** 主文档分块大小（64 KiB），远离 128 KiB 单值硬限制 */
const DOC_CHUNK_BYTES = 64 * 1024
/** 单条编码后落盘值上限（base64 字符数近似字节数） */
const MAX_STORED_VALUE_BYTES = 110 * 1024
const MAX_LOG_RAW_BYTES = 256 * 1024
const MAX_FLUSH_RETRIES = 3

/** 单房最大同时在线连接数 & 单条 WebSocket 消息上限 */
const MAX_ROOM_PEERS = 20
const MAX_WS_MESSAGE_BYTES = 512 * 1024

/** 闲置 24 小时压实回放碎片（保留源文档与 1 份压缩关键帧），闲置 7 天整房回收 */
const COMPACT_AFTER_MS = 24 * 60 * 60 * 1000
const EXPIRE_AFTER_MS = 7 * 24 * 60 * 60 * 1000

const DOC_META_KEY = 'doc:meta'
const DOC_CHUNK_PREFIX = 'doc:chunk:'
const META_KEY = 'replay:meta'
const LEGACY_KEY = 'replay'
const LOG_PREFIX = 'replay:log:'
const SNAP_PREFIX = 'replay:snap:'

const entryKey = (prefix: string, seq: number): string => `${prefix}${String(seq).padStart(6, '0')}`
const chunkKey = (index: number): string => `${DOC_CHUNK_PREFIX}${String(index).padStart(4, '0')}`

function messageByteLength(message: WSMessage): number {
  if (typeof message === 'string') return message.length * 2
  return message.byteLength
}

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  let total = 0
  for (const c of chunks) total += c.byteLength
  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.byteLength
  }
  return out
}

/**
 * 一个房间 = 一个 Durable Object。
 *
 * - 启用 WebSocket Hibernation（`hibernate: true`），空闲自动休眠省内存与计费。
 * - 主文档通过 `onLoad` / `onSave` 经 gzip 无损压缩 + 64 KiB 分块落盘 DO SQLite。
 * - 回放日志落盘即清空内存缓冲，实例只保留整数 seq 索引，不把 4000 条 update 长期滞留内存。
 * - 末人断开时 `onClose` 立即强刷；闲置 24h 自动压实回放碎片，闲置 7 天 `onAlarm` 整房回收。
 */
export class Room extends YServer {
  static options = { hibernate: true }

  #startedAt = Date.now()
  #lastActivityAt = Date.now()
  #seq = 0
  #lastT = 0
  #sinceSnap = 0
  #lastSnapAt = Date.now()
  #docChunks = 0

  #logSeqs: number[] = []
  #snapSeqs: number[] = []
  #dirtyLogs: PendingEntry[] = []
  #dirtySnaps: PendingEntry[] = []
  #prunedLogSeqs: number[] = []
  #prunedSnapSeqs: number[] = []

  #flushTimer: ReturnType<typeof setTimeout> | null = null
  #flushing = false
  #flushFailures = 0
  #alarmTargetAt = 0

  async onLoad(): Promise<Doc | void> {
    const meta = await this.ctx.storage.get<DocMeta>(DOC_META_KEY)
    if (meta && meta.chunks > 0) {
      this.#docChunks = meta.chunks
      this.#lastActivityAt = Math.max(this.#lastActivityAt, meta.updatedAt || 0)
      const listed = await this.ctx.storage.list<Uint8Array>({ prefix: DOC_CHUNK_PREFIX })
      const ordered: Uint8Array[] = []
      for (let i = 0; i < meta.chunks; i++) {
        const piece = listed.get(chunkKey(i))
        if (!piece) {
          console.error(`[room] ${this.name} 缺少主文档分块 ${i}/${meta.chunks}`)
          ordered.length = 0
          break
        }
        ordered.push(piece)
      }
      if (ordered.length === meta.chunks) {
        try {
          const packed = concatChunks(ordered)
          const raw = meta.compressed ? await gunzipBytes(packed) : packed
          const doc = new Doc()
          applyUpdate(doc, raw)
          return doc
        } catch (err) {
          console.error(`[room] ${this.name} 主文档解压失败，尝试从回放恢复`, err)
        }
      }
    }

    // 兼容历史房间：没有 doc:meta 时从最新回放快照 + 后续 update 还原
    const [snapsMap, logsMap] = await Promise.all([
      this.ctx.storage.list<StoredSnapshotEntry>({ prefix: SNAP_PREFIX }),
      this.ctx.storage.list<StoredUpdateEntry>({ prefix: LOG_PREFIX }),
    ])
    if (snapsMap.size === 0 && logsMap.size === 0) return

    const doc = new Doc()
    const snaps = [...snapsMap.values()].sort((a, b) => a.seq - b.seq)
    const latestSnap = snaps[snaps.length - 1]
    let fromSeq = -1
    if (latestSnap) {
      const b64 = await decodeStoredPayload(latestSnap.s, latestSnap.z)
      applyUpdate(doc, base64ToBytes(b64))
      fromSeq = latestSnap.seq
    }
    const logs = [...logsMap.values()].sort((a, b) => a.seq - b.seq)
    for (const entry of logs) {
      if (entry.seq <= fromSeq) continue
      const b64 = await decodeStoredPayload(entry.u, entry.z)
      applyUpdate(doc, base64ToBytes(b64))
    }
    return doc
  }

  async onSave(): Promise<void> {
    const raw = encodeStateAsUpdate(this.document)
    const rawBytes = raw.byteLength
    let packed = raw
    let compressed = false
    if (rawBytes >= 512) {
      try {
        const gz = await gzipBytes(raw)
        if (gz.byteLength < rawBytes) {
          packed = gz
          compressed = true
        }
      } catch {
        // 压缩异常时退回原样存储
      }
    }

    const totalChunks = Math.max(1, Math.ceil(packed.byteLength / DOC_CHUNK_BYTES))
    const prevChunks = this.#docChunks
    const now = Date.now()
    this.#lastActivityAt = now

    const writes: [string, DocMeta | Uint8Array][] = [
      [
        DOC_META_KEY,
        {
          chunks: totalChunks,
          compressed,
          rawBytes,
          storedBytes: packed.byteLength,
          updatedAt: now,
        },
      ],
    ]
    for (let i = 0; i < totalChunks; i++) {
      const start = i * DOC_CHUNK_BYTES
      const end = Math.min(start + DOC_CHUNK_BYTES, packed.byteLength)
      writes.push([chunkKey(i), packed.slice(start, end)])
    }

    for (let i = 0; i < writes.length; i += STORAGE_BATCH) {
      const batch: Record<string, DocMeta | Uint8Array> = {}
      for (const [k, v] of writes.slice(i, i + STORAGE_BATCH)) batch[k] = v
      await this.ctx.storage.put(batch)
    }

    if (prevChunks > totalChunks) {
      const stale: string[] = []
      for (let i = totalChunks; i < prevChunks; i++) stale.push(chunkKey(i))
      for (let i = 0; i < stale.length; i += STORAGE_BATCH) {
        await this.ctx.storage.delete(stale.slice(i, i + STORAGE_BATCH))
      }
    }
    this.#docChunks = totalChunks
    await this.#scheduleAlarm(now + COMPACT_AFTER_MS)
  }

  async onStart() {
    await super.onStart()

    const meta = await this.ctx.storage.get<ReplayMeta>(META_KEY)
    const [savedLogs, savedSnaps] = await Promise.all([
      this.ctx.storage.list<StoredUpdateEntry>({ prefix: LOG_PREFIX }),
      this.ctx.storage.list<StoredSnapshotEntry>({ prefix: SNAP_PREFIX }),
    ])

    if (savedLogs.size > 0 || savedSnaps.size > 0) {
      this.#logSeqs = [...savedLogs.values()].map((e) => e.seq).sort((a, b) => a - b)
      this.#snapSeqs = [...savedSnaps.values()].map((s) => s.seq).sort((a, b) => a - b)
      let maxT = 0
      for (const entry of savedLogs.values()) {
        if (entry.t > maxT) maxT = entry.t
      }
      for (const snap of savedSnaps.values()) {
        if (snap.t > maxT) maxT = snap.t
      }
      this.#lastT = Math.max(meta?.lastT ?? 0, maxT)
      if (meta) {
        this.#startedAt = meta.startedAt
        this.#lastActivityAt = Math.max(this.#lastActivityAt, meta.lastActivityAt || 0)
      }
      this.#seq = Math.max(meta?.seq ?? 0, this.#maxStoredSeq() + 1)
    } else if (meta) {
      this.#startedAt = meta.startedAt
      this.#seq = meta.seq
      this.#lastT = meta.lastT ?? 0
      this.#lastActivityAt = Math.max(this.#lastActivityAt, meta.lastActivityAt || 0)
    } else {
      const legacy = await this.ctx.storage.get<LegacyReplayStore>(LEGACY_KEY)
      if (legacy) {
        this.#startedAt = legacy.startedAt
        const legacyLogs = legacy.log ?? []
        const legacySnaps = legacy.snaps ?? []
        const writes: [string, StoredUpdateEntry | StoredSnapshotEntry | ReplayMeta][] = []
        for (const item of legacyLogs) {
          this.#logSeqs.push(item.seq)
          if (item.t > this.#lastT) this.#lastT = item.t
          writes.push([entryKey(LOG_PREFIX, item.seq), item])
        }
        for (const snap of legacySnaps) {
          this.#snapSeqs.push(snap.seq)
          if (snap.t > this.#lastT) this.#lastT = snap.t
          writes.push([entryKey(SNAP_PREFIX, snap.seq), snap])
        }
        this.#logSeqs.sort((a, b) => a - b)
        this.#snapSeqs.sort((a, b) => a - b)
        this.#seq = this.#maxStoredSeq() + 1
        writes.unshift([
          META_KEY,
          {
            startedAt: this.#startedAt,
            seq: this.#seq,
            lastT: this.#lastT,
            lastActivityAt: Date.now(),
          },
        ])
        for (let i = 0; i < writes.length; i += STORAGE_BATCH) {
          const batch: Record<string, StoredUpdateEntry | StoredSnapshotEntry | ReplayMeta> = {}
          for (const [k, v] of writes.slice(i, i + STORAGE_BATCH)) batch[k] = v
          await this.ctx.storage.put(batch)
        }
        await this.ctx.storage.delete(LEGACY_KEY)
      }
    }

    this.document.on('update', (update: Uint8Array) => this.#record(update))

    console.log(
      `[room] ${this.name} started (code=${this.document.getText('code').length}, logSeqs=${this.#logSeqs.length})`,
    )
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const activeCount = [...this.getConnections()].length
      if (activeCount >= MAX_ROOM_PEERS) {
        return new Response('room full', { status: 429 })
      }
    }
    return super.fetch(request)
  }

  isReadOnly(connection: Connection): boolean {
    const state = connection.state as { readOnly?: boolean } | null | undefined
    return state?.readOnly === true
  }

  onConnect(connection: Connection, ctx: ConnectionContext) {
    const activeCount = [...this.getConnections()].length
    if (activeCount > MAX_ROOM_PEERS) {
      queueMicrotask(() => {
        try {
          connection.close(4429, 'room full')
        } catch {
          // ignore
        }
      })
      return
    }
    try {
      const url = new URL(ctx.request.url)
      if (url.searchParams.get('view') === '1') {
        connection.setState((prev: unknown) => ({
          ...((prev as Record<string, unknown> | null | undefined) ?? {}),
          readOnly: true,
        }))
      }
    } catch {
      // ignore invalid URL
    }
    this.#lastActivityAt = Date.now()
    return super.onConnect(connection, ctx)
  }

  onMessage(connection: Connection, message: WSMessage) {
    const size = messageByteLength(message)
    if (size > MAX_WS_MESSAGE_BYTES) {
      console.warn(`[room] ${this.name} 拦截超限消息 (${size} B)`)
      return
    }
    return super.onMessage(connection, message)
  }

  onClose(connection: Connection, code: number, reason: string, wasClean: boolean) {
    super.onClose(connection, code, reason, wasClean)
    const remaining = [...this.getConnections()].filter((conn) => conn !== connection).length
    if (remaining === 0) {
      if (this.#flushTimer) {
        clearTimeout(this.#flushTimer)
        this.#flushTimer = null
      }
      this.ctx.waitUntil(this.#flushAllOnEmpty())
    }
  }

  async #flushAllOnEmpty(): Promise<void> {
    try {
      await this.onSave()
      await this.#flush()
    } catch (err) {
      console.error(`[room] ${this.name} 末人离线强刷失败`, err)
    }
  }

  async onAlarm(): Promise<void> {
    const active = [...this.getConnections()].length
    if (active > 0) {
      await this.#scheduleAlarm(Date.now() + COMPACT_AFTER_MS)
      return
    }

    const [replayMeta, docMeta] = await Promise.all([
      this.ctx.storage.get<ReplayMeta>(META_KEY),
      this.ctx.storage.get<DocMeta>(DOC_META_KEY),
    ])
    const lastActive = Math.max(
      this.#lastActivityAt,
      replayMeta?.lastActivityAt ?? 0,
      docMeta?.updatedAt ?? 0,
    )
    const now = Date.now()
    const idleMs = now - lastActive

    if (idleMs >= EXPIRE_AFTER_MS) {
      await this.ctx.storage.deleteAll()
      this.#logSeqs = []
      this.#snapSeqs = []
      this.#dirtyLogs = []
      this.#dirtySnaps = []
      this.#prunedLogSeqs = []
      this.#prunedSnapSeqs = []
      this.#docChunks = 0
      this.#alarmTargetAt = 0
      console.log(`[room] ${this.name} 闲置超 7 天，已整房回收`)
      return
    }

    if (idleMs >= COMPACT_AFTER_MS) {
      await this.#compactReplay(lastActive)
      await this.#scheduleAlarm(lastActive + EXPIRE_AFTER_MS)
      return
    }

    await this.#scheduleAlarm(lastActive + COMPACT_AFTER_MS)
  }

  /** 闲置 24h 后压实回放碎片：保留当前最新 1 份压缩关键帧 + 清掉此前所有零散日志，源文档 doc:* 保持不动 */
  async #compactReplay(lastActive: number): Promise<void> {
    const [logsMap, snapsMap] = await Promise.all([
      this.ctx.storage.list<StoredUpdateEntry>({ prefix: LOG_PREFIX }),
      this.ctx.storage.list<StoredSnapshotEntry>({ prefix: SNAP_PREFIX }),
    ])
    if (logsMap.size === 0 && snapsMap.size <= 1) return

    const snapSeq = Math.max(0, this.#seq - 1)
    const packed = await encodeStoredPayload(encodeStateAsUpdate(this.document), 256)
    const compactSnap: StoredSnapshotEntry = {
      seq: snapSeq,
      t: this.#lastT,
      s: packed.data,
      ...(packed.z ? { z: packed.z } : {}),
    }

    const keysToDelete: string[] = [...logsMap.keys()]
    const targetSnapKey = entryKey(SNAP_PREFIX, snapSeq)
    for (const key of snapsMap.keys()) {
      if (key !== targetSnapKey) keysToDelete.push(key)
    }

    await this.ctx.storage.put({
      [META_KEY]: {
        startedAt: this.#startedAt,
        seq: this.#seq,
        lastT: this.#lastT,
        lastActivityAt: lastActive,
      },
      [targetSnapKey]: compactSnap,
    })

    for (let i = 0; i < keysToDelete.length; i += STORAGE_BATCH) {
      await this.ctx.storage.delete(keysToDelete.slice(i, i + STORAGE_BATCH))
    }

    this.#logSeqs = []
    this.#snapSeqs = [snapSeq]
    console.log(`[room] ${this.name} 闲置 24h 已压实回放碎片（清理 ${keysToDelete.length} 条）`)
  }

  async #scheduleAlarm(targetAt: number): Promise<void> {
    // 只在没有闹钟或目标时间延后超过 1 分钟时才重设，避免每次按键写 alarm
    if (this.#alarmTargetAt > 0 && Math.abs(targetAt - this.#alarmTargetAt) < 60_000) return
    this.#alarmTargetAt = targetAt
    try {
      await this.ctx.storage.setAlarm(targetAt)
    } catch {
      // ignore
    }
  }

  #maxStoredSeq(): number {
    const lastLog = this.#logSeqs[this.#logSeqs.length - 1] ?? -1
    const lastSnap = this.#snapSeqs[this.#snapSeqs.length - 1] ?? -1
    return Math.max(lastLog, lastSnap)
  }

  #record(update: Uint8Array) {
    const now = Date.now()
    this.#lastActivityAt = now

    if (update.byteLength > MAX_LOG_RAW_BYTES) {
      console.warn(`[room] ${this.name} 单条 update 超限 (${update.byteLength} B)，跳过回放记录`)
      return
    }

    const t = Math.max(0, now - this.#startedAt)
    const seq = this.#seq++
    this.#lastT = Math.max(this.#lastT, t)
    const copy = new Uint8Array(update.byteLength)
    copy.set(update)

    this.#dirtyLogs.push({ seq, t, bytes: copy })
    this.#logSeqs.push(seq)
    if (this.#logSeqs.length > MAX_ENTRIES) {
      const removed = this.#logSeqs.splice(0, this.#logSeqs.length - MAX_ENTRIES)
      this.#prunedLogSeqs.push(...removed)
    }

    this.#sinceSnap += 1
    const due =
      this.#sinceSnap >= SNAPSHOT_EVERY_UPDATES ||
      now - this.#lastSnapAt >= SNAPSHOT_EVERY_MS
    if (due) {
      const snapSeq = this.#seq - 1
      this.#dirtySnaps.push({ seq: snapSeq, t, bytes: encodeStateAsUpdate(this.document) })
      this.#snapSeqs.push(snapSeq)
      if (this.#snapSeqs.length > MAX_SNAPSHOTS) {
        const removed = this.#snapSeqs.splice(0, this.#snapSeqs.length - MAX_SNAPSHOTS)
        this.#prunedSnapSeqs.push(...removed)
      }
      this.#sinceSnap = 0
      this.#lastSnapAt = now
    }

    this.#scheduleFlush()
  }

  /** 合并写盘，别每次按键都写 DO storage。 */
  #scheduleFlush() {
    if (this.#flushTimer) return
    this.#flushTimer = setTimeout(() => {
      this.#flushTimer = null
      void this.#flush()
    }, FLUSH_DELAY_MS)
  }

  async #flush(): Promise<void> {
    if (this.#flushing) {
      if (this.#dirtyLogs.length > 0 || this.#dirtySnaps.length > 0) this.#scheduleFlush()
      return
    }
    if (
      this.#dirtyLogs.length === 0 &&
      this.#dirtySnaps.length === 0 &&
      this.#prunedLogSeqs.length === 0 &&
      this.#prunedSnapSeqs.length === 0
    ) {
      return
    }

    this.#flushing = true
    const logs = this.#dirtyLogs
    const snaps = this.#dirtySnaps
    const prunedLogs = this.#prunedLogSeqs
    const prunedSnaps = this.#prunedSnapSeqs
    this.#dirtyLogs = []
    this.#dirtySnaps = []
    this.#prunedLogSeqs = []
    this.#prunedSnapSeqs = []

    const writes: [string, StoredUpdateEntry | StoredSnapshotEntry | ReplayMeta][] = [
      [
        META_KEY,
        {
          startedAt: this.#startedAt,
          seq: this.#seq,
          lastT: this.#lastT,
          lastActivityAt: this.#lastActivityAt,
        },
      ],
    ]

    try {
      const encodedLogs = await Promise.all(
        logs.map(async (item) => ({
          item,
          packed: await encodeStoredPayload(item.bytes),
        })),
      )
      for (const { item, packed } of encodedLogs) {
        if (packed.data.length > MAX_STORED_VALUE_BYTES) {
          console.warn(`[room] ${this.name} log#${item.seq} 压缩后仍超限，跳过落盘`)
          continue
        }
        writes.push([
          entryKey(LOG_PREFIX, item.seq),
          { seq: item.seq, t: item.t, u: packed.data, ...(packed.z ? { z: packed.z } : {}) },
        ])
      }

      const encodedSnaps = await Promise.all(
        snaps.map(async (item) => ({
          item,
          packed: await encodeStoredPayload(item.bytes, 256),
        })),
      )
      for (const { item, packed } of encodedSnaps) {
        if (packed.data.length > MAX_STORED_VALUE_BYTES) {
          console.warn(`[room] ${this.name} snap#${item.seq} 压缩后仍超限，跳过落盘`)
          continue
        }
        writes.push([
          entryKey(SNAP_PREFIX, item.seq),
          { seq: item.seq, t: item.t, s: packed.data, ...(packed.z ? { z: packed.z } : {}) },
        ])
      }

      for (let i = 0; i < writes.length; i += STORAGE_BATCH) {
        const batch: Record<string, StoredUpdateEntry | StoredSnapshotEntry | ReplayMeta> = {}
        for (const [key, value] of writes.slice(i, i + STORAGE_BATCH)) batch[key] = value
        await this.ctx.storage.put(batch)
      }

      const staleKeys = [
        ...prunedLogs.map((seq) => entryKey(LOG_PREFIX, seq)),
        ...prunedSnaps.map((seq) => entryKey(SNAP_PREFIX, seq)),
      ]
      for (let i = 0; i < staleKeys.length; i += STORAGE_BATCH) {
        await this.ctx.storage.delete(staleKeys.slice(i, i + STORAGE_BATCH))
      }

      this.#flushFailures = 0
      await this.#scheduleAlarm(this.#lastActivityAt + COMPACT_AFTER_MS)
    } catch (err) {
      this.#flushFailures += 1
      console.error(`[room] ${this.name} 回放日志写盘失败 (${this.#flushFailures}/${MAX_FLUSH_RETRIES})`, err)
      if (this.#flushFailures < MAX_FLUSH_RETRIES) {
        this.#dirtyLogs.unshift(...logs)
        this.#dirtySnaps.unshift(...snaps)
        this.#prunedLogSeqs.unshift(...prunedLogs)
        this.#prunedSnapSeqs.unshift(...prunedSnaps)
      } else {
        console.error(`[room] ${this.name} 写盘连续失败 ${MAX_FLUSH_RETRIES} 次，丢弃坏批次以防死循环`)
        this.#flushFailures = 0
      }
    } finally {
      this.#flushing = false
      if (this.#dirtyLogs.length > 0 || this.#dirtySnaps.length > 0) this.#scheduleFlush()
    }
  }

  /** 回放页按需从 storage 读出并无损解压；健康端点返回脱敏统计 */
  async onRequest(request: Request): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname.endsWith('/stats')) {
      const docMeta = await this.ctx.storage.get<DocMeta>(DOC_META_KEY)
      const conns = [...this.getConnections()]
      const readOnlyPeers = conns.filter((c) => this.isReadOnly(c)).length
      return Response.json({
        room: this.name,
        peers: conns.length,
        readOnlyPeers,
        maxPeers: MAX_ROOM_PEERS,
        pendingLogs: this.#dirtyLogs.length,
        pendingSnaps: this.#dirtySnaps.length,
        storedLogs: this.#logSeqs.length,
        storedSnaps: this.#snapSeqs.length,
        docMeta: docMeta ?? null,
        hibernate: true,
      })
    }

    if (!url.pathname.endsWith('/replay')) return new Response('not found', { status: 404 })

    await this.#flush()
    const [snapsMap, logsMap] = await Promise.all([
      this.ctx.storage.list<StoredSnapshotEntry>({ prefix: SNAP_PREFIX }),
      this.ctx.storage.list<StoredUpdateEntry>({ prefix: LOG_PREFIX }),
    ])

    const rawSnaps = [...snapsMap.values()].sort((a, b) => a.seq - b.seq)
    const rawLogs = [...logsMap.values()].sort((a, b) => a.seq - b.seq)

    const [snaps, log] = await Promise.all([
      Promise.all(
        rawSnaps.map(async (item) => ({
          seq: item.seq,
          t: item.t,
          s: await decodeStoredPayload(item.s, item.z),
        })),
      ),
      Promise.all(
        rawLogs.map(async (item) => ({
          seq: item.seq,
          t: item.t,
          u: await decodeStoredPayload(item.u, item.z),
        })),
      ),
    ])

    const duration = log.length
      ? log[log.length - 1]!.t
      : snaps.length
        ? snaps[snaps.length - 1]!.t
        : 0

    return Response.json({
      room: this.name,
      startedAt: this.#startedAt,
      duration,
      snaps,
      log,
    })
  }
}
