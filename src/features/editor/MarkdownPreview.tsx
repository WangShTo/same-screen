import { Fragment, useMemo, type ReactNode } from 'react'

type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'code'; lang: string; content: string }
  | { type: 'quote'; lines: string[] }
  | { type: 'hr' }
  | { type: 'list'; ordered: boolean; items: { text: string; checked?: boolean }[] }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'paragraph'; text: string }

function isSafeUrl(raw: string): boolean {
  const trimmed = raw.trim().toLowerCase()
  return trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('mailto:')
}

const INLINE_TOKEN = /(`[^`]+`|\*\*[^*]+\*\*|~~[^~]+~~|\*[^*\s][^*]*\*|\[[^\]]+\]\([^)]+\))/g

function renderInline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let key = 0

  for (const match of text.matchAll(INLINE_TOKEN)) {
    const idx = match.index ?? 0
    if (idx > last) out.push(text.slice(last, idx))
    const token = match[0]

    if (token.startsWith('`')) {
      out.push(
        <code
          key={key++}
          className="rounded bg-panel-2 px-1.5 py-0.5 font-mono text-[12px] text-[#7ee2a8]"
        >
          {token.slice(1, -1)}
        </code>,
      )
    } else if (token.startsWith('**')) {
      out.push(
        <strong key={key++} className="font-semibold text-fg">
          {token.slice(2, -2)}
        </strong>,
      )
    } else if (token.startsWith('~~')) {
      out.push(
        <del key={key++} className="text-fg-faint line-through">
          {token.slice(2, -2)}
        </del>,
      )
    } else if (token.startsWith('*')) {
      out.push(
        <em key={key++} className="italic text-fg">
          {token.slice(1, -1)}
        </em>,
      )
    } else if (token.startsWith('[')) {
      const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token)
      if (m && isSafeUrl(m[2]!)) {
        out.push(
          <a
            key={key++}
            href={m[2]!.trim()}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
          >
            {m[1]}
          </a>,
        )
      } else {
        out.push(token)
      }
    }
    last = idx + token.length
  }

  if (last < text.length) out.push(text.slice(last))
  return out
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim())
}

function isTableSeparator(line: string): boolean {
  return /^\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(line.trim())
}

function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  const blocks: Block[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]!
    const trimmed = line.trim()

    if (!trimmed) {
      i += 1
      continue
    }

    // 围栏代码块
    const fence = /^```(\w*)/.exec(trimmed)
    if (fence) {
      const lang = fence[1] ?? ''
      const contentLines: string[] = []
      i += 1
      while (i < lines.length && !lines[i]!.trim().startsWith('```')) {
        contentLines.push(lines[i]!)
        i += 1
      }
      if (i < lines.length) i += 1
      blocks.push({ type: 'code', lang, content: contentLines.join('\n') })
      continue
    }

    // 分隔线
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' })
      i += 1
      continue
    }

    // 标题
    const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed)
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1]!.length, text: heading[2]! })
      i += 1
      continue
    }

    // 引用块
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = []
      while (i < lines.length && lines[i]!.trim().startsWith('>')) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ''))
        i += 1
      }
      blocks.push({ type: 'quote', lines: quoteLines })
      continue
    }

    // 表格
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]!)) {
      const headers = splitTableRow(trimmed)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i]!.trim().includes('|') && lines[i]!.trim().length > 0) {
        rows.push(splitTableRow(lines[i]!))
        i += 1
      }
      blocks.push({ type: 'table', headers, rows })
      continue
    }

    // 有序/无序/任务列表
    const ulMatch = /^\s*[-*+]\s+(.*)$/.exec(line)
    const olMatch = /^\s*\d+\.\s+(.*)$/.exec(line)
    if (ulMatch || olMatch) {
      const ordered = Boolean(olMatch)
      const items: { text: string; checked?: boolean }[] = []
      while (i < lines.length) {
        const cur = lines[i]!
        const m = ordered ? /^\s*\d+\.\s+(.*)$/.exec(cur) : /^\s*[-*+]\s+(.*)$/.exec(cur)
        if (!m) break
        const rawItem = m[1]!
        const task = /^\[([ xX])\]\s+(.*)$/.exec(rawItem)
        if (task) {
          items.push({ text: task[2]!, checked: task[1]!.toLowerCase() === 'x' })
        } else {
          items.push({ text: rawItem })
        }
        i += 1
      }
      blocks.push({ type: 'list', ordered, items })
      continue
    }

    // 普通段落（合并连续非空普通行）
    const paraLines: string[] = [line]
    i += 1
    while (i < lines.length) {
      const next = lines[i]!
      const nextTrim = next.trim()
      if (
        !nextTrim ||
        nextTrim.startsWith('```') ||
        nextTrim.startsWith('>') ||
        /^#{1,6}\s/.test(nextTrim) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(nextTrim) ||
        /^\s*(?:[-*+]|\d+\.)\s+/.test(next)
      ) {
        break
      }
      paraLines.push(next)
      i += 1
    }
    blocks.push({ type: 'paragraph', text: paraLines.join('\n') })
  }

  return blocks
}

