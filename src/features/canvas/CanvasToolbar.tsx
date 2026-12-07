import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  ChevronDown,
  Circle,
  CircleDot,
  Diamond,
  Eraser,
  ImagePlus,
  Minus,
  MousePointer2,
  MoveUpRight,
  PenLine,
  Redo2,
  Square,
  SquareRoundCorner,
  Trash2,
  Triangle,
  Type,
  Undo2,
} from 'lucide-react'
import { useCanvasUi } from './store'
import {
  GEOMETRY_SHAPES,
  isGeometryTool,
  MAX_CANVAS_IMAGES,
  PEN_COLORS,
  STROKE_WIDTHS,
  type GeometryShapeType,
} from './types'

const SHAPE_ICONS: Record<GeometryShapeType, typeof Square> = {
  rect: Square,
  roundedRect: SquareRoundCorner,
  ellipse: Circle,
  diamond: Diamond,
  triangle: Triangle,
  line: Minus,
  arrow: MoveUpRight,
  doubleArrow: ArrowLeftRight,
}

type Props = {
  hasShapes: boolean
  imageCount: number
  undoCount: number
  redoCount: number
  onUndo: () => void
  onRedo: () => void
  onUploadImage: (file: File) => void
  onClearBoard: () => void
}

export function CanvasToolbar({
  hasShapes,
  imageCount,
  undoCount,
  redoCount,
  onUndo,
  onRedo,
  onUploadImage,
  onClearBoard,
}: Props) {
  const [openMenu, setOpenMenu] = useState<'none' | 'shapes' | 'colors'>('none')
  const [confirmClear, setConfirmClear] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const tool = useCanvasUi((state) => state.tool)
  const lastShapeTool = useCanvasUi((state) => state.lastShapeTool)
  const color = useCanvasUi((state) => state.color)
  const strokeWidth = useCanvasUi((state) => state.strokeWidth)
  const setTool = useCanvasUi((state) => state.setTool)
  const setShapeTool = useCanvasUi((state) => state.setShapeTool)
  const setColor = useCanvasUi((state) => state.setColor)
  const setStrokeWidth = useCanvasUi((state) => state.setStrokeWidth)

  useEffect(() => {
    if (openMenu === 'none') return
    const onPointerDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpenMenu('none')
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenMenu('none')
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [openMenu])

  useEffect(() => {
    if (!confirmClear) return
    const timer = window.setTimeout(() => setConfirmClear(false), 2500)
    return () => window.clearTimeout(timer)
  }, [confirmClear])

  const imagesFull = imageCount >= MAX_CANVAS_IMAGES
  const geometryActive = isGeometryTool(tool)
  const activeShapeId: GeometryShapeType = geometryActive ? tool : lastShapeTool
  const ActiveShapeIcon = SHAPE_ICONS[activeShapeId]
  const activeShapeLabel = GEOMETRY_SHAPES.find((s) => s.id === activeShapeId)?.label ?? '图形'

  return (
    <div
      ref={wrapRef}
      className="pointer-events-none absolute left-3 top-3 z-20 flex max-w-[calc(100%-1.5rem)] flex-col items-start gap-1.5"
    >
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

      <div className="pointer-events-auto flex max-w-full flex-wrap items-center gap-1 rounded-2xl border border-line/80 bg-panel/95 p-1.5 shadow-xl shadow-black/30 backdrop-blur">
        {/* 选择 / 拖动（用于调整图片位置、大小、裁剪形状以及拖动几何图元） */}
        <button
          type="button"
          onClick={() => {
            setTool('select')
            setOpenMenu('none')
          }}
          title="选择 / 拖动调整 · V"
          aria-label="选择"
          aria-pressed={tool === 'select'}
          className={`grid h-7 w-7 place-items-center rounded-xl transition-colors ${
            tool === 'select' ? 'bg-panel-2 text-fg' : 'text-fg-faint hover:text-fg-dim'
          }`}
        >
          <MousePointer2 className="h-3.5 w-3.5" />
        </button>

        {/* 画笔 */}
        <button
          type="button"
          onClick={() => {
            setTool('pen')
            setOpenMenu('none')
          }}
          title="画笔 · B"
          aria-label="画笔"
          aria-pressed={tool === 'pen'}
          className={`grid h-7 w-7 place-items-center rounded-xl transition-colors ${
            tool === 'pen' ? 'bg-panel-2 text-fg' : 'text-fg-faint hover:text-fg-dim'
          }`}
        >
          <PenLine className="h-3.5 w-3.5" />
        </button>

        {/* 图形下拉菜单（8 种常用图形） */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              if (!geometryActive) setShapeTool(activeShapeId)
              setOpenMenu((prev) => (prev === 'shapes' ? 'none' : 'shapes'))
            }}
            title={`图形：${activeShapeLabel}（点击展开更多图形）`}
            aria-label="图形"
            aria-expanded={openMenu === 'shapes'}
            aria-pressed={geometryActive}
            className={`flex h-7 items-center gap-0.5 rounded-xl px-1.5 transition-colors ${
              geometryActive || openMenu === 'shapes'
                ? 'bg-panel-2 text-fg'
                : 'text-fg-faint hover:text-fg-dim'
            }`}
          >
            <ActiveShapeIcon className="h-3.5 w-3.5" />
            <ChevronDown className="h-3 w-3 opacity-70" />
          </button>

          {openMenu === 'shapes' && (
            <div className="absolute left-0 top-9 z-30 w-52 rounded-xl border border-line bg-panel p-1.5 shadow-2xl shadow-black/50">
              <div className="px-2 py-1 text-[10px] text-fg-faint">选择图形（按住 Shift 锁定比例）</div>
              <div className="mt-0.5 grid grid-cols-2 gap-1">
                {GEOMETRY_SHAPES.map(({ id, label, key }) => {
                  const Icon = SHAPE_ICONS[id]
                  const active = tool === id
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setShapeTool(id)
                        setOpenMenu('none')
                      }}
                      className={`flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                        active ? 'bg-accent/20 text-fg' : 'text-fg-dim hover:bg-panel-2 hover:text-fg'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{label}</span>
                      {key && <span className="ml-auto font-mono text-[10px] text-fg-faint">{key}</span>}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        {/* 文字 */}
        <button
          type="button"
          onClick={() => {
            setTool('text')
            setOpenMenu('none')
          }}
          title="文字 · T"
          aria-label="文字"
          aria-pressed={tool === 'text'}
          className={`grid h-7 w-7 place-items-center rounded-xl transition-colors ${
            tool === 'text' ? 'bg-panel-2 text-fg' : 'text-fg-faint hover:text-fg-dim'
          }`}
        >
          <Type className="h-3.5 w-3.5" />
        </button>

        {/* 激光笔 */}
        <button
          type="button"
          onClick={() => {
            setTool('laser')
            setOpenMenu('none')
          }}
          title="激光笔 · L"
          aria-label="激光笔"
          aria-pressed={tool === 'laser'}
          className={`grid h-7 w-7 place-items-center rounded-xl transition-colors ${
            tool === 'laser' ? 'bg-red-500/20 text-red-400' : 'text-fg-faint hover:text-fg-dim'
          }`}
        >
          <CircleDot className="h-3.5 w-3.5" />
        </button>

        {/* 橡皮 */}
        <button
          type="button"
          onClick={() => {
            setTool('eraser')
            setOpenMenu('none')
          }}
          title="橡皮 · E"
          aria-label="橡皮"
          aria-pressed={tool === 'eraser'}
          className={`grid h-7 w-7 place-items-center rounded-xl transition-colors ${
            tool === 'eraser' ? 'bg-panel-2 text-fg' : 'text-fg-faint hover:text-fg-dim'
          }`}
        >
          <Eraser className="h-3.5 w-3.5" />
        </button>

        <span className="mx-0.5 h-4 w-px bg-line" />

        {/* 颜色下拉菜单（12 预设色 + 自定义取色器） */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpenMenu((prev) => (prev === 'colors' ? 'none' : 'colors'))}
            title="选择颜色"
            aria-label="颜色"
            aria-expanded={openMenu === 'colors'}
            className={`flex h-7 items-center gap-1 rounded-xl px-1.5 transition-colors ${
              openMenu === 'colors' ? 'bg-panel-2' : 'hover:bg-panel-2/70'
            }`}
          >
            <span className="h-3.5 w-3.5 rounded-full ring-1 ring-white/25" style={{ background: color }} />
            <ChevronDown className="h-3 w-3 text-fg-faint" />
          </button>

          {openMenu === 'colors' && (
            <div className="absolute left-0 top-9 z-30 w-48 rounded-xl border border-line bg-panel p-2.5 shadow-2xl shadow-black/50">
              <div className="text-[10px] text-fg-faint">画笔与图形颜色</div>
              <div className="mt-2 grid grid-cols-6 gap-1.5">
                {PEN_COLORS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => {
                      setColor(item)
                      setOpenMenu('none')
                    }}
                    aria-label={`颜色 ${item}`}
                    className={`grid h-6 w-6 place-items-center rounded-full transition-transform ${
                      color.toLowerCase() === item.toLowerCase()
                        ? 'ring-2 ring-fg'
                        : 'hover:scale-110'
                    }`}
                  >
                    <span className="h-4 w-4 rounded-full" style={{ background: item }} />
                  </button>
                ))}
              </div>

              <label className="mt-2.5 flex cursor-pointer items-center justify-between rounded-lg border border-line bg-ink px-2 py-1.5 text-[11px] text-fg-dim hover:border-fg-faint/50">
                <span>自定义颜色</span>
                <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase text-fg-faint">
                  {color}
                  <input
                    type="color"
                    value={color}
                    onChange={(event) => setColor(event.target.value)}
                    aria-label="自定义颜色"
                    className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                  />
                </span>
              </label>
            </div>
          )}
        </div>

        {/* 线宽 3 档 */}
        <div className="flex items-center gap-0.5">
          {STROKE_WIDTHS.map((width) => (
            <button
              key={width}
              type="button"
              onClick={() => setStrokeWidth(width)}
              title={`线宽 ${width}`}
              aria-label={`线宽 ${width}`}
              className={`grid h-6 w-6 place-items-center rounded-full ${
                strokeWidth === width ? 'bg-panel-2' : 'hover:bg-panel-2/60'
              }`}
            >
              <span className="rounded-full bg-fg-dim" style={{ width: width + 2, height: width + 2 }} />
            </button>
          ))}
        </div>

        <span className="mx-0.5 h-4 w-px bg-line" />

        {/* 导入图片 */}
        <button
          type="button"
          disabled={imagesFull}
          onClick={() => {
            setOpenMenu('none')
            fileInputRef.current?.click()
          }}
          title={
            imagesFull
              ? `最多贴 ${MAX_CANVAS_IMAGES} 张图`
              : '导入图片（支持拖动、缩放与裁剪形状，也可 Ctrl+V 或拖放）'
          }
          aria-label="贴入图片"
          className="grid h-7 w-7 place-items-center rounded-xl text-fg-faint transition-colors enabled:hover:bg-panel-2 enabled:hover:text-fg disabled:opacity-40"
        >
          <ImagePlus className="h-3.5 w-3.5" />
        </button>

        <span className="mx-0.5 h-4 w-px bg-line" />

        {/* 撤销上一步 / 重做下一步（直接放在画板工具栏，抬手即点） */}
        <button
          type="button"
          disabled={undoCount === 0}
          onClick={onUndo}
          title={`撤销上一步 · Ctrl+Z（可撤 ${undoCount} 步）`}
          aria-label="画板撤销"
          className="grid h-7 w-7 place-items-center rounded-xl text-fg-dim transition-colors enabled:hover:bg-panel-2 enabled:hover:text-fg disabled:text-fg-faint/35"
        >
          <Undo2 className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          disabled={redoCount === 0}
          onClick={onRedo}
          title={`重做下一步 · Ctrl+Shift+Z（可重做 ${redoCount} 步）`}
          aria-label="画板重做"
          className="grid h-7 w-7 place-items-center rounded-xl text-fg-dim transition-colors enabled:hover:bg-panel-2 enabled:hover:text-fg disabled:text-fg-faint/35"
        >
          <Redo2 className="h-3.5 w-3.5" />
        </button>

        {/* 清空画板 */}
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
          title={confirmClear ? '再点一次确认清空画板（可撤销）' : '清空画板（可撤销）'}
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
    </div>
  )
}
