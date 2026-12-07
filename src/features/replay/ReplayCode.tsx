import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, lineNumbers } from '@codemirror/view'
import { useEffect, useRef, useState } from 'react'
import { Layer, Stage } from 'react-konva'
import { ShapeNode } from '@/features/canvas/ShapeNode'
import type { Shape } from '@/features/canvas/types'
import { cachedLanguageExtension, loadLanguageExtension } from '@/features/editor/extensions'
import type { Lang } from '@/features/editor/languages'
import { sameScreenSyntax, sameScreenTheme } from '@/features/editor/theme'

type Props = { text: string; lang: Lang; shapes?: Shape[] }

/**
 * 回放里的只读代码（复用房间主题、语法高亮与代码批注透明画笔层）。
 */
export function ReplayCode({ text, lang, shapes = [] }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const languageCompartment = useRef(new Compartment())
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [scroll, setScroll] = useState({ left: 0, top: 0 })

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
    if (!host.current) return
    const state = EditorState.create({
      doc: text,
      extensions: [
        sameScreenTheme,
        sameScreenSyntax,
        lineNumbers(),
        languageCompartment.current.of(cachedLanguageExtension(lang)),
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        EditorView.lineWrapping,
      ],
    })
    const instance = new EditorView({ state, parent: host.current })
    view.current = instance

    const scroller = instance.scrollDOM
    const onScroll = () => setScroll({ left: scroller.scrollLeft, top: scroller.scrollTop })
    scroller.addEventListener('scroll', onScroll, { passive: true })

    return () => {
      scroller.removeEventListener('scroll', onScroll)
      instance.destroy()
      view.current = null
    }
    // 语言和文本变更都通过下面的 effect 增量 dispatch，不重建编辑器
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    let alive = true
    void loadLanguageExtension(lang).then((ext) => {
      if (!alive) return
      const instance = view.current
      if (!instance) return
      instance.dispatch({ effects: languageCompartment.current.reconfigure(ext) })
    })
    return () => {
      alive = false
    }
  }, [lang])

  useEffect(() => {
    const instance = view.current
    if (!instance) return
    const current = instance.state.doc.toString()
    if (current === text) return
    instance.dispatch({ changes: { from: 0, to: current.length, insert: text } })
  }, [text])

  return (
    <div ref={wrapRef} className="relative h-full w-full overflow-hidden">
      <div ref={host} className="h-full w-full overflow-hidden" />
      {shapes.length > 0 && size.w > 0 && size.h > 0 && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <Stage width={size.w} height={size.h} x={-scroll.left} y={-scroll.top} listening={false}>
            <Layer listening={false}>
              {shapes.map((shape) => (
                <ShapeNode key={shape.id} shape={shape} />
              ))}
            </Layer>
          </Stage>
        </div>
      )}
    </div>
  )
}
