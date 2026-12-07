import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Circle, Group, Layer, Stage, Text, Transformer } from 'react-konva'
import { Trash2 } from 'lucide-react'
import type Konva from 'konva'
import type * as Y from 'yjs'
import type { Awareness } from 'y-protocols/awareness'
import { AWARENESS_THROTTLE_MS, withLocalOrigin } from '@/lib/ydoc'
import { CanvasToolbar } from './CanvasToolbar'
import { compressImageBlob } from './imagePaste'
import { ShapeNode } from './ShapeNode'
import { useCanvasUi } from './store'
import {
  IMAGE_CLIP_SHAPES,
  isBoxShape,
  isLineLikeShape,
  isShape,
  MAX_CANVAS_IMAGES,
  orderShapesForRender,
  shapeId,
  type ImageClipShape,
  type Shape,
} from './types'

type Props = {
  ydoc: Y.Doc
  userId: string
  undoManager: Y.UndoManager
  undoState: { undo: number; redo: number }
  awareness: Awareness | null
  readOnly?: boolean
  pan: { x: number; y: number }
  onPanChange: (next: { x: number; y: number }, fromUser: boolean) => void
}

type PeerCursor = {
  id: number
  x: number
  y: number
  name: string
  color: string
}

type LaserPoint = { x: number; y: number; t: number }
type LaserTrail = { color: string; points: LaserPoint[] }
type AwarenessLaser = { id?: number; points?: number[]; color?: string; ts?: number }

const LASER_FADE_MS = 900
const LASER_MAX_POINTS = 48
const LASER_COLOR = '#ff4d4f'

function cursorForTool(tool: string): string {
  if (tool === 'select') return 'default'
  if (tool === 'text') return 'text'
  if (tool === 'eraser') return 'cell'
  return 'crosshair'
}

function readShapes(map: Y.Map<Shape>): Shape[] {
  return orderShapesForRender([...map.values()].filter(isShape))
}

/** 独立缓存静态图元层：平移、实时草稿、激光笔和远端光标变化时不重 diff 整个图元列表 */
const ShapesLayer = memo(function ShapesLayer({
  shapes,
  listening,
  selectable,
  selectedId,
  onSelect,
  onTransformChange,
}: {
  shapes: Shape[]
  listening: boolean
  selectable: boolean
  selectedId: string | null
  onSelect: (id: string) => void
  onTransformChange: (id: string, patch: Partial<Shape>) => void
}) {
  return (
    <Layer listening={listening}>
      {shapes.map((shape) => (
        <ShapeNode
          key={shape.id}
          shape={shape}
          selectable={selectable}
          selected={selectedId === shape.id}
          onSelect={onSelect}
          onTransformChange={onTransformChange}
        />
      ))}
    </Layer>
  )
})

function snapLinePoint(
  start: { x: number; y: number },
  pos: { x: number; y: number },
  shiftKey: boolean,
): { x: number; y: number } {
  if (!shiftKey) return pos
  const dx = pos.x - start.x
  const dy = pos.y - start.y
  const len = Math.hypot(dx, dy)
  if (len === 0) return pos
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
  return { x: start.x + Math.cos(angle) * len, y: start.y + Math.sin(angle) * len }
}

