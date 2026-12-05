import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, StreamLanguage } from '@codemirror/language'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder,
} from '@codemirror/view'
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next'
import type { Awareness } from 'y-protocols/awareness'
import type * as Y from 'yjs'
import { isCodeLang, type Lang } from './languages'
import { sameScreenSyntax, sameScreenTheme } from './theme'

type MdState = { inFence: boolean }

/** 轻量零依赖 Markdown 词法高亮：不引入额外语法树包，覆盖标题/围栏代码/引用/列表/行内样式/链接 */
const markdownStreamLanguage = StreamLanguage.define<MdState>({
  startState: () => ({ inFence: false }),
  token(stream, state) {
    if (stream.sol()) {
      if (stream.match(/^```/)) {
        state.inFence = !state.inFence
        stream.skipToEnd()
        return 'monospace'
      }
      if (state.inFence) {
        stream.skipToEnd()
        return 'monospace'
      }
      if (stream.match(/^#{1,6}\s/)) {
        stream.skipToEnd()
        return 'heading'
      }
      if (stream.match(/^\s*>/)) {
        stream.skipToEnd()
        return 'quote'
      }
      if (stream.match(/^\s*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/)) {
        return 'list'
      }
    }
    if (state.inFence) {
      stream.skipToEnd()
      return 'monospace'
    }
    if (stream.match(/^`[^`]+`/)) return 'monospace'
    if (stream.match(/^\*\*[^*]+\*\*/)) return 'strong'
    if (stream.match(/^~~[^~]+~~/)) return 'strikethrough'
    if (stream.match(/^\*[^*\s][^*]*\*/)) return 'emphasis'
    if (stream.match(/^\[[^\]]+\]\([^)]+\)/)) return 'link'
    stream.next()
    return null
  },
})

const languageCache = new Map<Lang, Extension>([
  ['markdown', markdownStreamLanguage],
  ['plain', []],
])

/** 已缓存则同步返回；首次使用由 loadLanguageExtension 异步拉取 chunk */
export function cachedLanguageExtension(lang: Lang): Extension {
  return languageCache.get(lang) ?? []
}

/** 按需动态加载语言包，避免三套语言解析器全部挤在首屏 bundle 里 */
export async function loadLanguageExtension(lang: Lang): Promise<Extension> {
  const hit = languageCache.get(lang)
  if (hit !== undefined) return hit
  let ext: Extension
  switch (lang) {
    case 'java': {
      const { java } = await import('@codemirror/lang-java')
      ext = java()
      break
    }
    case 'python': {
      const { python } = await import('@codemirror/lang-python')
      ext = python()
      break
    }
    case 'javascript': {
      const { javascript } = await import('@codemirror/lang-javascript')
      ext = javascript()
      break
    }
    case 'markdown':
      ext = markdownStreamLanguage
      break
    case 'plain':
      ext = []
      break
  }
  languageCache.set(lang, ext)
  return ext
}

/** 仅在可编辑的代码语言主区启用自动补全与括号匹配；笔记/Markdown/纯文本/只读模式全部关闭 */
export function codingBehaviorExtension(language: Lang, compact: boolean, readOnly: boolean): Extension {
  if (compact || readOnly || !isCodeLang(language)) {
    return keymap.of([indentWithTab, ...defaultKeymap])
  }
  return [
    bracketMatching(),
    indentOnInput(),
    autocompletion(),
    closeBrackets(),
    keymap.of([...closeBracketsKeymap, ...completionKeymap, ...foldKeymap, indentWithTab, ...defaultKeymap]),
  ]
}

type BuildOptions = {
  ytext: Y.Text
  awareness: Awareness
  undoManager: Y.UndoManager
  language: Lang
  compact: boolean
  readOnly: boolean
  placeholderText: string
  languageCompartment: Compartment
  behaviorCompartment: Compartment
  readOnlyCompartment: Compartment
}

/**
 * 手写扩展列表，**绝不使用 basicSetup**：它内部含 history()，
 * 会和 Y.UndoManager 抢 Ctrl+Z（表现是撤掉别人刚输入的内容）。
 */
export function buildExtensions(options: BuildOptions): Extension[] {
  const {
    ytext,
    awareness,
    undoManager,
    language,
    compact,
    readOnly,
    placeholderText,
    languageCompartment,
    behaviorCompartment,
    readOnlyCompartment,
  } = options

  const chrome: Extension[] = compact
    ? [EditorView.editorAttributes.of({ class: 'cm-compact' })]
    : [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        foldGutter(),
        drawSelection(),
        dropCursor(),
      ]

  return [
    ...chrome,
    readOnlyCompartment.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
    sameScreenTheme,
    sameScreenSyntax,
    placeholder(placeholderText),
    behaviorCompartment.of(codingBehaviorExtension(language, compact, readOnly)),
    languageCompartment.of(cachedLanguageExtension(language)),
    yCollab(ytext, awareness, { undoManager }),
    ...(readOnly ? [] : [keymap.of(yUndoManagerKeymap)]),
    EditorView.lineWrapping,
    // 关掉浏览器拼写检查：代码里一串红波浪线很脏，截图也不好看
    EditorView.contentAttributes.of({ spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }),
  ]
}
