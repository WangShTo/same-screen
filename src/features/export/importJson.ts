import type * as Y from 'yjs'
import { isShape, MAX_CANVAS_IMAGES, type Shape } from '@/features/canvas/types'
import { isLang } from '@/features/editor/languages'
import { isRoomMode } from '@/features/room/mode'
import { withLocalOrigin } from '@/lib/ydoc'

const MAX_CODE_CHARS = 500_000
const MAX_NOTES_CHARS = 200_000
const MAX_SHAPES = 2000

export type ImportResult = { ok: true; shapesCount: number } | { ok: false; error: string }

/**
 * 导入由本应用导出的 JSON 房间记录，在单次本地事务内恢复正文、笔记、语言、模式与画板图元。
 * 支持直接 Ctrl+Z 撤销恢复操作，并自动同步到同房所有在线成员。
 */
export function importRoomJson(doc: Y.Doc, rawText: string): ImportResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch {
    return { ok: false, error: 'JSON 格式无效' }
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: '文件内容不是有效的房间记录' }
  }

  const data = parsed as Record<string, unknown>
  if (data.app !== 'same-screen') {
    return { ok: false, error: '仅支持同屏导出的 JSON 文件' }
  }

  const codeStr = typeof data.code === 'string' ? data.code.slice(0, MAX_CODE_CHARS) : ''
  const notesStr = typeof data.notes === 'string' ? data.notes.slice(0, MAX_NOTES_CHARS) : ''

  const metaObj =
    data.meta && typeof data.meta === 'object' ? (data.meta as Record<string, unknown>) : null
  const nextLang = isLang(data.lang)
    ? data.lang
    : isLang(metaObj?.lang)
      ? metaObj.lang
      : null
  const nextMode = isRoomMode(data.mode)
    ? data.mode
    : isRoomMode(metaObj?.mode)
      ? metaObj.mode
      : null

  const rawShapes = Array.isArray(data.shapes) ? data.shapes : []
  const validShapes: Shape[] = []
  let imageCount = 0
  for (const item of rawShapes) {
    if (validShapes.length >= MAX_SHAPES) break
    if (!isShape(item)) continue
    if (item.type === 'image') {
      if (imageCount >= MAX_CANVAS_IMAGES) continue
      imageCount += 1
    }
    validShapes.push(item)
  }

  const rawCodeShapes = Array.isArray(data.codeShapes) ? data.codeShapes : []
  const validCodeShapes: Shape[] = []
  for (const item of rawCodeShapes) {
    if (validCodeShapes.length >= MAX_SHAPES) break
    if (!isShape(item) || item.type === 'image') continue
    validCodeShapes.push(item)
  }

  withLocalOrigin(doc, () => {
    const yCode = doc.getText('code')
    if (yCode.length > 0) yCode.delete(0, yCode.length)
    if (codeStr.length > 0) yCode.insert(0, codeStr)

    const yNotes = doc.getText('notes')
    if (yNotes.length > 0) yNotes.delete(0, yNotes.length)
    if (notesStr.length > 0) yNotes.insert(0, notesStr)

    const yShapes = doc.getMap<Shape>('shapes')
    for (const key of [...yShapes.keys()]) {
      yShapes.delete(key)
    }
    for (const shape of validShapes) {
      yShapes.set(shape.id, shape)
    }

    const yCodeShapes = doc.getMap<Shape>('codeShapes')
    for (const key of [...yCodeShapes.keys()]) {
      yCodeShapes.delete(key)
    }
    for (const shape of validCodeShapes) {
      yCodeShapes.set(shape.id, shape)
    }

    const yMeta = doc.getMap<unknown>('meta')
    if (nextLang) yMeta.set('lang', nextLang)
    if (nextMode) yMeta.set('mode', nextMode)
    yMeta.set('seeded', true)
  })

  return { ok: true, shapesCount: validShapes.length + validCodeShapes.length }
}