const HEADING_CLASS: Record<number, string> = {
  1: 'text-xl font-semibold text-fg pb-1.5 border-b border-line',
  2: 'text-lg font-semibold text-fg pt-1',
  3: 'text-base font-medium text-fg',
  4: 'text-sm font-medium text-fg',
  5: 'text-xs font-medium uppercase tracking-wider text-fg-dim',
  6: 'text-xs font-medium text-fg-faint',
}

/** 零依赖、纯 React 元素渲染的 Markdown 实时预览（不使用 dangerouslySetInnerHTML，无 XSS 风险）。 */
export function MarkdownPreview({ text }: { text: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text])

  if (!text.trim()) {
    return (
      <div className="grid h-full place-items-center text-xs text-fg-faint">
        开始写 Markdown，这里实时预览
      </div>
    )
  }

  return (
    <article className="h-full overflow-auto px-6 py-5 text-sm leading-7 text-fg-dim">
      <div className="mx-auto max-w-3xl space-y-4">
        {blocks.map((block, index) => {
          switch (block.type) {
            case 'heading':
              return (
                <div key={index} className={HEADING_CLASS[block.level] ?? HEADING_CLASS[3]}>
                  {renderInline(block.text)}
                </div>
              )
            case 'hr':
              return <hr key={index} className="border-line" />
            case 'code':
              return (
                <div key={index} className="overflow-hidden rounded-xl border border-line bg-panel">
                  {block.lang && (
                    <div className="border-b border-line px-3 py-1 font-mono text-[10px] uppercase text-fg-faint">
                      {block.lang}
                    </div>
                  )}
                  <pre className="overflow-x-auto p-3.5 font-mono text-[12.5px] leading-6 text-fg">
                    <code>{block.content}</code>
                  </pre>
                </div>
              )
            case 'quote':
              return (
                <blockquote
                  key={index}
                  className="border-l-2 border-accent/60 pl-3.5 text-fg-dim/90 italic"
                >
                  {block.lines.map((l, idx) => (
                    <p key={idx}>{renderInline(l)}</p>
                  ))}
                </blockquote>
              )
            case 'list': {
              const ListTag = block.ordered ? 'ol' : 'ul'
              return (
                <ListTag
                  key={index}
                  className={`space-y-1 pl-5 ${block.ordered ? 'list-decimal' : 'list-disc'}`}
                >
                  {block.items.map((item, idx) => (
                    <li key={idx} className={item.checked !== undefined ? 'list-none -ml-5 flex items-start gap-2' : ''}>
                      {item.checked !== undefined && (
                        <span
                          className={`mt-1.5 inline-grid h-3.5 w-3.5 shrink-0 place-items-center rounded border text-[10px] ${
                            item.checked
                              ? 'border-accent bg-accent/20 text-accent'
                              : 'border-fg-faint/60 text-transparent'
                          }`}
                        >
                          ✓
                        </span>
                      )}
                      <span>{renderInline(item.text)}</span>
                    </li>
                  ))}
                </ListTag>
              )
            }
            case 'table':
              return (
                <div key={index} className="overflow-x-auto rounded-lg border border-line">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="bg-panel text-fg">
                      <tr>
                        {block.headers.map((h, idx) => (
                          <th key={idx} className="border-b border-line px-3 py-2 font-medium">
                            {renderInline(h)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {block.rows.map((row, rIdx) => (
                        <tr key={rIdx} className="border-b border-line/60 last:border-b-0">
                          {block.headers.map((_, cIdx) => (
                            <td key={cIdx} className="px-3 py-2">
                              {renderInline(row[cIdx] ?? '')}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            case 'paragraph':
              return (
                <p key={index} className="text-fg/90">
                  {block.text.split('\n').map((line, idx, arr) => (
                    <Fragment key={idx}>
                      {renderInline(line)}
                      {idx < arr.length - 1 && <br />}
                    </Fragment>
                  ))}
                </p>
              )
          }
        })}
      </div>
    </article>
  )
}
