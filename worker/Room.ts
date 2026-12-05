import { YServer } from 'y-partyserver'
import { encodeStateAsUpdate } from 'yjs'

/**
 * 一条回放日志：Yjs update 的 base64 + 相对房间启动的毫秒数。
 * 回放页把这些 update 按顺序 apply 到一个空 Y.Doc 上，就能还原任意时刻的画面。
 */
type UpdateEntry = { seq: number; t: number; u: string }

/** 关键帧：某一时刻的完整文档状态，用于 seek 时跳过前面的 update。 */
type SnapshotEntry = { seq: number; t: number; s: string }

type ReplayMeta = { startedAt: number; seq: number }

/** 旧版本把 log + snaps 塞在一个 key 里，保留读取以便平滑升级。 */
type LegacyReplayStore = { startedAt: number; log: UpdateEntry[]; snaps: SnapshotEntry[] }

const SNAPSHOT_EVERY_MS = 30_000
const SNAPSHOT_EVERY_UPDATES = 50
/** 一次答疑撑死几小时，4000 条足够；超了丢最旧的（关键帧还在）。 */
const MAX_ENTRIES = 4000
/** 关键帧只留最近 20 个：seek 时取最后一个 <= 目标时间的就行。 */
const MAX_SNAPSHOTS = 20
const FLUSH_DELAY_MS = 1500
/** DO storage 单次 put / delete 最多 128 个 key，迁移或补写时分批。 */
const STORAGE_BATCH = 128

const META_KEY = 'replay:meta'
const LEGACY_KEY = 'replay'
const LOG_PREFIX = 'replay:log:'
const SNAP_PREFIX = 'replay:snap:'

/** 6 位补零，按 key 自然排序就是 seq 顺序。 */
const entryKey = (prefix: string, seq: number): string => `${prefix}${String(seq).padStart(6, '0')}`

const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/**
 * 一个房间 = 一个 Durable Object。
 * YServer 负责 Yjs 协议握手、update 广播，以及 doc 的加载/保存。
 *
 * 注意：YServer.onStart 里才注册 doc update 的广播监听、才调 onLoad，
 * 所以子类重写 onStart 必须调 super.onStart()，否则握手能成功但内容永远同步不过去。
 *
 * 骨架（每种语言的默认代码）不在这里种：DO 重启后文档可能是空的，
 * 而客户端手里还留着旧内容，服务端这时插一段会和旧内容合并成两份。
 * 改由「创建房间」的那个客户端种一次，见 `src/features/editor/useSeedStarter.ts`。
 *
 * 回放：每次 update 记一条，每 30 秒或每 50 条更新存一个关键帧。
 * 落盘不再整份重写 `replay`，而是按 key 增量写：
 *   replay:meta / replay:log:<seq6> / replay:snap:<seq6>
 * GET /parties/main/:room/replay 把内存里的日志整份交出去。
 */
export class Room extends YServer {
  #startedAt = Date.now()
  #log: UpdateEntry[] = []
  #snaps: SnapshotEntry[] = []
  #seq = 0
  #sinceSnap = 0
  #lastSnapAt = Date.now()
  #flushTimer: ReturnType<typeof setTimeout> | null = null

  #dirtyLogs: UpdateEntry[] = []
  #dirtySnaps: SnapshotEntry[] = []
  #prunedLogSeqs: number[] = []
  #prunedSnapSeqs: number[] = []
  #flushing = false
  /** 从旧 replay key 读出来的数据还没迁到新 key */
  #legacyMigrated = false

  async onStart() {
    await super.onStart()

    const meta = await this.ctx.storage.get<ReplayMeta>(META_KEY)
    const [savedLogs, savedSnaps] = await Promise.all([
      this.ctx.storage.list<UpdateEntry>({ prefix: LOG_PREFIX }),
      this.ctx.storage.list<SnapshotEntry>({ prefix: SNAP_PREFIX }),
    ])
    const hasNewFormat = savedLogs.size > 0 || savedSnaps.size > 0

    if (hasNewFormat) {
      this.#log = [...savedLogs.values()].sort((a, b) => a.seq - b.seq)
      this.#snaps = [...savedSnaps.values()].sort((a, b) => a.seq - b.seq)
      if (meta) this.#startedAt = meta.startedAt
      this.#seq = Math.max(meta?.seq ?? 0, this.#lastSeq() + 1)
    } else {
      // 新 key 为空才看旧 key；旧数据整体标记为 dirty，第一次 flush 迁到新 key 后删旧 key
      const legacy = await this.ctx.storage.get<LegacyReplayStore>(LEGACY_KEY)
      if (legacy) {
        this.#startedAt = legacy.startedAt
        this.#log = legacy.log ?? []
        this.#snaps = legacy.snaps ?? []
        this.#seq = Math.max(meta?.seq ?? 0, this.#lastSeq() + 1)
        this.#dirtyLogs = [...this.#log]
        this.#dirtySnaps = [...this.#snaps]
        this.#legacyMigrated = true
      } else if (meta) {
        this.#startedAt = meta.startedAt
        this.#seq = meta.seq
      }
    }

    this.document.on('update', (update: Uint8Array) => this.#record(update))

    console.log(
      `[room] ${this.name} started (code=${this.document.getText('code').length}, log=${this.#log.length})`,
    )
  }

  #lastSeq(): number {
    const lastLog = this.#log[this.#log.length - 1]
    const lastSnap = this.#snaps[this.#snaps.length - 1]
    return Math.max(lastLog?.seq ?? -1, lastSnap?.seq ?? -1)
  }

