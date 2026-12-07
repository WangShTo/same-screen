import type * as Y from 'yjs'
import type { Lang } from './languages'
import { withLocalOrigin } from '@/lib/ydoc'

export const CODE_FILE_ACCEPT =
  '.java,.py,.js,.jsx,.ts,.tsx,.mjs,.cjs,.md,.markdown,.txt,.c,.cpp,.h,.hpp,.go,.rs,.json,.html,.css,.sql,.sh,.yaml,.yml,.xml'

const MAX_CODE_FILE_BYTES = 512 * 1024

export function inferLangFromFilename(fileName: string): Lang {
  const lower = fileName.toLowerCase()
  const dot = lower.lastIndexOf('.')
  const ext = dot >= 0 ? lower.slice(dot + 1) : ''
  if (ext === 'java') return 'java'
  if (ext === 'py') return 'python'
  if (ext === 'js' || ext === 'jsx' || ext === 'ts' || ext === 'tsx' || ext === 'mjs' || ext === 'cjs') {
    return 'javascript'
  }
  if (ext === 'md' || ext === 'markdown') return 'markdown'
  return 'plain'
}

export type CodeImportResult =
  | { ok: true; lang: Lang; fileName: string }
  | { ok: false; error: string }

/**
 * 将本地代码/文本/Markdown 文件导入当前房间主编辑区，自动识别语言并在单次本地事务内同步。
 * 支持 Ctrl+Z 一键撤回导入。
 */
export async function importCodeFile(doc: Y.Doc, file: File): Promise<CodeImportResult> {
  if (file.size > MAX_CODE_FILE_BYTES) {
    return { ok: false, error: '代码文件不能超过 512 KB' }
  }
  let text: string
  try {
    text = await file.text()
  } catch {
    return { ok: false, error: '读取文件失败' }
  }
  if (text.includes('\u0000')) {
    return { ok: false, error: '不支持导入二进制文件，请选择文本或代码文件' }
  }

  const lang = inferLangFromFilename(file.name)
  withLocalOrigin(doc, () => {
    const yCode = doc.getText('code')
    if (yCode.length > 0) yCode.delete(0, yCode.length)
    if (text.length > 0) yCode.insert(0, text)
    const meta = doc.getMap<unknown>('meta')
    meta.set('lang', lang)
    meta.set('seeded', true)
  })

  return { ok: true, lang, fileName: file.name }
}
