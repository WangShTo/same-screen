export type Lang = 'java' | 'python' | 'javascript' | 'markdown' | 'plain'

export const LANGS: ReadonlyArray<{ id: Lang; label: string }> = [
  { id: 'java', label: 'Java' },
  { id: 'python', label: 'Python' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'markdown', label: 'Markdown' },
  { id: 'plain', label: '纯文本' },
]

export function isLang(value: unknown): value is Lang {
  return (
    value === 'java' ||
    value === 'python' ||
    value === 'javascript' ||
    value === 'markdown' ||
    value === 'plain'
  )
}

/** 代码类语言才开启括号自动闭合与词法补全；Markdown / 纯文本关闭，避免中文写作被弹窗打断 */
export function isCodeLang(lang: Lang): boolean {
  return lang === 'java' || lang === 'python' || lang === 'javascript'
}

export function langLabel(lang: Lang): string {
  return LANGS.find((item) => item.id === lang)?.label ?? 'Java'
}
