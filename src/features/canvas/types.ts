import { newId } from '@/lib/id'

export type ShapeType = 'pen' | 'rect' | 'arrow' | 'text' | 'image'

export type Shape = {
  id: string
  type: ShapeType
  /** pen / arrow 用梯形点列，坐标是画板本地像素 */
  points?: number[]
  /** rect / text / image 用左上角 + 宽高 */
  x?: number
  y?: number
  w?: number
  h?: number
  text?: string
  /** image 专用：客户端压缩后的 data:image/webp 或 data:image/jpeg base64 URL */
  src?: string
  color: string
  width: number
  userId: string
}

export type Tool = 'pen' | 'rect' | 'arrow' | 'text' | 'laser' | 'eraser'

export const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: 'pen', label: '画笔', key: 'B' },
  { id: 'rect', label: '矩形', key: 'R' },
  { id: 'arrow', label: '箭头', key: 'A' },
  { id: 'text', label: '文字', key: 'T' },
  { id: 'laser', label: '激光笔', key: 'L' },
  { id: 'eraser', label: '橡皮', key: 'E' },
]

export const PEN_COLORS = ['#e8edf7', '#6ea8fe', '#7ee0a8', '#f2b878', '#f07f8a'] as const

export const STROKE_WIDTHS = [2, 4, 7] as const

/** 单房最多贴图数与单图 data URL 长度上限（保证单条 update 远低于 DO 128 KiB 单值限制） */
export const MAX_CANVAS_IMAGES = 3
export const MAX_IMAGE_DATA_URL_LEN = 72_000

export function shapeId(): string {
  // 走 newId：局域网 http 下 crypto.randomUUID 不存在（见 src/lib/id.ts）
  return newId()
}

/** 后端存的是 Y.Map 里的普通对象，取出来先做一次形状校验，脏数据不至于把画板炸掉 */
export function isShape(value: unknown): value is Shape {
  if (!value || typeof value !== 'object') return false
  const shape = value as Partial<Shape>
  if (typeof shape.id !== 'string' || typeof shape.color !== 'string' || typeof shape.width !== 'number') {
    return false
  }
  if (shape.type === 'pen' || shape.type === 'rect' || shape.type === 'arrow' || shape.type === 'text') {
    return true
  }
  if (shape.type === 'image') {
    return (
      typeof shape.src === 'string' &&
      shape.src.startsWith('data:image/') &&
      shape.src.length <= MAX_IMAGE_DATA_URL_LEN + 4096 &&
      typeof shape.w === 'number' &&
      shape.w > 0 &&
      typeof shape.h === 'number' &&
      shape.h > 0
    )
  }
  return false
}

/** 渲染排序：底图永远在最下层，圈画与文字在最上层 */
export function orderShapesForRender(shapes: Shape[]): Shape[] {
  const images: Shape[] = []
  const vectors: Shape[] = []
  for (const s of shapes) {
    if (s.type === 'image') images.push(s)
    else vectors.push(s)
  }
  return images.length === 0 ? vectors : [...images, ...vectors]
}
