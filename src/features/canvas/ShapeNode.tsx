import { memo, useEffect, useState } from 'react'
import { Arrow, Ellipse, Group, Image as KonvaImage, Line, Rect, Text } from 'react-konva'
import type Konva from 'konva'
import { isBoxShape, type ImageClipShape, type Shape } from './types'

type Props = {
  shape: Shape
  selectable?: boolean
  selected?: boolean
  onSelect?: (id: string) => void
  onTransformChange?: (id: string, patch: Partial<Shape>) => void
}

const decodedImageCache = new Map<string, HTMLImageElement>()

function useDecodedImage(src: string | undefined): HTMLImageElement | null {
  const [image, setImage] = useState<HTMLImageElement | null>(() =>
    src ? (decodedImageCache.get(src) ?? null) : null,
  )

  useEffect(() => {
    if (!src) {
      setImage(null)
      return
    }
    const cached = decodedImageCache.get(src)
    if (cached) {
      setImage(cached)
      return
    }
    let alive = true
    const el = new window.Image()
    el.onload = () => {
      if (decodedImageCache.size >= 24) {
        const oldest = decodedImageCache.keys().next().value
        if (oldest !== undefined) decodedImageCache.delete(oldest)
      }
      decodedImageCache.set(src, el)
      if (alive) setImage(el)
    }
    el.src = src
    return () => {
      alive = false
    }
  }, [src])

  return image
}

function applyImageClip(ctx: Konva.Context, w: number, h: number, clip: ImageClipShape) {
  if (clip === 'rounded') {
    const r = Math.min(20, Math.min(w, h) * 0.16)
    ctx.beginPath()
    ctx.moveTo(r, 0)
    ctx.lineTo(w - r, 0)
    ctx.quadraticCurveTo(w, 0, w, r)
    ctx.lineTo(w, h - r)
    ctx.quadraticCurveTo(w, h, w - r, h)
    ctx.lineTo(r, h)
    ctx.quadraticCurveTo(0, h, 0, h - r)
    ctx.lineTo(0, r)
    ctx.quadraticCurveTo(0, 0, r, 0)
    ctx.closePath()
  } else if (clip === 'ellipse') {
    ctx.beginPath()
    ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
    ctx.closePath()
  } else if (clip === 'diamond') {
    ctx.beginPath()
    ctx.moveTo(w / 2, 0)
    ctx.lineTo(w, h / 2)
    ctx.lineTo(w / 2, h)
    ctx.lineTo(0, h / 2)
    ctx.closePath()
  } else {
    ctx.beginPath()
    ctx.rect(0, 0, w, h)
    ctx.closePath()
  }
}

function ImageShapeNode({ shape, selectable, onSelect, onTransformChange }: Props) {
  const image = useDecodedImage(shape.src)
  const x = shape.x ?? 0
  const y = shape.y ?? 0
  const w = Math.max(32, shape.w ?? image?.width ?? 200)
  const h = Math.max(32, shape.h ?? image?.height ?? 140)
  const clip = shape.clipShape ?? 'rect'

  return (
    <Group
      id={shape.id}
      x={x}
      y={y}
      width={w}
      height={h}
      draggable={Boolean(selectable)}
      clipFunc={(ctx) => applyImageClip(ctx, w, h, clip)}
      onPointerDown={(event) => {
        if (!selectable) return
        event.cancelBubble = true
        onSelect?.(shape.id)
      }}
      onDragEnd={(event) => {
        if (!selectable) return
        const node = event.target
        onTransformChange?.(shape.id, {
          x: Math.round(node.x()),
          y: Math.round(node.y()),
        })
      }}
      onTransformEnd={(event) => {
        if (!selectable) return
        const node = event.target
        const nextW = Math.max(32, Math.round(w * node.scaleX()))
        const nextH = Math.max(32, Math.round(h * node.scaleY()))
        const nextX = Math.round(node.x())
        const nextY = Math.round(node.y())
        node.scaleX(1)
        node.scaleY(1)
        onTransformChange?.(shape.id, { x: nextX, y: nextY, w: nextW, h: nextH })
      }}
    >
      {image ? (
        <KonvaImage
          id={shape.id}
          image={image}
          x={0}
          y={0}
          width={w}
          height={h}
          perfectDrawEnabled={false}
        />
      ) : (
        <Rect
          id={shape.id}
          x={0}
          y={0}
          width={w}
          height={h}
          fill="#171c24"
          stroke="#232a34"
          strokeWidth={1}
          perfectDrawEnabled={false}
        />
      )}
    </Group>
  )
}

