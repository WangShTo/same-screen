import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Layer, Stage } from 'react-konva'
import {
  ChevronDown,
  CircleDot,
  Eraser,
  MoveUpRight,
  PenLine,
  Redo2,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import type Konva from 'konva'
import type * as Y from 'yjs'
import type { Awareness } from 'y-protocols/awareness'
import { AWARENESS_THROTTLE_MS, withLocalOrigin } from '@/lib/ydoc'
import { ShapeNode } from './ShapeNode'
import { isShape, PEN_COLORS, shapeId, STROKE_WIDTHS, type Shape } from './types'

type InkTool = 'pen' | 'arrow' | 'rect' | 'laser' | 'eraser'
type LaserPoint = { x: number; y: number; t: number }
type LaserTrail = { color: string; points: LaserPoint[] }
type AwarenessLaser = { id?: number; points?: number[]; color?: string; ts?: number }

const LASER_FADE_MS = 900
const LASER_MAX_POINTS = 48
const LASER_COLOR = '#ff4d4f'

type Props = {
  ydoc: Y.Doc
  userId: string
  undoManager: Y.UndoManager
  undoState: { undo: number; redo: number }
  awareness: Awareness | null
  active: boolean
  visible: boolean
  readOnly: boolean
  scroll: { left: number; top: number }
  onScrollWheel: (deltaX: number, deltaY: number) => void
  onClose: () => void
}

function readCodeShapes(map: Y.Map<Shape>): Shape[] {
  return [...map.values()].filter((s) => isShape(s) && s.type !== 'image')
}

/**
 * 代码区透明批注覆盖层：
 * - 数据独立存在 `Y.Map('codeShapes')`，与代码文字和独立白板互不冲突，实时同步并进入回放；
 * - 随 CodeMirror 滚动偏移同步平移，笔迹始终锚定在对应代码行上；
 * - 开启批注时可直接用画笔/箭头/矩形/激光笔/橡皮圈画代码，滚动滚轮自动穿透给底层代码。
 */
export function CodeInkOverlay({
  ydoc,
  userId,
  undoManager,
  undoState,
  awareness,
  active,
  visible,
  readOnly,
  scroll,
  onScrollWheel,
  onClose,
}: Props) {
  const map = useMemo(() => ydoc.getMap<Shape>('codeShapes'), [ydoc])
  const wrapRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<Konva.Stage>(null)
  const laserCanvasRef = useRef<HTMLCanvasElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const startRef = useRef<{ x: number; y: number } | null>(null)
  const pointsRef = useRef<number[]>([])

  const [size, setSize] = useState({ w: 0, h: 0 })
  const [shapes, setShapes] = useState<Shape[]>(() => readCodeShapes(map))
  const [draft, setDraft] = useState<Shape | null>(null)
  const [tool, setTool] = useState<InkTool>('pen')
  const [color, setColor] = useState<string>('#f2b878')
  const [strokeWidth, setStrokeWidth] = useState<number>(3)
  const [colorOpen, setColorOpen] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)

  const scrollRef = useRef(scroll)
  scrollRef.current = scroll
  const sizeRef = useRef(size)
  sizeRef.current = size

  const lastLaserSentRef = useRef(0)
  const laserActiveRef = useRef(false)
  const laserStrokeIdRef = useRef(0)
  const laserTrailsRef = useRef<Map<number, LaserTrail>>(new Map())
  const remoteLaserStampRef = useRef<Map<number, number>>(new Map())
  const laserRafRef = useRef<number | null>(null)

  useEffect(() => {
    const sync = () => setShapes(readCodeShapes(map))
    map.observe(sync)
    sync()
    return () => map.unobserve(sync)
  }, [map])

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect) setSize({ w: Math.round(rect.width), h: Math.round(rect.height) })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!confirmClear) return
    const timer = window.setTimeout(() => setConfirmClear(false), 2500)
    return () => window.clearTimeout(timer)
  }, [confirmClear])

  useEffect(() => {
    if (!colorOpen) return
    const onDown = (event: MouseEvent) => {
      if (!toolbarRef.current?.contains(event.target as Node)) setColorOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [colorOpen])

  // 批注激活时支持 Esc 退出与 Ctrl+Z / Ctrl+Shift+Z 撤销批注
  useEffect(() => {
    if (!active || readOnly) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }
      const key = event.key.toLowerCase()
      if ((event.metaKey || event.ctrlKey) && !event.altKey) {
        if (key === 'z') {
          event.preventDefault()
          if (event.shiftKey) undoManager.redo()
          else undoManager.undo()
        } else if (key === 'y') {
          event.preventDefault()
          undoManager.redo()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [active, readOnly, undoManager, onClose])

  const scheduleLaserRender = useCallback(() => {
    if (laserRafRef.current !== null) return
    const draw = (now: number) => {
      laserRafRef.current = null
      const canvas = laserCanvasRef.current
      if (!canvas) return
      const ctx = canvas.getContext('2d')
      if (!ctx) return

      const dpr = window.devicePixelRatio || 1
      const w = sizeRef.current.w
      const h = sizeRef.current.h
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)

      const curScroll = scrollRef.current
      ctx.setTransform(dpr, 0, 0, dpr, -curScroll.left * dpr, -curScroll.top * dpr)

      let anyActive = false
      laserTrailsRef.current.forEach((trail, key) => {
        const fresh = trail.points.filter((pt) => now - pt.t < LASER_FADE_MS)
        if (fresh.length === 0) {
          laserTrailsRef.current.delete(key)
          return
        }
        trail.points = fresh
        anyActive = true

        ctx.save()
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.shadowColor = trail.color
        ctx.shadowBlur = 10
        for (let i = 1; i < fresh.length; i++) {
          const a = fresh[i - 1]!
          const b = fresh[i]!
          const life = Math.max(0, 1 - (now - b.t) / LASER_FADE_MS)
          if (life <= 0) continue
          ctx.globalAlpha = life * 0.85
          ctx.strokeStyle = trail.color
          ctx.lineWidth = Math.max(1, 6 * life)
          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          ctx.lineTo(b.x, b.y)
          ctx.stroke()

          ctx.globalAlpha = life * 0.95
          ctx.strokeStyle = '#ffffff'
          ctx.lineWidth = Math.max(0.5, 2 * life)
          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          ctx.lineTo(b.x, b.y)
          ctx.stroke()
        }
        ctx.restore()
      })

      if (anyActive) laserRafRef.current = window.requestAnimationFrame(draw)
    }
    laserRafRef.current = window.requestAnimationFrame(draw)
  }, [])

  useEffect(() => {
    if (laserTrailsRef.current.size > 0) scheduleLaserRender()
  }, [scroll.left, scroll.top, size.w, size.h, scheduleLaserRender])

  useEffect(() => {
    return () => {
      if (laserRafRef.current !== null) {
        window.cancelAnimationFrame(laserRafRef.current)
        laserRafRef.current = null
      }
      awareness?.setLocalStateField('codeLaser', null)
    }
  }, [awareness])

  useEffect(() => {
    if (!awareness) return
    const sync = () => {
      const now = performance.now()
      let updated = false
      awareness.getStates().forEach((state, clientId) => {
        if (clientId === awareness.clientID) return
        const laser = state.codeLaser as AwarenessLaser | null | undefined
        if (!laser || !Array.isArray(laser.points) || laser.points.length < 2 || typeof laser.ts !== 'number') {
          return
        }
        const prevTs = remoteLaserStampRef.current.get(clientId) ?? 0
        if (laser.ts <= prevTs) return
        remoteLaserStampRef.current.set(clientId, laser.ts)
        const pts: LaserPoint[] = []
        const count = Math.floor(laser.points.length / 2)
        for (let i = 0; i < count; i++) {
          const x = laser.points[i * 2]
          const y = laser.points[i * 2 + 1]
          if (typeof x !== 'number' || typeof y !== 'number') continue
          pts.push({ x, y, t: now - (count - 1 - i) * 14 })
        }
        if (pts.length > 0) {
          laserTrailsRef.current.set(clientId, {
            color: typeof laser.color === 'string' ? laser.color : LASER_COLOR,
            points: pts,
          })
          updated = true
        }
      })
      if (updated) scheduleLaserRender()
    }
    awareness.on('change', sync)
    sync()
    return () => awareness.off('change', sync)
  }, [awareness, scheduleLaserRender])

  function publishLaser(points: LaserPoint[] | null) {
    if (!awareness) return
    if (points === null) {
      awareness.setLocalStateField('codeLaser', null)
      return
    }
    const now = Date.now()
    if (now - lastLaserSentRef.current < AWARENESS_THROTTLE_MS) return
    lastLaserSentRef.current = now
    const flat: number[] = []
    for (const p of points.slice(-36)) {
      flat.push(Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10)
    }
    awareness.setLocalStateField('codeLaser', {
      id: laserStrokeIdRef.current,
      points: flat,
      color: LASER_COLOR,
      ts: now,
    })
  }

  function pointer(): { x: number; y: number } | null {
    return stageRef.current?.getRelativePointerPosition() ?? null
  }

  function eraseAt() {
    const stage = stageRef.current
    const screen = stage?.getPointerPosition()
    if (!stage || !screen) return
    const node = stage.getIntersection(screen)
    const id = node?.id()
    if (!id || !map.has(id)) return
    withLocalOrigin(ydoc, () => {
      map.delete(id)
    })
  }

  function handlePointerDown(event: Konva.KonvaEventObject<PointerEvent>) {
    if (!active || readOnly || event.evt.button !== 0) return
    const pos = pointer()
    if (!pos) return

    if (tool === 'eraser') {
      eraseAt()
      return
    }
    if (tool === 'laser') {
      laserActiveRef.current = true
      laserStrokeIdRef.current += 1
      const selfId = awareness?.clientID ?? -1
      const pt = { x: pos.x, y: pos.y, t: performance.now() }
      laserTrailsRef.current.set(selfId, { color: LASER_COLOR, points: [pt] })
      scheduleLaserRender()
      publishLaser([pt])
      return
    }

    startRef.current = pos
    if (tool === 'pen') {
      pointsRef.current = [pos.x, pos.y]
      setDraft({ id: shapeId(), type: 'pen', points: [pos.x, pos.y], color, width: strokeWidth, userId })
    } else if (tool === 'rect') {
      setDraft({ id: shapeId(), type: 'rect', x: pos.x, y: pos.y, w: 0, h: 0, color, width: strokeWidth, userId })
    } else {
      setDraft({
        id: shapeId(),
        type: 'arrow',
        points: [pos.x, pos.y, pos.x, pos.y],
        color,
        width: strokeWidth,
        userId,
      })
    }
  }

  function handlePointerMove(event: Konva.KonvaEventObject<PointerEvent>) {
    if (!active || readOnly) return
    const pos = pointer()
    if (!pos) return

    if (tool === 'eraser') {
      if (event.evt.buttons === 1 || event.evt.pointerType === 'touch') eraseAt()
      return
    }
    if (tool === 'laser') {
      if (!laserActiveRef.current) return
      const selfId = awareness?.clientID ?? -1
      const now = performance.now()
      const existing = laserTrailsRef.current.get(selfId)?.points ?? []
      const fresh = existing.filter((pt) => now - pt.t < LASER_FADE_MS)
      const last = fresh[fresh.length - 1]
      if (last && Math.hypot(pos.x - last.x, pos.y - last.y) < 1.5) return
      fresh.push({ x: pos.x, y: pos.y, t: now })
      if (fresh.length > LASER_MAX_POINTS) fresh.splice(0, fresh.length - LASER_MAX_POINTS)
      laserTrailsRef.current.set(selfId, { color: LASER_COLOR, points: fresh })
      scheduleLaserRender()
      publishLaser(fresh)
      return
    }

    const start = startRef.current
    if (!start || !draft) return

    if (draft.type === 'pen') {
      const pts = pointsRef.current
      const lx = pts[pts.length - 2] ?? start.x
      const ly = pts[pts.length - 1] ?? start.y
      if (Math.hypot(pos.x - lx, pos.y - ly) < 1.5) return
      pointsRef.current = [...pts, pos.x, pos.y]
      setDraft({ ...draft, points: pointsRef.current })
    } else if (draft.type === 'rect') {
      setDraft({ ...draft, w: pos.x - start.x, h: pos.y - start.y })
    } else if (draft.type === 'arrow') {
      setDraft({ ...draft, points: [start.x, start.y, pos.x, pos.y] })
    }
  }

  function handlePointerUp() {
    if (laserActiveRef.current) {
      laserActiveRef.current = false
      publishLaser(null)
      return
    }
    const shape = draft
    startRef.current = null
    pointsRef.current = []
    setDraft(null)
    if (!shape) return

    if (shape.type === 'pen') {
      if ((shape.points?.length ?? 0) < 4) return
      withLocalOrigin(ydoc, () => map.set(shape.id, shape))
    } else if (shape.type === 'rect') {
      if (Math.abs(shape.w ?? 0) < 3 || Math.abs(shape.h ?? 0) < 3) return
      const x = Math.min(shape.x ?? 0, (shape.x ?? 0) + (shape.w ?? 0))
      const y = Math.min(shape.y ?? 0, (shape.y ?? 0) + (shape.h ?? 0))
      withLocalOrigin(ydoc, () =>
        map.set(shape.id, { ...shape, x, y, w: Math.abs(shape.w ?? 0), h: Math.abs(shape.h ?? 0) }),
      )
    } else if (shape.type === 'arrow') {
      const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = shape.points ?? []
      if (Math.hypot(x2 - x1, y2 - y1) < 6) return
      withLocalOrigin(ydoc, () => map.set(shape.id, shape))
    }
  }

  function clearInk() {
    if (readOnly || map.size === 0) return
    withLocalOrigin(ydoc, () => {
      for (const key of [...map.keys()]) map.delete(key)
    })
  }

  const interactive = active && !readOnly

  return (
    <div
      ref={wrapRef}
      className={`absolute inset-0 z-10 overflow-hidden ${
        interactive ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
      style={{
        cursor: interactive ? (tool === 'eraser' ? 'cell' : 'crosshair') : undefined,
        touchAction: interactive ? 'none' : undefined,
      }}
      onWheel={(event) => {
        if (!interactive) return
        onScrollWheel(event.deltaX, event.deltaY)
      }}
    >
      {visible && size.w > 0 && size.h > 0 && (
        <Stage
          ref={stageRef}
          width={size.w}
          height={size.h}
          x={-scroll.left}
          y={-scroll.top}
          listening={interactive}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
        >
          <Layer listening={interactive && tool === 'eraser'}>
            {shapes.map((shape) => (
              <ShapeNode key={shape.id} shape={shape} />
            ))}
          </Layer>
          <Layer listening={false}>{draft && <ShapeNode shape={draft} />}</Layer>
        </Stage>
      )}

      <canvas
        ref={laserCanvasRef}
        className={`pointer-events-none absolute inset-0 h-full w-full ${visible ? '' : 'hidden'}`}
      />

      {interactive && (
        <div
          ref={toolbarRef}
          className="pointer-events-auto absolute right-3 top-2.5 z-20 flex flex-wrap items-center gap-1 rounded-2xl border border-accent/40 bg-panel/95 p-1.5 shadow-2xl shadow-black/50 backdrop-blur"
          onPointerDown={(event) => event.stopPropagation()}
        >
          {(
            [
              { id: 'pen', label: '画笔', Icon: PenLine },
              { id: 'arrow', label: '箭头', Icon: MoveUpRight },
              { id: 'rect', label: '框选', Icon: Square },
              { id: 'laser', label: '激光笔', Icon: CircleDot },
              { id: 'eraser', label: '橡皮', Icon: Eraser },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTool(id)}
              title={`代码批注 · ${label}`}
              aria-label={`批注${label}`}
              aria-pressed={tool === id}
              className={`grid h-7 w-7 place-items-center rounded-xl transition-colors ${
                tool === id
                  ? id === 'laser'
                    ? 'bg-red-500/20 text-red-400'
                    : 'bg-panel-2 text-fg'
                  : 'text-fg-faint hover:text-fg-dim'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
            </button>
          ))}

          <span className="mx-0.5 h-4 w-px bg-line" />

          {/* 批注颜色下拉 */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setColorOpen((v) => !v)}
              title="批注颜色"
              aria-label="批注颜色"
              className="flex h-7 items-center gap-0.5 rounded-xl px-1.5 hover:bg-panel-2"
            >
              <span className="h-3.5 w-3.5 rounded-full ring-1 ring-white/25" style={{ background: color }} />
              <ChevronDown className="h-3 w-3 text-fg-faint" />
            </button>
            {colorOpen && (
              <div className="absolute right-0 top-9 z-30 w-44 rounded-xl border border-line bg-panel p-2 shadow-2xl shadow-black/50">
                <div className="grid grid-cols-6 gap-1">
                  {PEN_COLORS.map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => {
                        setColor(item)
                        setColorOpen(false)
                      }}
                      className={`grid h-6 w-6 place-items-center rounded-full ${
                        color === item ? 'ring-2 ring-fg' : 'hover:scale-110'
                      }`}
                    >
                      <span className="h-3.5 w-3.5 rounded-full" style={{ background: item }} />
                    </button>
                  ))}
                </div>
                <label className="mt-2 flex cursor-pointer items-center justify-between rounded-lg border border-line bg-ink px-2 py-1 text-[10px] text-fg-dim">
                  <span>自定义</span>
                  <input
                    type="color"
                    value={color}
                    onChange={(event) => setColor(event.target.value)}
                    className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                  />
                </label>
              </div>
            )}
          </div>

          <div className="hidden items-center gap-0.5 sm:flex">
            {STROKE_WIDTHS.map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setStrokeWidth(w)}
                aria-label={`批注线宽 ${w}`}
                className={`grid h-6 w-6 place-items-center rounded-full ${
                  strokeWidth === w ? 'bg-panel-2' : 'hover:bg-panel-2/60'
                }`}
              >
                <span className="rounded-full bg-fg-dim" style={{ width: w + 1, height: w + 1 }} />
              </button>
            ))}
          </div>

          <span className="mx-0.5 h-4 w-px bg-line" />

          <button
            type="button"
            disabled={undoState.undo === 0}
            onClick={() => undoManager.undo()}
            title="撤销上一笔批注 (Ctrl+Z)"
            aria-label="批注撤销"
            className="grid h-7 w-7 place-items-center rounded-xl text-fg-dim enabled:hover:bg-panel-2 enabled:hover:text-fg disabled:text-fg-faint/35"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={undoState.redo === 0}
            onClick={() => undoManager.redo()}
            title="重做下一笔批注 (Ctrl+Shift+Z)"
            aria-label="批注重做"
            className="grid h-7 w-7 place-items-center rounded-xl text-fg-dim enabled:hover:bg-panel-2 enabled:hover:text-fg disabled:text-fg-faint/35"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            disabled={shapes.length === 0}
            onClick={() => {
              if (!confirmClear) {
                setConfirmClear(true)
                return
              }
              setConfirmClear(false)
              clearInk()
            }}
            title={confirmClear ? '再点一次确认清空代码批注' : '清空代码批注（可撤销）'}
            aria-label={confirmClear ? '确认清空代码批注' : '清空代码批注'}
            className={`flex h-7 items-center gap-1 rounded-xl px-1.5 text-[11px] disabled:opacity-35 ${
              confirmClear
                ? 'bg-red-500/20 text-red-300'
                : 'text-fg-faint enabled:hover:bg-panel-2 enabled:hover:text-fg'
            }`}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {confirmClear && <span>确认?</span>}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="ml-0.5 flex h-7 items-center gap-1 rounded-xl bg-accent/20 px-2 text-[11px] text-accent hover:bg-accent/30"
            title="退出批注画笔回到代码编辑 (Esc)"
          >
            <X className="h-3 w-3" />
            完成
          </button>
        </div>
      )}
    </div>
  )
}
