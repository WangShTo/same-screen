import { useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { copyText, shareUrl } from '@/lib/env'

type Props = {
  roomId: string
}

/** 顶栏「分享」：房间码 + 二维码 + 复制完整链接。 */
export function SharePopover({ roomId }: Props) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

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
    const ok = await copyText(shareUrl(roomId))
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
        <div className="absolute right-0 top-10 z-30 w-56 rounded-xl border border-line bg-panel p-3 shadow-2xl shadow-black/40">
          <p className="text-center font-mono text-lg tracking-[0.2em] text-fg">{roomId}</p>

          <div className="mt-3 grid place-items-center rounded-lg bg-white p-2">
            <QRCodeSVG value={shareUrl(roomId)} size={144} />
          </div>

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="mt-3 flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-accent text-xs font-medium text-accent-ink transition-opacity hover:opacity-90"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? '已复制' : '复制房间链接'}
          </button>
        </div>
      )}
    </div>
  )
}
