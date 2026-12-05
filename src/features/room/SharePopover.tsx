import { useEffect, useRef, useState } from 'react'
import { Check, Copy, Eye, Users } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { copyText, shareUrl } from '@/lib/env'

type Props = {
  roomId: string
}

/** 顶栏「分享」：房间码 + 协作/只读旁观双模式切换 + 二维码 + 复制链接。 */
export function SharePopover({ roomId }: Props) {
  const [open, setOpen] = useState(false)
  const [viewOnly, setViewOnly] = useState(false)
  const [copied, setCopied] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  const targetUrl = shareUrl(roomId, viewOnly)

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

  async function handleCopy() {
    const ok = await copyText(targetUrl)
    if (!ok) return
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1600)
  }

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex h-8 items-center gap-1.5 rounded-lg border border-line bg-transparent px-2.5 text-xs text-fg-dim transition-colors hover:border-fg-faint/50 hover:text-fg"
        title="分享房间"
        aria-expanded={open}
      >
        <Copy className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">分享</span>
      </button>

      {open && (
        <div className="absolute right-0 top-10 z-30 w-60 rounded-xl border border-line bg-panel p-3 shadow-2xl shadow-black/40">
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-ink p-0.5">
            <button
              type="button"
              onClick={() => {
                setViewOnly(false)
                setCopied(false)
              }}
              className={`flex h-7 items-center justify-center gap-1 rounded-md text-[11px] transition-colors ${
                !viewOnly ? 'bg-panel-2 text-fg' : 'text-fg-faint hover:text-fg-dim'
              }`}
            >
              <Users className="h-3 w-3" />
              协作链接
            </button>
            <button
              type="button"
              onClick={() => {
                setViewOnly(true)
                setCopied(false)
              }}
              className={`flex h-7 items-center justify-center gap-1 rounded-md text-[11px] transition-colors ${
                viewOnly ? 'bg-panel-2 text-fg' : 'text-fg-faint hover:text-fg-dim'
              }`}
            >
              <Eye className="h-3 w-3" />
              只读旁观
            </button>
          </div>

          <p className="mt-2.5 text-center font-mono text-lg tracking-[0.2em] text-fg">{roomId}</p>
          {viewOnly && (
            <p className="mt-0.5 text-center text-[10px] text-fg-faint">服务端拦截写入，仅可观看与跟随</p>
          )}

          <div className="mt-2.5 grid place-items-center rounded-lg bg-white p-2">
            <QRCodeSVG value={targetUrl} size={144} />
          </div>

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="mt-3 flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-accent text-xs font-medium text-accent-ink transition-opacity hover:opacity-90"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? '已复制' : viewOnly ? '复制只读旁观链接' : '复制协作链接'}
          </button>
        </div>
      )}
    </div>
  )
}
