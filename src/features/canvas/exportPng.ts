import type * as Y from 'yjs'
import { isShape, orderShapesForRender, type Shape } from './types'

const BG_COLOR = '#0b0d10'
const GRID_COLOR = 'rgba(255, 255, 255, 0.035)'
const GRID_STEP = 32
const PADDING = 40
const MIN_WIDTH = 640
const MIN_HEIGHT = 400
const MAX_EDGE = 3200
const PIXEL_RATIO = 2

type Box = { minX: number; minY: number; maxX: number; maxY: number }

function expandBox(box: Box, x: number, y: number) {
  if (x < box.minX) box.minX = x
  if (y < box.minY) box.minY = y
  if (x > box.maxX) box.maxX = x
  if (y > box.maxY) box.maxY = y
}

function measureTextLines(ctx: CanvasRenderingContext2D, shape: Shape): { w: number; h: number } {
  const fontSize = Math.max(14, shape.width * 4)
  ctx.font = `${fontSize}px ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif`
  const lines = (shape.text ?? '').split('\n')
  let maxW = 0
  for (const line of lines) {
    const w = ctx.measureText(line).width
    if (w > maxW) maxW = w
  }
  return { w: maxW, h: lines.length * fontSize * 1.25 }
}

function computeBoundingBox(ctx: CanvasRenderingContext2D, shapes: Shape[]): Box {
  const box: Box = {
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
  }

  for (const shape of shapes) {
    const pad = Math.max(4, shape.width)
    switch (shape.type) {
      case 'pen':
      case 'arrow': {
        const pts = shape.points ?? []
        const extra = shape.type === 'arrow' ? 12 + shape.width : pad
        for (let i = 0; i + 1 < pts.length; i += 2) {
          const x = pts[i]!
          const y = pts[i + 1]!
          expandBox(box, x - extra, y - extra)
          expandBox(box, x + extra, y + extra)
        }
        break
      }
      case 'rect':
      case 'image': {
        const x = shape.x ?? 0
        const y = shape.y ?? 0
        const w = shape.w ?? 0
        const h = shape.h ?? 0
        expandBox(box, Math.min(x, x + w) - pad, Math.min(y, y + h) - pad)
        expandBox(box, Math.max(x, x + w) + pad, Math.max(y, y + h) + pad)
        break
      }
      case 'text': {
        const x = shape.x ?? 0
        const y = shape.y ?? 0
        const measured = measureTextLines(ctx, shape)
        expandBox(box, x, y)
        expandBox(box, x + measured.w + 8, y + measured.h + 4)
        break
      }
    }
  }

  if (!Number.isFinite(box.minX)) {
    return { minX: 0, minY: 0, maxX: MIN_WIDTH, maxY: MIN_HEIGHT }
  }
  return box
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

function drawSmoothPen(ctx: CanvasRenderingContext2D, pts: number[], color: string, width: number) {
  if (pts.length < 4) return
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(pts[0]!, pts[1]!)
  for (let i = 2; i < pts.length - 2; i += 2) {
    const xc = (pts[i]! + pts[i + 2]!) / 2
    const yc = (pts[i + 1]! + pts[i + 3]!) / 2
    ctx.quadraticCurveTo(pts[i]!, pts[i + 1]!, xc, yc)
  }
  ctx.lineTo(pts[pts.length - 2]!, pts[pts.length - 1]!)
  ctx.stroke()
  ctx.restore()
}

function drawArrow(ctx: CanvasRenderingContext2D, pts: number[], color: string, width: number) {
  if (pts.length < 4) return
  const x1 = pts[0]!
  const y1 = pts[1]!
  const x2 = pts[pts.length - 2]!
  const y2 = pts[pts.length - 1]!
  const angle = Math.atan2(y2 - y1, x2 - x1)
  const headLen = 9 + width
  const headWidth = (9 + width) * 0.55

  ctx.save()
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  const endX = x2 - Math.cos(angle) * (headLen * 0.6)
  const endY = y2 - Math.sin(angle) * (headLen * 0.6)
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(endX, endY)
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(x2, y2)
  ctx.lineTo(
    x2 - Math.cos(angle) * headLen + Math.sin(angle) * headWidth,
    y2 - Math.sin(angle) * headLen - Math.cos(angle) * headWidth,
  )
  ctx.lineTo(
    x2 - Math.cos(angle) * headLen - Math.sin(angle) * headWidth,
    y2 - Math.sin(angle) * headLen + Math.cos(angle) * headWidth,
  )
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

/**
 * 离屏导出完整画板 PNG：
 * - 不依赖 Whiteboard 是否挂载（在代码/文档 Tab 也能直接导）；
 * - 带深色背景与细网格（发微信/白底看图器不会隐身）；
 * - 按所有图元的实际包围盒自动裁剪 + 留白，平移到视野外的内容也会完整保留。
 */
export async function exportBoardToPng(doc: Y.Doc): Promise<string | null> {
  const rawShapes = [...doc.getMap<Shape>('shapes').values()].filter(isShape)
  if (rawShapes.length === 0) return null
  const ordered = orderShapesForRender(rawShapes)

  const measureCanvas = document.createElement('canvas')
  const measureCtx = measureCanvas.getContext('2d')
  if (!measureCtx) return null

  const box = computeBoundingBox(measureCtx, ordered)
  const contentW = Math.max(MIN_WIDTH, box.maxX - box.minX + PADDING * 2)
  const contentH = Math.max(MIN_HEIGHT, box.maxY - box.minY + PADDING * 2)

  // 若用户画得极分散，等比缩小至安全尺寸上限，防止浏览器 canvas 分配失败
  const clampScale = Math.min(1, MAX_EDGE / Math.max(contentW, contentH))
  const outW = Math.max(1, Math.round(contentW * clampScale))
  const outH = Math.max(1, Math.round(contentH * clampScale))

  const canvas = document.createElement('canvas')
  canvas.width = outW * PIXEL_RATIO
  canvas.height = outH * PIXEL_RATIO
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  // 深色底 + 32px 网格
  ctx.fillStyle = BG_COLOR
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  ctx.save()
  ctx.scale(PIXEL_RATIO * clampScale, PIXEL_RATIO * clampScale)

  const offsetX = Math.max(PADDING, (contentW - (box.maxX - box.minX)) / 2) - box.minX
  const offsetY = Math.max(PADDING, (contentH - (box.maxY - box.minY)) / 2) - box.minY

  ctx.strokeStyle = GRID_COLOR
  ctx.lineWidth = 1
  ctx.beginPath()
  const startGridX = ((offsetX % GRID_STEP) + GRID_STEP) % GRID_STEP
  const startGridY = ((offsetY % GRID_STEP) + GRID_STEP) % GRID_STEP
  for (let gx = startGridX; gx < contentW; gx += GRID_STEP) {
    ctx.moveTo(gx, 0)
    ctx.lineTo(gx, contentH)
  }
  for (let gy = startGridY; gy < contentH; gy += GRID_STEP) {
    ctx.moveTo(0, gy)
    ctx.lineTo(contentW, gy)
  }
  ctx.stroke()

  ctx.translate(offsetX, offsetY)

  // 预加载底图
  const imageCache = new Map<string, HTMLImageElement | null>()
  await Promise.all(
    ordered
      .filter((s) => s.type === 'image' && s.src)
      .map(async (s) => {
        if (!imageCache.has(s.id)) {
          imageCache.set(s.id, await loadImage(s.src!))
        }
      }),
  )

  for (const shape of ordered) {
    switch (shape.type) {
      case 'image': {
        const img = imageCache.get(shape.id)
        if (img) {
          ctx.drawImage(img, shape.x ?? 0, shape.y ?? 0, shape.w ?? img.width, shape.h ?? img.height)
        }
        break
      }
      case 'pen':
        drawSmoothPen(ctx, shape.points ?? [], shape.color, shape.width)
        break
      case 'rect': {
        ctx.save()
        ctx.strokeStyle = shape.color
        ctx.lineWidth = shape.width
        ctx.lineJoin = 'round'
        ctx.strokeRect(shape.x ?? 0, shape.y ?? 0, shape.w ?? 0, shape.h ?? 0)
        ctx.restore()
        break
      }
      case 'arrow':
        drawArrow(ctx, shape.points ?? [], shape.color, shape.width)
        break
      case 'text': {
        const fontSize = Math.max(14, shape.width * 4)
        ctx.save()
        ctx.fillStyle = shape.color
        ctx.font = `${fontSize}px ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif`
        ctx.textBaseline = 'top'
        const lines = (shape.text ?? '').split('\n')
        lines.forEach((line, idx) => {
          ctx.fillText(line, shape.x ?? 0, (shape.y ?? 0) + idx * fontSize * 1.25)
        })
        ctx.restore()
        break
      }
    }
  }

  ctx.restore()
  return canvas.toDataURL('image/png')
}
