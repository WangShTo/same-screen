import { useEffect, useRef, useState } from 'react'
import { CircleDot, Eraser, ImagePlus, MoveUpRight, PenLine, Square, Trash2, Type } from 'lucide-react'
import { useCanvasUi } from './store'
import { MAX_CANVAS_IMAGES, PEN_COLORS, STROKE_WIDTHS, TOOLS, type Tool } from './types'

const ICONS: Record<Tool, typeof PenLine> = {
  pen: PenLine,
  rect: Square,
  arrow: MoveUpRight,
  text: Type,
  laser: CircleDot,
  eraser: Eraser,
}

type Props = {
  hasShapes: boolean
  imageCount: number
  onUploadImage: (file: File) => void
  onClearBoard: () => void
}

export function CanvasToolbar({ hasShapes, imageCount, onUploadImage, onClearBoard }: Props) {
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const tool = useCanvasUi((state) => state.tool)
  const color = useCanvasUi((state) => state.color)
  const strokeWidth = useCanvasUi((state) => state.strokeWidth)
  const setTool = useCanvasUi((state) => state.setTool)
  const setColor = useCanvasUi((state) => state.setColor)
  const setStrokeWidth = useCanvasUi((state) => state.setStrokeWidth)

  useEffect(() => {
    if (!confirmClear) return
    const timer = window.setTimeout(() => setConfirmClear(false), 2500)
    return () => window.clearTimeout(timer)
  }, [confirmClear])

  const imagesFull = imageCount >= MAX_CANVAS_IMAGES

  return (
    <div className="pointer-events-none absolute left-3 top-3 z-10 flex max-w-[calc(100%-1.5rem)] flex-col items-start gap-1">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) onUploadImage(file)
        }}
      />

      <div className="pointer-events-auto flex max-w-full flex-wrap items-center gap-1 rounded-2xl border border-line/80 bg-panel/90 p-1.5 backdrop-blur">
        <div className="pointer-events-auto flex items-center gap-0.5">
          {TOOLS.map(({ id, label, key }) => {
            const Icon = ICONS[id]
            const active = tool === id
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTool(id)}
                title={`${label} · ${key}`}
                aria-label={label}
                aria-pressed={active}
                className={`grid h-7 w-7 place-items-center rounded-xl transition-colors ${
                  active
                    ? id === 'laser'
                      ? 'bg-red-500/20 text-red-400'
                      : 'bg-panel-2 text-fg'
                    : 'text-fg-faint hover:text-fg-dim'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            )
          })}
        </div>

        <span className="mx-1 hidden h-4 w-px bg-line sm:block" />

        <div className="pointer-events-auto hidden items-center gap-1 sm:flex">
          {PEN_COLORS.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setColor(item)}
              aria-label={`颜色 ${item}`}
              className={`grid h-6 w-6 place-items-center rounded-full transition-transform ${
                color === item ? 'ring-1 ring-fg-faint' : 'hover:scale-105'
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: item }} />
            </button>
          ))}
        </div>

        {/* 手机：只留当前色圆点，点开下方 5 色浮条，选完自动收起 */}
        <button
          type="button"
          onClick={() => setPaletteOpen((value) => !value)}
          aria-label="选择颜色"
          aria-expanded={paletteOpen}
          className="grid h-7 w-7 place-items-center rounded-full transition-colors hover:bg-panel-2 sm:hidden"
        >
          <span className="h-3.5 w-3.5 rounded-full ring-1 ring-fg-faint" style={{ background: color }} />
        </button>

        <span className="mx-1 hidden h-4 w-px bg-line sm:block" />

        <div className="pointer-events-auto flex items-center gap-1">
          {STROKE_WIDTHS.map((width) => (
            <button
              key={width}
              type="button"
              onClick={() => setStrokeWidth(width)}
              aria-label={`线宽 ${width}`}
              className={`grid h-6 w-6 place-items-center rounded-full ${
                strokeWidth === width ? 'bg-panel-2' : 'hover:bg-panel-2/60'
              }`}
            >
              <span className="rounded-full bg-fg-dim" style={{ width: width + 2, height: width + 2 }} />
            </button>
          ))}
        </div>

        <span className="mx-1 h-4 w-px bg-line" />

        <button
          type="button"
          disabled={imagesFull}
          onClick={() => fileInputRef.current?.click()}
          title={imagesFull ? `最多贴 ${MAX_CANVAS_IMAGES} 张图` : '贴入图片 / 也可直接 Ctrl+V 粘贴截图'}
          aria-label="贴入图片"
          className="grid h-7 w-7 place-items-center rounded-xl text-fg-faint transition-colors enabled:hover:bg-panel-2 enabled:hover:text-fg disabled:opacity-40"
        >
          <ImagePlus className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          disabled={!hasShapes}
          onClick={() => {
            if (!confirmClear) {
              setConfirmClear(true)
              return
            }
            setConfirmClear(false)
            onClearBoard()
          }}
          title={confirmClear ? '再点一次确认清空画板（支持 Ctrl+Z 撤销）' : '清空画板（可撤销）'}
          aria-label={confirmClear ? '确认清空画板' : '清空画板'}
          className={`flex h-7 items-center gap-1 rounded-xl px-1.5 text-[11px] transition-colors disabled:opacity-35 ${
            confirmClear
              ? 'bg-red-500/20 text-red-300 hover:bg-red-500/30'
              : 'text-fg-faint enabled:hover:bg-panel-2 enabled:hover:text-fg'
          }`}
        >
          <Trash2 className="h-3.5 w-3.5" />
          {confirmClear && <span className="pr-0.5">确认?</span>}
        </button>
      </div>

      {paletteOpen && (
        <div className="pointer-events-auto flex items-center gap-1 rounded-xl border border-line/80 bg-panel/90 p-1.5 backdrop-blur sm:hidden">
          {PEN_COLORS.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => {
                setColor(item)
                setPaletteOpen(false)
              }}
              aria-label={`颜色 ${item}`}
              className={`grid h-7 w-7 place-items-center rounded-full transition-transform ${
                color === item ? 'ring-1 ring-fg-faint' : 'hover:scale-105'
              }`}
            >
              <span className="h-3.5 w-3.5 rounded-full" style={{ background: item }} />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
