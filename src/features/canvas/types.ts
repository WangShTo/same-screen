import { newId } from '@/lib/id'

/** 几何图形子类：收纳在画板工具栏的「图形」下拉菜单中 */
export type GeometryShapeType =
  | 'rect'
  | 'roundedRect'
  | 'ellipse'
  | 'diamond'
  | 'triangle'
  | 'line'
  | 'arrow'
  | 'doubleArrow'

/** 图片裁剪形状（类 Office 图片样式） */
export type ImageClipShape = 'rect' | 'rounded' | 'ellipse' | 'diamond'

export type ShapeType = 'pen' | 'text' | 'image' | GeometryShapeType

export type Shape = {
  id: string
  type: ShapeType
  /** pen / line / arrow / doubleArrow 用点列，坐标是画板本地像素 */
  points?: number[]
  /** 几何封闭图形 / text / image 用左上角 + 宽高 */
  x?: number
  y?: number
  w?: number
  h?: number
  text?: string
  /** image 专用：客户端压缩后的 data:image/webp 或 data:image/jpeg base64 URL */
  src?: string
  /** image 专用：外框裁剪形状（默认 rect） */
  clipShape?: ImageClipShape
  color: string
  width: number
  userId: string
}

export type Tool = 'select' | 'pen' | GeometryShapeType | 'text' | 'laser' | 'eraser'

export const GEOMETRY_SHAPES: ReadonlyArray<{ id: GeometryShapeType; label: string; key?: string }> = [
  { id: 'rect', label: '矩形', key: 'R' },
  { id: 'roundedRect', label: '圆角矩形' },
  { id: 'ellipse', label: '椭圆 / 圆', key: 'O' },
  { id: 'diamond', label: '菱形', key: 'D' },
  { id: 'triangle', label: '三角形' },
  { id: 'line', label: '直线' },
  { id: 'arrow', label: '箭头', key: 'A' },
  { id: 'doubleArrow', label: '双向箭头' },
]

export const IMAGE_CLIP_SHAPES: ReadonlyArray<{ id: ImageClipShape; label: string }> = [
  { id: 'rect', label: '直角' },
  { id: 'rounded', label: '圆角' },
  { id: 'ellipse', label: '椭圆' },
  { id: 'diamond', label: '菱形' },
]

export function isGeometryTool(tool: Tool): tool is GeometryShapeType {
  return GEOMETRY_SHAPES.some((item) => item.id === tool)
}

/** 是否属于「起点-终点」两点线段类图元 */
export function isLineLikeShape(type: ShapeType): boolean {
  return type === 'line' || type === 'arrow' || type === 'doubleArrow'
}

/** 是否属于「矩形包围盒」类封闭图形（支持选择、拖动与缩放） */
export function isBoxShape(type: ShapeType): boolean {
  return (
    type === 'rect' ||
    type === 'roundedRect' ||
    type === 'ellipse' ||
    type === 'diamond' ||
    type === 'triangle'
  )
}

/** 下拉色板：12 种深色背景高对比常用色（另支持自定义取色器） */
export const PEN_COLORS = [
  '#e8edf7',
  '#94a3b8',
  '#6ea8fe',
  '#38bdf8',
  '#6fd3d8',
  '#7ee0a8',
  '#a3e635',
  '#fde047',
  '#f2b878',
  '#fb923c',
  '#f07f8a',
  '#c084fc',
] as const

export const STROKE_WIDTHS = [2, 4, 7] as const

/** 单房最多贴图数与单图 data URL 长度上限（保证单条 update 远低于 DO 128 KiB 单值限制） */
export const MAX_CANVAS_IMAGES = 3
export const MAX_IMAGE_DATA_URL_LEN = 72_000

export function shapeId(): string {
  // 走 newId：局域网 http 下 crypto.randomUUID 不存在（见 src/lib/id.ts）
  return newId()
}

const VALID_NON_IMAGE_TYPES = new Set<string>([
  'pen',
  'rect',
  'roundedRect',
  'ellipse',
  'diamond',
  'triangle',
  'line',
  'arrow',
  'doubleArrow',
  'text',
])

const VALID_CLIP_SHAPES = new Set<string>(['rect', 'rounded', 'ellipse', 'diamond'])

/** 后端存的是 Y.Map 里的普通对象，取出来先做一次形状校验，脏数据不至于把画板炸掉 */
export function isShape(value: unknown): value is Shape {
  if (!value || typeof value !== 'object') return false
  const shape = value as Partial<Shape>
  if (typeof shape.id !== 'string' || typeof shape.color !== 'string' || typeof shape.width !== 'number') {
    return false
  }
  if (typeof shape.type === 'string' && VALID_NON_IMAGE_TYPES.has(shape.type)) {
    return true
  }
  if (shape.type === 'image') {
    const validClip = shape.clipShape === undefined || VALID_CLIP_SHAPES.has(shape.clipShape)
    return (
      validClip &&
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
