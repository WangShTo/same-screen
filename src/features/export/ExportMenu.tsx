import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Download, Upload } from 'lucide-react'
import type * as Y from 'yjs'
import type { Lang } from '@/features/editor/languages'
import { exportBoardToPng } from '@/features/canvas/exportPng'
import { EXPORT_FORMATS, fileName, formatExt } from './formats'
import { importRoomJson } from './importJson'
import { dataUrlToBlob, saveBlobFile, saveTextFile, type SaveResult } from './save'

type Props = {
  doc: Y.Doc
  roomId: string
  lang: Lang
  readOnly?: boolean
}

const RESULT_TEXT: Record<SaveResult, string> = {
  saved: '已保存',
  downloaded: '已下载',
  cancelled: '已取消',
  failed: '保存失败',
}

const PNG_EXT = 'png'

export function ExportMenu({ doc, roomId, lang, readOnly = false }: Props) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [hasShapes, setHasShapes] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  function flashNote(message: string) {
    setNote(message)
    window.setTimeout(() => setNote(''), 2000)
  }

  async function handlePick(formatId: string) {
    setOpen(false)
    const stamp = { doc, roomId, lang }

    if (formatId === 'png') {
      const dataUrl = await exportBoardToPng(doc)
      if (!dataUrl) {
        flashNote('画板还是空的')
        return
      }
      const res = await saveBlobFile({
        suggestedName: fileName(stamp, PNG_EXT),
        mime: 'image/png',
        ext: PNG_EXT,
        blob: dataUrlToBlob(dataUrl),
      })
      flashNote(RESULT_TEXT[res])
      return
    }

    const format = EXPORT_FORMATS.find((item) => item.id === formatId)
    if (!format) return
    const ext = formatExt(format, lang)
    const res = await saveTextFile({
      suggestedName: fileName(stamp, ext),
      mime: format.mime,
      ext,
      text: format.build(stamp),
    })
    flashNote(RESULT_TEXT[res])
  }

  async function handleImportFile(file: File | undefined) {
    if (!file) return
    setOpen(false)
    if (file.size > 2 * 1024 * 1024) {
      flashNote('文件超过 2 MB')
      return
    }
    try {
      const text = await file.text()
      const result = importRoomJson(doc, text)
      if (!result.ok) {
        flashNote(result.error)
        return
      }
      flashNote(`已恢复（含 ${result.shapesCount} 个图元）`)
    } catch {
      flashNote('读取文件失败')
    }
  }

  return (
    <div ref={wrapRef} className="relative">
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          void handleImportFile(file)
        }}
      />

      <button
        type="button"
        onClick={() => {
          setHasShapes(doc.getMap('shapes').size > 0)
          setOpen((value) => !value)
        }}
        className="flex h-8 items-center gap-1.5 rounded-lg border border-line bg-transparent px-2.5 text-xs text-fg-dim transition-colors hover:border-fg-faint/50 hover:text-fg"
        title="导出或恢复房间内容"
      >
        <Download className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">导出</span>
        <ChevronDown className={`hidden h-3 w-3 transition-transform sm:block ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute right-0 top-10 z-30 w-64 overflow-hidden rounded-xl border border-line bg-panel p-1 shadow-2xl shadow-black/40">
          {hasShapes && (
            <button
              type="button"
              onClick={() => void handlePick('png')}
              className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-panel-2"
            >
              <span className="mt-0.5 font-mono text-[10px] uppercase text-fg-faint">.PNG</span>
              <span className="min-w-0">
                <span className="block text-xs text-fg">完整画板截图</span>
                <span className="mt-0.5 block text-[11px] leading-snug text-fg-faint">
                  深色背景，自动包含全部图元
                </span>
              </span>
            </button>
          )}

          {EXPORT_FORMATS.map((format) => (
            <button
              key={format.id}
              type="button"
              onClick={() => void handlePick(format.id)}
              className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-panel-2"
            >
              <span className="mt-0.5 font-mono text-[10px] uppercase text-fg-faint">
                .{formatExt(format, lang)}
              </span>
              <span className="min-w-0">
                <span className="block text-xs text-fg">{format.label}</span>
                <span className="mt-0.5 block text-[11px] leading-snug text-fg-faint">{format.hint}</span>
              </span>
            </button>
          ))}

          {!readOnly && (
            <>
              <div className="my-1 h-px bg-line" />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-panel-2"
              >
                <Upload className="h-3.5 w-3.5 shrink-0 text-accent" />
                <span className="min-w-0">
                  <span className="block text-xs text-fg">导入 JSON 恢复</span>
                  <span className="mt-0.5 block text-[11px] leading-snug text-fg-faint">
                    续上历史记录，支持 Ctrl+Z 撤回
                  </span>
                </span>
              </button>
            </>
          )}
        </div>
      )}

      {note && (
        <span className="absolute right-0 top-10 z-30 flex whitespace-nowrap items-center gap-1 rounded-lg border border-line bg-panel px-2.5 py-1 text-[11px] text-fg-dim shadow-xl">
          <Check className="h-3 w-3 shrink-0" />
          {note}
        </span>
      )}
    </div>
  )
}
