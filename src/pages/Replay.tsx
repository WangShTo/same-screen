import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { ArrowLeft, Check, Copy, Pause, Play, Plus } from 'lucide-react'
import { copyText } from '@/lib/env'
import { isValidRoomCode } from '@/lib/roomCode'
import { MarkdownPreview } from '@/features/editor/MarkdownPreview'
import { fetchReplayLog, formatClock, type ReplayLog } from '@/features/replay/api'
import { buildActivityBuckets, ReplayPlayer } from '@/features/replay/frameAt'
import { ReplayCanvas } from '@/features/replay/ReplayCanvas'
import { ReplayCode } from '@/features/replay/ReplayCode'

const SPEEDS = [1, 2, 4] as const
/** 时间轴按 100ms 量化：回放时没必要每条 update 都重算一遍文档 */
const TICK = 100

type ReplayTab = 'code' | 'preview' | 'board' | 'notes'

export default function Replay() {
  const { id = '' } = useParams()
  const valid = isValidRoomCode(id)

  const [log, setLog] = useState<ReplayLog | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [at, setAt] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1)
  const [tab, setTab] = useState<ReplayTab>('code')
  const [copied, setCopied] = useState(false)
  const tabInitRef = useRef(false)

  useEffect(() => {
    if (!valid) return
    const controller = new AbortController()
    setError(null)
    tabInitRef.current = false
    fetchReplayLog(id, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setLog(data)
        setAt(data.duration)
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        setError(err instanceof Error ? err.message : '读取回放失败')
      })
    return () => {
      controller.abort()
    }
  }, [id, valid, reloadKey])

  const duration = log?.duration ?? 0
  // 时间轴按 100ms 量化，避免播放时每帧都重算文档；
  // 停在末尾时要多给 1ms，否则最后一条 update（t === duration）会被丢在时间点外
  const quantized = Math.round(at / TICK) * TICK
  const appliedAt = at >= duration - 1 ? duration + 1 : quantized

  // 播放：rAF 累加真实时间 × 倍速
  const raf = useRef<number | null>(null)
  const last = useRef(0)

  useEffect(() => {
    if (!playing) return
    last.current = performance.now()
    const step = (now: number) => {
      const delta = (now - last.current) * speed
      last.current = now
      setAt((prev) => {
        const next = prev + delta
        if (next >= duration) {
          setPlaying(false)
          return duration
        }
        return next
      })
      raf.current = requestAnimationFrame(step)
    }
    raf.current = requestAnimationFrame(step)
    return () => {
      if (raf.current) cancelAnimationFrame(raf.current)
      raf.current = null
    }
  }, [playing, speed, duration])

  // 播放器缓存解码结果和当前 doc：顺序播放只 apply 增量，往回 seek 才从关键帧重建
  const player = useMemo(() => (log ? new ReplayPlayer(log) : null), [log])
  const frame = useMemo(() => (player ? player.frameAt(appliedAt) : null), [player, appliedAt])
  const buckets = useMemo(() => (log ? buildActivityBuckets(log, 64) : []), [log])

  useEffect(() => () => player?.destroy(), [player])

  // 首次拿到终帧后按房间模式选默认 Tab（白板房默认落到画板）
  useEffect(() => {
    if (!frame || tabInitRef.current) return
    tabInitRef.current = true
    if (frame.mode === 'board') setTab('board')
  }, [frame])

  const toggle = useCallback(() => {
    if (!log || duration === 0) return
    setAt((prev) => (prev >= duration ? 0 : prev))
    setPlaying((prev) => !prev)
  }, [log, duration])

  const seek = useCallback(
    (delta: number) => {
      if (!log || duration === 0) return
      setPlaying(false)
      setAt((prev) => Math.min(Math.max(prev + delta, 0), duration))
    },
    [log, duration],
  )

  // 空格播放/暂停，左右方向键 ±5 秒；焦点在按钮/输入框时让给原生行为
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return
      const target = event.target as HTMLElement | null
      const tag = target?.tagName
      if (
        target?.isContentEditable ||
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        tag === 'BUTTON' ||
        tag === 'A'
      ) {
        return
      }
      if (event.code === 'Space') {
        event.preventDefault()
        toggle()
        return
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        seek(-5000)
        return
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        seek(5000)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [toggle, seek])

  const empty =
    !valid ||
    error !== null ||
    (log !== null && log.log.length === 0 && log.snaps.length === 0)
  const isDocLike = frame?.mode === 'doc' || frame?.lang === 'markdown'
  const replayTabs: Array<{ key: ReplayTab; label: string }> = [
    { key: 'code', label: isDocLike ? '文档' : '代码' },
    ...(isDocLike ? [{ key: 'preview' as const, label: '预览' }] : []),
    { key: 'board', label: '画板' },
    { key: 'notes', label: '笔记' },
  ]
  const progressRatio = duration > 0 ? Math.min(1, Math.max(0, at / duration)) : 0

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-ink">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-3">
        <Link
          to={`/room/${id}`}
          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-fg-dim hover:bg-panel-2 hover:text-fg"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          回到房间
        </Link>
        <span className="h-4 w-px bg-line" />
        <span className="shrink-0 rounded border border-line bg-panel px-1.5 py-0.5 font-mono text-[11px] tracking-wider text-fg-faint">
          {id}
        </span>

        {!empty && (
          <div className="ml-auto flex items-center gap-1.5">
            <div className="flex items-center gap-1">
              {replayTabs.map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`rounded-md px-2.5 py-1 text-xs ${
                    tab === key ? 'bg-panel-2 text-fg' : 'text-fg-dim hover:text-fg'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <span className="hidden h-4 w-px bg-line sm:block" />

            <button
              type="button"
              onClick={() => {
                void copyText(window.location.href).then((ok) => {
                  if (!ok) return
                  setCopied(true)
                  window.setTimeout(() => setCopied(false), 1600)
                })
              }}
              className="flex h-7 items-center gap-1 rounded-md border border-line px-2 text-xs text-fg-dim transition-colors hover:border-fg-faint/50 hover:text-fg"
              title="复制回放链接发给别人复盘"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{copied ? '已复制' : '分享回放'}</span>
            </button>

            <Link
              to="/"
              className="hidden h-7 items-center gap-1 rounded-md border border-line px-2 text-xs text-fg-faint transition-colors hover:border-fg-faint/50 hover:text-fg md:flex"
              title="免费开一个新房间"
            >
              <Plus className="h-3.5 w-3.5" />
              新建房间
            </Link>
          </div>
        )}
      </header>

      {empty ? (
        <div className="grid min-h-0 flex-1 place-items-center px-6">
          <div className="text-center">
            <p className="font-mono text-xs text-fg-faint">
              {!valid ? '房间码不对' : (error ?? '暂无记录')}
            </p>
            {valid && error && (
              <button
                type="button"
                onClick={() => setReloadKey((k) => k + 1)}
                className="mt-4 rounded-lg border border-line px-3 py-1.5 text-xs text-fg-dim hover:text-fg"
              >
                重试
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden">
          {tab === 'code' && frame && (
            <ReplayCode text={frame.code} lang={frame.lang} shapes={frame.codeShapes} />
          )}
          {tab === 'preview' && frame && <MarkdownPreview text={frame.code} />}
          {tab === 'board' && frame && <ReplayCanvas shapes={frame.shapes} />}
          {tab === 'notes' && frame && (
            <div className="h-full overflow-auto px-4 py-3">
              <pre className="whitespace-pre-wrap break-words font-mono text-[13px] leading-6 text-fg-dim">
                {frame.notes || '（没有笔记）'}
              </pre>
            </div>
          )}
        </div>
      )}

      <footer className="shrink-0 border-t border-line px-3 py-2.5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={toggle}
            disabled={empty || duration === 0}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-panel-2 text-fg-dim hover:text-fg disabled:opacity-50"
          >
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 translate-x-px" />}
            <span className="sr-only">{playing ? '暂停' : '播放'}</span>
          </button>

          <div className="relative flex min-w-0 flex-1 flex-col justify-center">
            {/* 活跃密度热力条：快速看出哪些时间点在密集输入、贴图或画图 */}
            {buckets.length > 0 && duration > 0 && (
              <div
                aria-hidden="true"
                className="pointer-events-none mb-1 flex h-3 items-end gap-[2px]"
              >
                {buckets.map((intensity, index) => {
                  const passed = (index + 0.5) / buckets.length <= progressRatio
                  const heightPct = intensity > 0 ? Math.max(18, Math.round(intensity * 100)) : 8
                  return (
                    <span
                      key={index}
                      className={`flex-1 rounded-t-[1px] transition-colors ${
                        intensity === 0
                          ? 'bg-line/40'
                          : passed
                            ? 'bg-accent/80'
                            : 'bg-fg-faint/45'
                      }`}
                      style={{ height: `${heightPct}%` }}
                    />
                  )
                })}
              </div>
            )}

            <input
              type="range"
              min={0}
              max={Math.max(duration, 1)}
              step={TICK}
              value={Math.min(at, duration)}
              disabled={empty || duration === 0}
              onChange={(event) => {
                setPlaying(false)
                setAt(Number(event.target.value))
              }}
              className="h-1 w-full cursor-pointer appearance-none rounded-full bg-line accent-(--color-accent) disabled:opacity-50"
              aria-label="时间轴"
            />
          </div>

          <span className="shrink-0 font-mono text-[11px] tabular-nums text-fg-faint">
            {formatClock(at)} / {formatClock(duration)}
          </span>

          <div className="flex shrink-0 items-center gap-1">
            {SPEEDS.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setSpeed(value)}
                disabled={empty}
                className={`rounded px-1.5 py-0.5 font-mono text-[11px] ${
                  value === speed ? 'bg-panel-2 text-fg-dim' : 'text-fg-faint hover:text-fg'
                } disabled:opacity-60`}
              >
                {value}x
              </button>
            ))}
          </div>
        </div>
      </footer>
    </main>
  )
}
