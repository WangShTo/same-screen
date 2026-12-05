import { Pause, Play, RotateCcw } from 'lucide-react'
import { TIMER_PRESETS, formatRemaining, type RoomTimer } from './useTimer'

type Props = {
  timer: RoomTimer
  readOnly?: boolean
}

/** 顶栏里的同步计时器：两端看到同一个剩余时间；只读旁观仅展示，不显示操控按钮。 */
export function TimerControl({ timer, readOnly = false }: Props) {
  const minutes = Math.round(timer.durationMs / 60000)
  const finished = timer.finished
  const low = !finished && timer.remainingMs <= 60_000
  const showPause = timer.running && !finished

  return (
    <div className="flex items-center gap-1 rounded-lg border border-line bg-panel px-1.5 py-1">
      <span
        className={`w-11 rounded text-center tabular-nums ${
          finished
            ? 'bg-amber-500/10 px-0.5 text-[13px] font-medium text-amber-300'
            : low
              ? 'font-mono text-sm text-[#f2b878]'
              : 'font-mono text-sm text-fg-dim'
        }`}
        title={finished ? '时间到' : '两端看到同一个倒计时'}
      >
        {finished ? '时间到' : formatRemaining(timer.remainingMs)}
      </span>

      {!readOnly && (
        <>
          <button
            type="button"
            onClick={showPause ? timer.pause : timer.start}
            className="grid h-6 w-6 place-items-center rounded text-fg-faint hover:bg-panel-2 hover:text-fg"
            title={finished ? '重新计时（两端同步）' : showPause ? '暂停（两端同步）' : '开始（两端同步）'}
            aria-label={finished ? '重新开始计时' : showPause ? '暂停计时' : '开始计时'}
          >
            {showPause ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
          </button>

          <button
            type="button"
            onClick={timer.reset}
            className="hidden h-6 w-6 place-items-center rounded text-fg-faint hover:bg-panel-2 hover:text-fg sm:grid"
            title="重置到整段时间"
            aria-label="重置计时"
          >
            <RotateCcw className="h-3 w-3" />
          </button>

          <select
            value={minutes}
            onChange={(event) => timer.setDuration(Number(event.target.value))}
            className="hidden appearance-none rounded bg-transparent py-0.5 pl-1 pr-3 font-mono text-[11px] text-fg-faint hover:bg-panel-2 focus:outline-none sm:block"
            title="时长（两端同步）"
          >
            {TIMER_PRESETS.map((preset) => (
              <option key={preset} value={preset} className="bg-panel text-fg">
                {preset}m
              </option>
            ))}
          </select>
        </>
      )}
    </div>
  )
}
