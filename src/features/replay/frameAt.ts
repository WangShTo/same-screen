import { Doc, applyUpdate } from 'yjs'
import { isShape, orderShapesForRender, type Shape } from '@/features/canvas/types'
import type { Lang } from '@/features/editor/languages'
import { modeFrom, type RoomMode } from '@/features/room/mode'
import {
  langFrom,
  type ReplayLog,
  type ReplaySnapshot,
  type ReplayUpdate,
} from './api'

export type Frame = {
  code: string
  notes: string
  shapes: Shape[]
  codeShapes: Shape[]
  lang: Lang
  mode: RoomMode
  /** 这一帧用到了多少条 update，用来在时间轴上标进度 */
  applied: number
}

const fromBase64 = (value: string): Uint8Array =>
  Uint8Array.from(atob(value), (char) => char.charCodeAt(0))

/**
 * 统计整段回放在时间轴各分桶内的活跃度（归一化到 0..1），
 * 综合更新频次与负载权重（贴图、大段代码粘贴会显示为明显峰值）。
 */
export function buildActivityBuckets(log: ReplayLog, bucketCount = 60): number[] {
  const buckets = new Array<number>(bucketCount).fill(0)
  const duration = log.duration
  if (duration <= 0 || log.log.length === 0) return buckets

  for (const entry of log.log) {
    const ratio = Math.min(0.9999, Math.max(0, entry.t / duration))
    const idx = Math.floor(ratio * bucketCount)
    // 使用对数权重：单次贴图/大段粘贴能凸显为关键节点，又不会把普通打字完全压平
    const weight = 1 + Math.log2(1 + entry.u.length / 64) * 0.5
    buckets[idx] = (buckets[idx] ?? 0) + weight
  }

  let max = 0
  for (const v of buckets) {
    if (v > max) max = v
  }
  if (max <= 0) return buckets
  return buckets.map((v) => v / max)
}

/**
 * 回放播放器：base64 只解码一次；顺序播放时在同一个 Y.Doc 上增量 apply，
 * 往回拖时间轴才从最近的关键帧重建。回放是只读的，doc 只属于这个播放器。
 */
export class ReplayPlayer {
  readonly #log: ReplayLog
  readonly #updates = new Map<number, Uint8Array>()
  readonly #snapshots = new Map<number, Uint8Array>()
  #doc = new Doc()
  #lastAt = Number.NEGATIVE_INFINITY
  #next = 0
  #applied = 0
  /** 页面卸载后 doc 已销毁；StrictMode 会假卸载一次，所以 frameAt 里发现后重建。 */
  #destroyed = false

  constructor(log: ReplayLog) {
    this.#log = log
  }

  /** 卸载时释放：Y.Doc 里挂着 observer，别让回放页反复进出攒资源。 */
  destroy() {
    this.#doc.destroy()
    this.#destroyed = true
    this.#updates.clear()
    this.#snapshots.clear()
    this.#lastAt = Number.NEGATIVE_INFINITY
    this.#next = 0
    this.#applied = 0
  }

  frameAt(atMs: number): Frame {
    if (this.#destroyed) {
      this.#doc = new Doc()
      this.#destroyed = false
      this.#lastAt = Number.NEGATIVE_INFINITY
      this.#next = 0
      this.#applied = 0
    }
    if (this.#lastAt === Number.NEGATIVE_INFINITY || atMs < this.#lastAt) {
      this.#rebuild(atMs)
    } else {
      this.#advance(atMs)
    }
    this.#lastAt = atMs

    const rawShapes: Shape[] = []
    this.#doc.getMap<Shape>('shapes').forEach((shape) => {
      if (isShape(shape)) rawShapes.push(shape)
    })

    const codeShapes: Shape[] = []
    this.#doc.getMap<Shape>('codeShapes').forEach((shape) => {
      if (isShape(shape) && shape.type !== 'image') codeShapes.push(shape)
    })

    const meta = this.#doc.getMap('meta')
    return {
      code: this.#doc.getText('code').toString(),
      notes: this.#doc.getText('notes').toString(),
      shapes: orderShapesForRender(rawShapes),
      codeShapes,
      lang: langFrom(meta.get('lang')),
      mode: modeFrom(meta.get('mode')),
      applied: this.#applied,
    }
  }

  /** 往回 seek：从最近的关键帧重新叠 update。 */
  #rebuild(atMs: number) {
    this.#doc.destroy()
    this.#doc = new Doc()
    this.#next = 0
    this.#applied = 0

    const snap = [...this.#log.snaps].reverse().find((item) => item.t <= atMs)
    let fromSeq = -1
    if (snap) {
      applyUpdate(this.#doc, this.#decodedSnapshot(snap))
      fromSeq = snap.seq
    }

    while (this.#next < this.#log.log.length) {
      const entry = this.#log.log[this.#next]!
      if (entry.t > atMs) break
      if (entry.seq > fromSeq) {
        applyUpdate(this.#doc, this.#decodedUpdate(entry))
        this.#applied += 1
      }
      this.#next += 1
    }
  }

  /** 顺序播放：只把目标时间之前还没叠的 update 补上，不重建 doc。 */
  #advance(atMs: number) {
    while (this.#next < this.#log.log.length) {
      const entry = this.#log.log[this.#next]!
      if (entry.t > atMs) break
      applyUpdate(this.#doc, this.#decodedUpdate(entry))
      this.#applied += 1
      this.#next += 1
    }
  }

  #decodedUpdate(entry: ReplayUpdate): Uint8Array {
    const cached = this.#updates.get(entry.seq)
    if (cached !== undefined) return cached
    const bytes = fromBase64(entry.u)
    this.#updates.set(entry.seq, bytes)
    return bytes
  }

  #decodedSnapshot(snap: ReplaySnapshot): Uint8Array {
    const cached = this.#snapshots.get(snap.seq)
    if (cached !== undefined) return cached
    const bytes = fromBase64(snap.s)
    this.#snapshots.set(snap.seq, bytes)
    return bytes
  }
}
