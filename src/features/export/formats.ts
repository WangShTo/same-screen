import type * as Y from 'yjs'
import type { Lang } from '@/features/editor/languages'
import { langLabel } from '@/features/editor/languages'
import { modeFrom } from '@/features/room/mode'

export type ExportContext = {
  doc: Y.Doc
  roomId: string
  lang: Lang
}

export type ExportFormat = {
  id: string
  label: string
  /** 导出后文件里装的是什么，一句白话 */
  hint: string
  ext: string
  mime: string
  build: (ctx: ExportContext) => string
}

function stamp(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`
}

export function fileName(ctx: ExportContext, ext: string): string {
  return `same-screen-${ctx.roomId}-${stamp()}.${ext}`
}

const SOURCE_EXT: Record<Lang, string> = {
  java: 'java',
  python: 'py',
  javascript: 'js',
  markdown: 'md',
  plain: 'txt',
}

const FENCE: Record<Lang, string> = {
  java: 'java',
  python: 'python',
  javascript: 'javascript',
  markdown: 'markdown',
  plain: '',
}

export const EXPORT_FORMATS: ExportFormat[] = [
  {
    id: 'markdown',
    label: 'Markdown',
    hint: '笔记 + 正文，完整可读',
    ext: 'md',
    mime: 'text/markdown',
    build: ({ doc, lang }) => {
      const notes = doc.getText('notes').toString().trim()
      const code = doc.getText('code').toString()
      const parts = ['# 同屏 · 房间记录', '']
      if (notes) parts.push('## 笔记', '', notes, '')
      if (lang === 'markdown') {
        parts.push(code.replace(/\n$/, ''), '')
      } else {
        parts.push(`## 正文 · ${langLabel(lang)}`, '', '```' + FENCE[lang], code.replace(/\n$/, ''), '```', '')
      }
      return parts.join('\n')
    },
  },
  {
    id: 'source',
    label: '主区源文件',
    hint: '只有主编辑区内容，按当前格式存',
    ext: 'txt',
    mime: 'text/plain',
    build: ({ doc }) => {
      return doc.getText('code').toString()
    },
  },
  {
    id: 'text',
    label: '纯文本',
    hint: '笔记和主区用分隔线隔开',
    ext: 'txt',
    mime: 'text/plain',
    build: ({ doc }) => {
      const notes = doc.getText('notes').toString().trim()
      const code = doc.getText('code').toString().replace(/\n$/, '')
      return notes ? `${notes}\n\n──────────\n\n${code}\n` : `${code}\n`
    },
  },
  {
    id: 'json',
    label: 'JSON',
    hint: '整份房间文档，支持再导入续传',
    ext: 'json',
    mime: 'application/json',
    build: ({ doc, roomId, lang }) => {
      const meta = Object.fromEntries(doc.getMap<unknown>('meta').entries())
      const shapes = [...doc.getMap<unknown>('shapes').entries()]
      const codeShapes = [...doc.getMap<unknown>('codeShapes').entries()]
      return JSON.stringify(
        {
          app: 'same-screen',
          version: 3,
          room: roomId,
          exportedAt: new Date().toISOString(),
          mode: modeFrom(meta.mode),
          lang,
          notes: doc.getText('notes').toString(),
          code: doc.getText('code').toString(),
          meta,
          shapes: shapes.map(([id, shape]) => ({ id, ...(shape as Record<string, unknown>) })),
          codeShapes: codeShapes.map(([id, shape]) => ({ id, ...(shape as Record<string, unknown>) })),
        },
        null,
        2,
      )
    },
  },
]

/** 源代码格式的文件后缀跟着语言走 */
export function formatExt(format: ExportFormat, lang: Lang): string {
  return format.id === 'source' ? SOURCE_EXT[lang] : format.ext
}