  #record(update: Uint8Array) {
    const t = Date.now() - this.#startedAt
    const entry: UpdateEntry = { seq: this.#seq++, t, u: bytesToBase64(update) }
    this.#log.push(entry)
    this.#dirtyLogs.push(entry)

    if (this.#log.length > MAX_ENTRIES) {
      const removed = this.#log.splice(0, this.#log.length - MAX_ENTRIES)
      for (const item of removed) this.#prunedLogSeqs.push(item.seq)
    }

    this.#sinceSnap += 1
    const due =
      this.#sinceSnap >= SNAPSHOT_EVERY_UPDATES ||
      Date.now() - this.#lastSnapAt >= SNAPSHOT_EVERY_MS
    if (due) {
      this.#snapshot(t)
      this.#sinceSnap = 0
      this.#lastSnapAt = Date.now()
    }

    this.#scheduleFlush()
  }

  #snapshot(t: number) {
    const snap: SnapshotEntry = {
      seq: this.#seq - 1,
      t,
      s: bytesToBase64(encodeStateAsUpdate(this.document)),
    }
    this.#snaps.push(snap)
    this.#dirtySnaps.push(snap)

    if (this.#snaps.length > MAX_SNAPSHOTS) {
      const removed = this.#snaps.splice(0, this.#snaps.length - MAX_SNAPSHOTS)
      for (const item of removed) this.#prunedSnapSeqs.push(item.seq)
    }
  }

  /** 合并写盘，别每次按键都写 DO storage。 */
  #scheduleFlush() {
    if (this.#flushTimer) return
    this.#flushTimer = setTimeout(() => {
      this.#flushTimer = null
      void this.#flush()
    }, FLUSH_DELAY_MS)
  }

  async #flush() {
    if (this.#flushing) {
      this.#scheduleFlush()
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

    // 按 key 增量写；DO storage 单次最多 128 个 key，所以分批 put
    const writes: [string, UpdateEntry | SnapshotEntry | ReplayMeta][] = [
      [META_KEY, { startedAt: this.#startedAt, seq: this.#seq }],
    ]
    for (const entry of logs) writes.push([entryKey(LOG_PREFIX, entry.seq), entry])
    for (const snap of snaps) writes.push([entryKey(SNAP_PREFIX, snap.seq), snap])

    try {
      for (let i = 0; i < writes.length; i += STORAGE_BATCH) {
        const batch: Record<string, UpdateEntry | SnapshotEntry | ReplayMeta> = {}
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
      if (this.#legacyMigrated) {
        await this.ctx.storage.delete(LEGACY_KEY)
        this.#legacyMigrated = false
      }
    } catch (err) {
      console.error('[room] 回放日志写盘失败', err)
      // 放回 dirty，下一轮重试
      this.#dirtyLogs.unshift(...logs)
      this.#dirtySnaps.unshift(...snaps)
      this.#prunedLogSeqs.unshift(...prunedLogs)
      this.#prunedSnapSeqs.unshift(...prunedSnaps)
    } finally {
      this.#flushing = false
      if (this.#dirtyLogs.length > 0 || this.#dirtySnaps.length > 0) this.#scheduleFlush()
    }
  }

  /** 回放页取数据：GET /parties/main/:room/replay */
  onRequest(request: Request): Response {
    const url = new URL(request.url)
    if (!url.pathname.endsWith('/replay')) return new Response('not found', { status: 404 })
    return Response.json({
      room: this.name,
      startedAt: this.#startedAt,
      duration: this.#log.length ? this.#log[this.#log.length - 1]!.t : 0,
      snaps: this.#snaps,
      log: this.#log,
    })
  }
}
