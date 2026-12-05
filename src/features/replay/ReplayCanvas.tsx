import { Layer, Stage } from 'react-konva'
import type Konva from 'konva'
import { useEffect, useRef, useState } from 'react'
import { ShapeNode } from '@/features/canvas/ShapeNode'
import type { Shape } from '@/features/canvas/types'

type Props = { shapes: Shape[] }

/** 回放里的只读画板：复用 ShapeNode 渲染，支持拖动查看平移出去的内容。 */
export function ReplayCanvas({ shapes }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)

  useEffect(() => {
    const node = host.current
    if (!node) return
    const observer = new ResizeObserver(() => {
      setSize({ width: node.clientWidth, height: node.clientHeight })
    })
    observer.observe(node)
    setSize({ width: node.clientWidth, height: node.clientHeight })
    return () => observer.disconnect()
  }, [])

  function handleDown(event: Konva.KonvaEventObject<PointerEvent>) {
    dragRef.current = {
      x: event.evt.clientX,
      y: event.evt.clientY,
      panX: pan.x,
      panY: pan.y,
    }
    setDragging(true)
  }

  function handleMove(event: Konva.KonvaEventObject<PointerEvent>) {
    const drag = dragRef.current
    if (!drag) return
    setPan({
      x: Math.round(drag.panX + event.evt.clientX - drag.x),
      y: Math.round(drag.panY + event.evt.clientY - drag.y),
    })
  }

  function handleUp() {
    dragRef.current = null
    setDragging(false)
  }

  return (
    <div
      ref={host}
      className="grid-bg relative h-full w-full overflow-hidden bg-ink"
      style={{
        cursor: dragging ? 'grabbing' : 'grab',
        touchAction: 'none',
        backgroundPosition: `${pan.x}px ${pan.y}px`,
      }}
    >
      {size.width > 0 && size.height > 0 && (
        <Stage
          width={size.width}
          height={size.height}
          x={pan.x}
          y={pan.y}
          onPointerDown={handleDown}
          onPointerMove={handleMove}
          onPointerUp={handleUp}
          onPointerLeave={handleUp}
        >
          <Layer listening={false}>
            {shapes.map((shape) => (
              <ShapeNode key={shape.id} shape={shape} />
            ))}
          </Layer>
        </Stage>
      )}

      {(pan.x !== 0 || pan.y !== 0) && (
        <button
          type="button"
          onClick={() => setPan({ x: 0, y: 0 })}
          className="absolute bottom-3 right-3 z-10 rounded-lg border border-line bg-panel/90 px-2 py-1 text-[11px] text-fg-dim backdrop-blur hover:text-fg"
        >
          回到原点
        </button>
      )}
    </div>
  )
}