function BoxShapeNode({ shape, selectable, onSelect, onTransformChange }: Props) {
  const rawX = shape.x ?? 0
  const rawY = shape.y ?? 0
  const rawW = shape.w ?? 0
  const rawH = shape.h ?? 0
  const x = Math.min(rawX, rawX + rawW)
  const y = Math.min(rawY, rawY + rawH)
  const w = Math.abs(rawW)
  const h = Math.abs(rawH)
  const hitFill = selectable ? 'rgba(0,0,0,0.001)' : undefined

  const inner = (() => {
    switch (shape.type) {
      case 'rect':
        return (
          <Rect
            id={shape.id}
            x={0}
            y={0}
            width={w}
            height={h}
            fill={hitFill}
            stroke={shape.color}
            strokeWidth={shape.width}
            cornerRadius={2}
            hitStrokeWidth={12}
            perfectDrawEnabled={false}
          />
        )
      case 'roundedRect':
        return (
          <Rect
            id={shape.id}
            x={0}
            y={0}
            width={w}
            height={h}
            fill={hitFill}
            stroke={shape.color}
            strokeWidth={shape.width}
            cornerRadius={Math.min(16, Math.min(w, h) * 0.22)}
            hitStrokeWidth={12}
            perfectDrawEnabled={false}
          />
        )
      case 'ellipse':
        return (
          <Ellipse
            id={shape.id}
            x={w / 2}
            y={h / 2}
            radiusX={w / 2}
            radiusY={h / 2}
            fill={hitFill}
            stroke={shape.color}
            strokeWidth={shape.width}
            hitStrokeWidth={12}
            perfectDrawEnabled={false}
          />
        )
      case 'diamond':
        return (
          <Line
            id={shape.id}
            points={[w / 2, 0, w, h / 2, w / 2, h, 0, h / 2]}
            closed
            fill={hitFill}
            stroke={shape.color}
            strokeWidth={shape.width}
            lineJoin="round"
            hitStrokeWidth={12}
            perfectDrawEnabled={false}
          />
        )
      case 'triangle':
        return (
          <Line
            id={shape.id}
            points={[w / 2, 0, w, h, 0, h]}
            closed
            fill={hitFill}
            stroke={shape.color}
            strokeWidth={shape.width}
            lineJoin="round"
            hitStrokeWidth={12}
            perfectDrawEnabled={false}
          />
        )
      default:
        return null
    }
  })()

  return (
    <Group
      id={shape.id}
      x={x}
      y={y}
      width={w}
      height={h}
      draggable={Boolean(selectable)}
      onPointerDown={(event) => {
        if (!selectable) return
        event.cancelBubble = true
        onSelect?.(shape.id)
      }}
      onDragEnd={(event) => {
        if (!selectable) return
        const node = event.target
        onTransformChange?.(shape.id, {
          x: Math.round(node.x()),
          y: Math.round(node.y()),
        })
      }}
      onTransformEnd={(event) => {
        if (!selectable) return
        const node = event.target
        const nextW = Math.max(12, Math.round(w * node.scaleX()))
        const nextH = Math.max(12, Math.round(h * node.scaleY()))
        const nextX = Math.round(node.x())
        const nextY = Math.round(node.y())
        node.scaleX(1)
        node.scaleY(1)
        onTransformChange?.(shape.id, { x: nextX, y: nextY, w: nextW, h: nextH })
      }}
    >
      {inner}
    </Group>
  )
}

/** 图元渲染：白板、代码批注层与回放页共同复用（readonly 只是不挂 selectable/draggable）。 */
function ShapeNodeBase(props: Props) {
  const { shape, selectable, onSelect, onTransformChange } = props

  if (shape.type === 'image') {
    return <ImageShapeNode {...props} />
  }
  if (isBoxShape(shape.type)) {
    return <BoxShapeNode {...props} />
  }

  switch (shape.type) {
    case 'pen':
      return (
        <Line
          id={shape.id}
          points={shape.points ?? []}
          stroke={shape.color}
          strokeWidth={shape.width}
          lineCap="round"
          lineJoin="round"
          tension={0.35}
          hitStrokeWidth={12}
          perfectDrawEnabled={false}
        />
      )
    case 'line':
      return (
        <Line
          id={shape.id}
          points={shape.points ?? []}
          stroke={shape.color}
          strokeWidth={shape.width}
          lineCap="round"
          hitStrokeWidth={12}
          perfectDrawEnabled={false}
        />
      )
    case 'arrow':
      return (
        <Arrow
          id={shape.id}
          points={shape.points ?? []}
          stroke={shape.color}
          fill={shape.color}
          strokeWidth={shape.width}
          pointerLength={9 + shape.width}
          pointerWidth={9 + shape.width}
          hitStrokeWidth={12}
          perfectDrawEnabled={false}
        />
      )
    case 'doubleArrow':
      return (
        <Arrow
          id={shape.id}
          points={shape.points ?? []}
          pointerAtBeginning
          pointerAtEnding
          stroke={shape.color}
          fill={shape.color}
          strokeWidth={shape.width}
          pointerLength={9 + shape.width}
          pointerWidth={9 + shape.width}
          hitStrokeWidth={12}
          perfectDrawEnabled={false}
        />
      )
    case 'text':
      return (
        <Text
          id={shape.id}
          x={shape.x ?? 0}
          y={shape.y ?? 0}
          text={shape.text ?? ''}
          fill={shape.color}
          fontSize={Math.max(14, shape.width * 4)}
          fontFamily="ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"
          draggable={Boolean(selectable)}
          onPointerDown={(event) => {
            if (!selectable) return
            event.cancelBubble = true
            onSelect?.(shape.id)
          }}
          onDragEnd={(event) => {
            if (!selectable) return
            const node = event.target
            onTransformChange?.(shape.id, {
              x: Math.round(node.x()),
              y: Math.round(node.y()),
            })
          }}
        />
      )
    default:
      return null
  }
}

/** 图元对象引用不变就不重渲染，画布图元多时省掉大量重复绘制 */
export const ShapeNode = memo(ShapeNodeBase)