export function Whiteboard({
  ydoc,
  userId,
  undoManager,
  undoState,
  awareness,
  readOnly = false,
  pan,
  onPanChange,
}: Props) {
  const map = useMemo(() => ydoc.getMap<Shape>('shapes'), [ydoc])
  const tool = useCanvasUi((state) => state.tool)
  const color = useCanvasUi((state) => state.color)
  const strokeWidth = useCanvasUi((state) => state.strokeWidth)
  const setTool = useCanvasUi((state) => state.setTool)
  const setShapeTool = useCanvasUi((state) => state.setShapeTool)

  const wrapRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<Konva.Stage>(null)
  const trRef = useRef<Konva.Transformer>(null)
  const laserCanvasRef = useRef<HTMLCanvasElement>(null)
  const startRef = useRef<{ x: number; y: number } | null>(null)
  const pointsRef = useRef<number[]>([])
  const textInputRef = useRef<HTMLInputElement>(null)

  const [size, setSize] = useState({ w: 0, h: 0 })
  const [shapes, setShapes] = useState<Shape[]>(() => readShapes(map))
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Shape | null>(null)
  const [textDraft, setTextDraft] = useState<{ x: number; y: number; value: string } | null>(null)
  const [peerCursors, setPeerCursors] = useState<PeerCursor[]>([])
  const [spaceHeld, setSpaceHeld] = useState(false)
  const [panning, setPanning] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [toast, setToast] = useState('')

  const panRef = useRef(pan)
  panRef.current = pan
  const sizeRef = useRef(size)
  sizeRef.current = size

  const panDragRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)
  const touchPointsRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchMidRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)

  const lastSentRef = useRef(0)
  const lastLaserSentRef = useRef(0)
  const laserActiveRef = useRef(false)
  const laserStrokeIdRef = useRef(0)
  const laserTrailsRef = useRef<Map<number, LaserTrail>>(new Map())
  const remoteLaserStampRef = useRef<Map<number, number>>(new Map())
  const laserRafRef = useRef<number | null>(null)

  const imageCount = useMemo(() => shapes.filter((s) => s.type === 'image').length, [shapes])
  const selectedShape = useMemo(
    () => (selectedId ? (shapes.find((s) => s.id === selectedId) ?? null) : null),
    [shapes, selectedId],
  )

  const flashToast = useCallback((msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast((prev) => (prev === msg ? '' : prev)), 2400)
  }, [])

  // 共享图元跟着 Y.Map 走，不另存一份
  useEffect(() => {
    const sync = () => setShapes(readShapes(map))
    map.observe(sync)
    sync()
    return () => map.unobserve(sync)
  }, [map])

  // 切离选择工具或目标被删除时自动取消选中
  useEffect(() => {
    if (tool !== 'select' || readOnly) setSelectedId(null)
  }, [tool, readOnly])

  useEffect(() => {
    if (selectedId && !shapes.some((s) => s.id === selectedId)) {
      setSelectedId(null)
    }
  }, [shapes, selectedId])

  // 将 Konva Transformer 绑定到当前选中的图片或几何图元（提供类 Office 8 点自由缩放）
  useEffect(() => {
    const tr = trRef.current
    const stage = stageRef.current
    if (!tr || !stage) return
    if (readOnly || tool !== 'select' || !selectedId || !selectedShape || selectedShape.type === 'text') {
      tr.nodes([])
      tr.getLayer()?.batchDraw()
      return
    }
    const targetNode = stage.findOne(`#${selectedId}`)
    if (targetNode) {
      tr.nodes([targetNode])
      tr.getLayer()?.batchDraw()
    } else {
      tr.nodes([])
    }
  }, [selectedId, selectedShape, tool, readOnly, shapes])

  const handleTransformChange = useCallback(
    (id: string, patch: Partial<Shape>) => {
      if (readOnly) return
      const cur = map.get(id)
      if (!cur) return
      withLocalOrigin(ydoc, () => {
        map.set(id, { ...cur, ...patch })
      })
    },
    [readOnly, map, ydoc],
  )

  const handleChangeImageClip = useCallback(
    (clipShape: ImageClipShape) => {
      if (!selectedId || readOnly) return
      handleTransformChange(selectedId, { clipShape })
    },
    [selectedId, readOnly, handleTransformChange],
  )

  const handleDeleteSelected = useCallback(() => {
    if (!selectedId || readOnly || !map.has(selectedId)) return
    const target = selectedId
    setSelectedId(null)
    withLocalOrigin(ydoc, () => {
      map.delete(target)
    })
  }, [selectedId, readOnly, map, ydoc])

  // 启动激光笔 60fps 渐隐渲染循环（无拖尾点时自动休眠，零空转 CPU）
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

      const curPan = panRef.current
      ctx.setTransform(dpr, 0, 0, dpr, curPan.x * dpr, curPan.y * dpr)

      let anyActive = false
      laserTrailsRef.current.forEach((trail, key) => {
        const fresh = trail.points.filter((pt) => now - pt.t < LASER_FADE_MS)
        if (fresh.length === 0) {
          laserTrailsRef.current.delete(key)
          return
        }
        trail.points = fresh
        anyActive = true

        if (fresh.length === 1) {
          const p = fresh[0]!
          const life = Math.max(0, 1 - (now - p.t) / LASER_FADE_MS)
          ctx.save()
          ctx.globalAlpha = life
          ctx.fillStyle = trail.color
          ctx.shadowColor = trail.color
          ctx.shadowBlur = 10
          ctx.beginPath()
          ctx.arc(p.x, p.y, 4 * life, 0, Math.PI * 2)
          ctx.fill()
          ctx.restore()
          return
        }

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

      if (anyActive) {
        laserRafRef.current = window.requestAnimationFrame(draw)
      }
    }
    laserRafRef.current = window.requestAnimationFrame(draw)
  }, [])

  useEffect(() => {
    if (laserTrailsRef.current.size > 0) scheduleLaserRender()
  }, [pan.x, pan.y, size.w, size.h, scheduleLaserRender])

  useEffect(() => {
    return () => {
      if (laserRafRef.current !== null) {
        window.cancelAnimationFrame(laserRafRef.current)
        laserRafRef.current = null
      }
    }
  }, [])

  // 别人的光标 + 激光笔：走 awareness，不进文档；本地 50ms 节流
  useEffect(() => {
    if (!awareness) return
    const sync = () => {
      const next: PeerCursor[] = []
      const now = performance.now()
      let laserUpdated = false

      awareness.getStates().forEach((state, clientId) => {
        if (clientId === awareness.clientID) return
        const board = state.board as { x?: number; y?: number } | undefined
        if (board && typeof board.x === 'number' && typeof board.y === 'number') {
          const user = state.user as { name?: string; color?: string } | undefined
          next.push({
            id: clientId,
            x: board.x,
            y: board.y,
            name: user?.name ?? '对方',
            color: user?.color ?? '#6ea8fe',
          })
        }

        const laser = state.laser as AwarenessLaser | null | undefined
        if (laser && Array.isArray(laser.points) && laser.points.length >= 2 && typeof laser.ts === 'number') {
          const prevTs = remoteLaserStampRef.current.get(clientId) ?? 0
          if (laser.ts > prevTs) {
            remoteLaserStampRef.current.set(clientId, laser.ts)
            const pts: LaserPoint[] = []
            const count = Math.floor(laser.points.length / 2)
            for (let i = 0; i < count; i++) {
              const x = laser.points[i * 2]
              const y = laser.points[i * 2 + 1]
              if (typeof x !== 'number' || typeof y !== 'number') continue
              const ageOffset = (count - 1 - i) * 14
              pts.push({ x, y, t: now - ageOffset })
            }
            if (pts.length > 0) {
              laserTrailsRef.current.set(clientId, {
                color: typeof laser.color === 'string' ? laser.color : LASER_COLOR,
                points: pts,
              })
              laserUpdated = true
            }
          }
        }
      })

      setPeerCursors(next)
      if (laserUpdated) scheduleLaserRender()
    }
    awareness.on('change', sync)
    sync()
    return () => awareness.off('change', sync)
  }, [awareness, scheduleLaserRender])

  function publishPointer(pos: { x: number; y: number } | null) {
    if (!awareness) return
    const now = Date.now()
    if (now - lastSentRef.current < AWARENESS_THROTTLE_MS) return
    lastSentRef.current = now
    awareness.setLocalStateField('board', pos)
  }

  function publishLaser(points: LaserPoint[] | null) {
    if (!awareness) return
    if (points === null) {
      awareness.setLocalStateField('laser', null)
      return
    }
    const now = Date.now()
    if (now - lastLaserSentRef.current < AWARENESS_THROTTLE_MS) return
    lastLaserSentRef.current = now
    const flat: number[] = []
    const slice = points.slice(-36)
    for (const p of slice) {
      flat.push(Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10)
    }
    awareness.setLocalStateField('laser', {
      id: laserStrokeIdRef.current,
      points: flat,
      color: LASER_COLOR,
      ts: now,
    })
  }

  // 画布尺寸跟容器走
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

  // 贴入图片：导入后自动切到「选择」工具并选中，像 Office 一样立刻可拖动、缩放和换形状
  const insertImageBlob = useCallback(
    async (blob: Blob) => {
      if (readOnly) return
      const curImages = [...map.values()].filter((s) => isShape(s) && s.type === 'image').length
      if (curImages >= MAX_CANVAS_IMAGES) {
        flashToast(`画板最多贴 ${MAX_CANVAS_IMAGES} 张图，选中旧图按 Delete 或用橡皮删掉再贴`)
        return
      }
      try {
        const { src, w, h } = await compressImageBlob(blob)
        const curPan = panRef.current
        const curSize = sizeRef.current
        const offset = curImages * 24
        const x = Math.round(-curPan.x + Math.max(24, (curSize.w - w) / 2) + offset)
        const y = Math.round(-curPan.y + Math.max(60, (curSize.h - h) / 2) + offset)
        const id = shapeId()
        withLocalOrigin(ydoc, () => {
          map.set(id, {
            id,
            type: 'image',
            x,
            y,
            w,
            h,
            src,
            clipShape: 'rect',
            color: '#ffffff',
            width: 0,
            userId,
          })
        })
        setTool('select')
        setSelectedId(id)
        flashToast('已贴图：可直接拖动位置、拖角点缩放或切换形状')
      } catch (err: unknown) {
        flashToast(err instanceof Error ? err.message : '贴图失败')
      }
    },
    [readOnly, map, ydoc, userId, setTool, flashToast],
  )

  // 全局监听 Ctrl/⌘+V 粘贴截图到画板
  useEffect(() => {
    if (readOnly) return
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA') return
      const items = event.clipboardData?.items
      if (!items) return
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile()
          if (file) {
            event.preventDefault()
            void insertImageBlob(file)
            return
          }
        }
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [readOnly, insertImageBlob])

  // 快捷键：V/B/R/O/D/A/T/L/E；Ctrl+Z 撤销、Ctrl+Shift+Z / Ctrl+Y 重做；Delete 删除选中图元
  useEffect(() => {
    if (readOnly) return
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.isContentEditable || target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA') return
      const key = event.key.toLowerCase()
      if ((event.metaKey || event.ctrlKey) && !event.altKey) {
        if (key === 'z') {
          event.preventDefault()
          if (event.shiftKey) undoManager.redo()
          else undoManager.undo()
          return
        }
        if (key === 'y') {
          event.preventDefault()
          undoManager.redo()
          return
        }
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId) {
        event.preventDefault()
        handleDeleteSelected()
        return
      }
      if (key === 'v') {
        setTool('select')
        event.preventDefault()
      } else if (key === 'b') {
        setTool('pen')
        event.preventDefault()
      } else if (key === 't') {
        setTool('text')
        event.preventDefault()
      } else if (key === 'l') {
        setTool('laser')
        event.preventDefault()
      } else if (key === 'e') {
        setTool('eraser')
        event.preventDefault()
      } else if (key === 'r') {
        setShapeTool('rect')
        event.preventDefault()
      } else if (key === 'o') {
        setShapeTool('ellipse')
        event.preventDefault()
      } else if (key === 'd') {
        setShapeTool('diamond')
        event.preventDefault()
      } else if (key === 'a') {
        setShapeTool('arrow')
        event.preventDefault()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [readOnly, setTool, setShapeTool, undoManager, selectedId, handleDeleteSelected])

  // 空格平移修饰键
  useEffect(() => {
    const isEditable = (target: EventTarget | null) => {
      const el = target as HTMLElement | null
      if (!el) return false
      if (el.isContentEditable) return true
      return /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(el.tagName)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || isEditable(event.target)) return
      event.preventDefault()
      setSpaceHeld(true)
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return
      setSpaceHeld(false)
    }
    const onBlur = () => setSpaceHeld(false)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  useEffect(() => {
    if (!textDraft) return
    const id = window.requestAnimationFrame(() => textInputRef.current?.focus())
    return () => window.cancelAnimationFrame(id)
  }, [textDraft])

  useEffect(() => {
    return () => {
      awareness?.setLocalStateField('board', null)
      awareness?.setLocalStateField('laser', null)
    }
  }, [awareness])

  function pointer(): { x: number; y: number } | null {
    return stageRef.current?.getRelativePointerPosition() ?? null
  }

  function commit(shape: Shape) {
    withLocalOrigin(ydoc, () => {
      map.set(shape.id, shape)
    })
  }

  function clearBoard() {
    if (readOnly || map.size === 0) return
    setSelectedId(null)
    withLocalOrigin(ydoc, () => {
      for (const key of [...map.keys()]) map.delete(key)
    })
    flashToast('已清空画板（点撤销或 Ctrl+Z 可恢复）')
  }

  function eraseAt(allowImage: boolean) {
    const stage = stageRef.current
    const screen = stage?.getPointerPosition()
    if (!stage || !screen) return
    const nodes = stage.getAllIntersections(screen)
    let fallbackImageId: string | null = null

    for (let i = nodes.length - 1; i >= 0; i--) {
      const id = nodes[i]?.id()
      if (!id) continue
      const shape = map.get(id)
      if (!shape) continue
      if (shape.type !== 'image') {
        withLocalOrigin(ydoc, () => {
          map.delete(id)
        })
        return
      }
      if (!fallbackImageId) fallbackImageId = id
    }

    if (allowImage && fallbackImageId) {
      const targetId = fallbackImageId
      withLocalOrigin(ydoc, () => {
        map.delete(targetId)
      })
    }
  }

  function pushLocalLaserPoint(pos: { x: number; y: number }) {
    const selfId = awareness?.clientID ?? -1
    const now = performance.now()
    const existing = laserTrailsRef.current.get(selfId)
    const fresh = (existing?.points ?? []).filter((pt) => now - pt.t < LASER_FADE_MS)
    const last = fresh[fresh.length - 1]
    if (last && Math.hypot(pos.x - last.x, pos.y - last.y) < 1.5) return
    fresh.push({ x: pos.x, y: pos.y, t: now })
    if (fresh.length > LASER_MAX_POINTS) fresh.splice(0, fresh.length - LASER_MAX_POINTS)
    laserTrailsRef.current.set(selfId, { color: LASER_COLOR, points: fresh })
    scheduleLaserRender()
    publishLaser(fresh)
  }

  function handlePointerDown(event: Konva.KonvaEventObject<PointerEvent>) {
    const evt = event.evt

    if (evt.pointerType === 'touch') {
      touchPointsRef.current.set(evt.pointerId, { x: evt.clientX, y: evt.clientY })
      if (touchPointsRef.current.size === 2) {
        startRef.current = null
        pointsRef.current = []
        laserActiveRef.current = false
        setDraft(null)
        const pts = [...touchPointsRef.current.values()]
        pinchMidRef.current = {
          x: (pts[0]!.x + pts[1]!.x) / 2,
          y: (pts[0]!.y + pts[1]!.y) / 2,
          panX: pan.x,
          panY: pan.y,
        }
        setPanning(true)
        return
      }
    }

    const button = evt.button
    if (button === 1 || (button === 0 && (spaceHeld || readOnly))) {
      evt.preventDefault()
      panDragRef.current = {
        x: evt.clientX,
        y: evt.clientY,
        panX: pan.x,
        panY: pan.y,
      }
      setPanning(true)
      return
    }
    if (readOnly || button !== 0) return

    // 选择工具下点击画布空白区域取消选中
    if (tool === 'select') {
      if (event.target === event.target.getStage()) {
        setSelectedId(null)
      }
      return
    }

    const pos = pointer()
    if (!pos) return

    if (tool === 'laser') {
      laserActiveRef.current = true
      laserStrokeIdRef.current += 1
      const selfId = awareness?.clientID ?? -1
      laserTrailsRef.current.set(selfId, {
        color: LASER_COLOR,
        points: [{ x: pos.x, y: pos.y, t: performance.now() }],
      })
      scheduleLaserRender()
      publishLaser([{ x: pos.x, y: pos.y, t: performance.now() }])
      return
    }

    if (tool === 'eraser') {
      eraseAt(true)
      return
    }

    if (tool === 'text') {
      evt.preventDefault()
      setTextDraft({ x: pos.x, y: pos.y, value: '' })
      return
    }

    startRef.current = pos
    if (tool === 'pen') {
      pointsRef.current = [pos.x, pos.y]
      setDraft({ id: shapeId(), type: 'pen', points: [pos.x, pos.y], color, width: strokeWidth, userId })
    } else if (isBoxShape(tool)) {
      setDraft({ id: shapeId(), type: tool, x: pos.x, y: pos.y, w: 0, h: 0, color, width: strokeWidth, userId })
    } else if (isLineLikeShape(tool)) {
      setDraft({
        id: shapeId(),
        type: tool,
        points: [pos.x, pos.y, pos.x, pos.y],
        color,
        width: strokeWidth,
        userId,
      })
    }
  }

  function handlePointerMove(event: Konva.KonvaEventObject<PointerEvent>) {
    const evt = event.evt

    if (evt.pointerType === 'touch' && touchPointsRef.current.has(evt.pointerId)) {
      touchPointsRef.current.set(evt.pointerId, { x: evt.clientX, y: evt.clientY })
      const pinch = pinchMidRef.current
      if (touchPointsRef.current.size === 2 && pinch) {
        const pts = [...touchPointsRef.current.values()]
        const mx = (pts[0]!.x + pts[1]!.x) / 2
        const my = (pts[0]!.y + pts[1]!.y) / 2
        onPanChange({ x: Math.round(pinch.panX + mx - pinch.x), y: Math.round(pinch.panY + my - pinch.y) }, true)
        return
      }
    }

    const drag = panDragRef.current
    if (drag) {
      onPanChange({ x: Math.round(drag.panX + evt.clientX - drag.x), y: Math.round(drag.panY + evt.clientY - drag.y) }, true)
      return
    }

    const pos = pointer()
    if (!pos) return
    publishPointer(pos)

    if (readOnly || tool === 'select') return

    if (tool === 'laser') {
      if (laserActiveRef.current) pushLocalLaserPoint(pos)
      return
    }

    if (tool === 'eraser') {
      if (evt.buttons === 1 || evt.pointerType === 'touch') eraseAt(false)
      return
    }

    const start = startRef.current
    if (!start || !draft) return

    if (draft.type === 'pen') {
      const points = pointsRef.current
      const lastX = points[points.length - 2] ?? start.x
      const lastY = points[points.length - 1] ?? start.y
      if (Math.hypot(pos.x - lastX, pos.y - lastY) < 1.5) return
      pointsRef.current = [...points, pos.x, pos.y]
      setDraft({ ...draft, points: pointsRef.current })
      return
    }

    if (isBoxShape(draft.type)) {
      let w = pos.x - start.x
      let h = pos.y - start.y
      if (evt.shiftKey) {
        const side = Math.max(Math.abs(w), Math.abs(h))
        w = (w < 0 ? -1 : 1) * side
        h = (h < 0 ? -1 : 1) * side
      }
      setDraft({ ...draft, w, h })
      return
    }

    if (isLineLikeShape(draft.type)) {
      const snapped = snapLinePoint(start, pos, evt.shiftKey)
      setDraft({ ...draft, points: [start.x, start.y, snapped.x, snapped.y] })
    }
  }

  function handlePointerUp(event?: Konva.KonvaEventObject<PointerEvent>) {
    if (event?.evt.pointerType === 'touch') {
      touchPointsRef.current.delete(event.evt.pointerId)
      if (touchPointsRef.current.size < 2 && pinchMidRef.current) {
        pinchMidRef.current = null
        setPanning(false)
        return
      }
    }

    if (panDragRef.current) {
      panDragRef.current = null
      setPanning(false)
      return
    }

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
      const points = shape.points ?? []
      if (points.length < 4) return
      commit({ ...shape, points })
      return
    }
    if (isBoxShape(shape.type)) {
      if (Math.abs(shape.w ?? 0) < 3 || Math.abs(shape.h ?? 0) < 3) return
      const x = Math.min(shape.x ?? 0, (shape.x ?? 0) + (shape.w ?? 0))
      const y = Math.min(shape.y ?? 0, (shape.y ?? 0) + (shape.h ?? 0))
      commit({ ...shape, x, y, w: Math.abs(shape.w ?? 0), h: Math.abs(shape.h ?? 0) })
      return
    }
    if (isLineLikeShape(shape.type)) {
      const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = shape.points ?? []
      if (Math.hypot(x2 - x1, y2 - y1) < 6) return
      commit(shape)
    }
  }

  function handlePointerLeave() {
    if (awareness) awareness.setLocalStateField('board', null)
    touchPointsRef.current.clear()
    pinchMidRef.current = null
    if (panDragRef.current) {
      panDragRef.current = null
      setPanning(false)
    }
    handlePointerUp()
  }

  function commitText() {
    const draftText = textDraft
    setTextDraft(null)
    const value = draftText?.value.trim()
    if (!draftText || !value) return
    commit({
      id: shapeId(),
      type: 'text',
      x: draftText.x,
      y: draftText.y,
      text: value,
      color,
      width: strokeWidth,
      userId,
    })
  }

  const preview = draft && draft.type !== 'text' ? draft : null
  const selectable = !readOnly && tool === 'select'

  return (
    <div
      ref={wrapRef}
      className="grid-bg relative h-full w-full overflow-hidden bg-ink"
      onDragOver={(event) => {
        if (readOnly) return
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        if (!dragOver) setDragOver(true)
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
        setDragOver(false)
      }}
      onDrop={(event) => {
        setDragOver(false)
        if (readOnly) return
        const file = [...event.dataTransfer.files].find((f) => f.type.startsWith('image/'))
        if (!file) return
        event.preventDefault()
        void insertImageBlob(file)
      }}
      style={{
        cursor: panning ? 'grabbing' : spaceHeld || readOnly ? 'grab' : cursorForTool(tool),
        touchAction: 'none',
        backgroundPosition: `${pan.x}px ${pan.y}px`,
      }}
    >
      <Stage
        ref={stageRef}
        width={size.w}
        height={size.h}
        x={pan.x}
        y={pan.y}
        onMouseDown={(event) => {
          if (event.evt.button === 1) event.evt.preventDefault()
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerLeave}
      >
        <ShapesLayer
          shapes={shapes}
          listening={!readOnly && (tool === 'eraser' || tool === 'select')}
          selectable={selectable}
          selectedId={selectedId}
          onSelect={setSelectedId}
          onTransformChange={handleTransformChange}
        />
        <Layer listening={selectable}>
          {preview && <ShapeNode shape={preview} />}
          {selectable && (
            <Transformer
              ref={trRef}
              rotateEnabled={false}
              keepRatio={false}
              borderStroke="#6ea8fe"
              borderStrokeWidth={1.5}
              anchorStroke="#6ea8fe"
              anchorFill="#0b0d10"
              anchorSize={8}
              anchorCornerRadius={2}
              boundBoxFunc={(oldBox, newBox) => {
                if (newBox.width < 32 || newBox.height < 32) return oldBox
                return newBox
              }}
            />
          )}
          {peerCursors.map((cursor) => (
            <Group key={cursor.id} x={cursor.x} y={cursor.y} listening={false}>
              <Circle radius={4} fill={cursor.color} opacity={0.95} />
              <Text text={cursor.name} x={8} y={6} fontSize={11} fill={cursor.color} opacity={0.85} />
            </Group>
          ))}
        </Layer>
      </Stage>

      {/* 激光笔专用顶层画布：零持久化、60fps 尾迹渐隐、无笔迹时停止 rAF */}
      <canvas
        ref={laserCanvasRef}
        className="pointer-events-none absolute inset-0 h-full w-full"
      />

      {!readOnly && (
        <CanvasToolbar
          hasShapes={shapes.length > 0}
          imageCount={imageCount}
          undoCount={undoState.undo}
          redoCount={undoState.redo}
          onUndo={() => undoManager.undo()}
          onRedo={() => undoManager.redo()}
          onUploadImage={(file) => void insertImageBlob(file)}
          onClearBoard={clearBoard}
        />
      )}

      {/* 选中图片或图形后的类 Office 浮动属性条：切换图片裁剪形状 / 一键删除 */}
      {selectable && selectedShape && (
        <div
          className="absolute z-20 flex items-center gap-1 rounded-xl border border-line bg-panel/95 px-2 py-1 shadow-xl backdrop-blur"
          style={{
            left: Math.max(12, Math.min(Math.max(12, size.w - 280), (selectedShape.x ?? 0) + pan.x)),
            top: Math.max(60, (selectedShape.y ?? 0) + pan.y - 42),
          }}
        >
          {selectedShape.type === 'image' && (
            <>
              <span className="px-1 text-[10px] text-fg-faint">形状</span>
              {IMAGE_CLIP_SHAPES.map((item) => {
                const active = (selectedShape.clipShape ?? 'rect') === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleChangeImageClip(item.id)}
                    className={`rounded-md px-2 py-0.5 text-[11px] transition-colors ${
                      active ? 'bg-accent/20 text-accent' : 'text-fg-dim hover:bg-panel-2 hover:text-fg'
                    }`}
                  >
                    {item.label}
                  </button>
                )
              })}
              <span className="mx-0.5 h-3.5 w-px bg-line" />
            </>
          )}

          <button
            type="button"
            onClick={handleDeleteSelected}
            className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-red-300 hover:bg-red-500/15"
            title="删除选中图元 (Delete)"
          >
            <Trash2 className="h-3 w-3" />
            删除
          </button>
        </div>
      )}

      {(pan.x !== 0 || pan.y !== 0) && (
        <button
          type="button"
          onClick={() => onPanChange({ x: 0, y: 0 }, true)}
          className="absolute bottom-3 right-3 z-10 rounded-lg border border-line bg-panel/90 px-2 py-1 text-[11px] text-fg-dim backdrop-blur transition-colors hover:text-fg"
          title="重置画板平移"
        >
          回到原点
        </button>
      )}

      {toast && (
        <div className="pointer-events-none absolute bottom-12 left-1/2 z-20 -translate-x-1/2 rounded-lg border border-line bg-panel/95 px-3 py-1.5 text-xs text-fg-dim shadow-xl backdrop-blur">
          {toast}
        </div>
      )}

      {textDraft && !readOnly && (
        <input
          ref={textInputRef}
          value={textDraft.value}
          onChange={(event) => setTextDraft({ ...textDraft, value: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
              commitText()
            }
            if (event.key === 'Escape') setTextDraft(null)
          }}
          onBlur={commitText}
          placeholder="输入文字，回车确认"
          className="absolute z-20 min-w-40 rounded-md border border-accent/60 bg-ink/95 px-2 py-1 text-[15px] text-fg outline-none placeholder:text-fg-faint"
          style={{ left: textDraft.x + pan.x, top: textDraft.y + pan.y, color }}
        />
      )}

      {dragOver && !readOnly && (
        <div className="pointer-events-none absolute inset-3 z-20 grid place-items-center rounded-2xl border-2 border-dashed border-accent/70 bg-accent/10 backdrop-blur-[1px]">
          <span className="rounded-lg bg-panel/90 px-3 py-1.5 text-xs text-fg">松手将图片贴入画板（可自由拖动缩放）</span>
        </div>
      )}

      {shapes.length === 0 && !draft && (
        <p className="pointer-events-none absolute inset-x-0 bottom-6 text-center text-xs text-fg-faint">
          {readOnly ? '等待对方绘制，可拖动画板查看' : '画一笔，或粘贴 / 拖入图片自由排版批注'}
        </p>
      )}
    </div>
  )
}
