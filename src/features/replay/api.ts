import { isLang, type Lang } from '@/features/editor/languages'

export type ReplayUpdate = { seq: number; t: number; u: string }
export type ReplaySnapshot = { seq: number; t: number; s: string }

export type ReplayLog = {
  room: string
  startedAt: number
  duration: number
  snaps: ReplaySnapshot[]
  log: ReplayUpdate[]
}

const FETCH_TIMEOUT_MS = 15_000

/** 服务端把日志挂在同一个 DO 上：GET /parties/main/:room/replay */
export async function fetchReplayLog(room: string, externalSignal?: AbortSignal): Promise<ReplayLog> {
  const controller = new AbortController()
  let timedOut = false
  const timer = window.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, FETCH_TIMEOUT_MS)

  const onExternalAbort = () => controller.abort()
  if (externalSignal) {
    if (externalSignal.aborted) {
      window.clearTimeout(timer)
      controller.abort()
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true })
    }
  }

  try {
    const res = await fetch(`/parties/main/${room}/replay`, { signal: controller.signal })
    if (!res.ok) throw new Error(`读取回放失败（${res.status}）`)
    return (await res.json()) as ReplayLog
  } catch (err: unknown) {
    if (timedOut) throw new Error('读取回放超时，请重试')
    throw err
  } finally {
    window.clearTimeout(timer)
    externalSignal?.removeEventListener('abort', onExternalAbort)
  }
}

export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/** 语言只在 meta 里出现过，回放时也读它。 */
export function langFrom(value: unknown): Lang {
  return isLang(value) ? value : 'java'
}
