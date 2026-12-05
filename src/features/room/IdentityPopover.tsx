import { useEffect, useRef, useState } from 'react'
import { MEMBER_COLORS, type Identity } from '@/lib/identity'
import { isImeComposing } from '@/lib/keyboard'

type Props = {
  identity: Identity
  onSave: (name: string, color: string) => void
  onClose: () => void
}

/** 房内改昵称与颜色浮层：直接改 awareness + localStorage，不断开 WebSocket。 */
export function IdentityPopover({ identity, onSave, onClose }: Props) {
  const [name, setName] = useState(identity.name)
  const [color, setColor] = useState(identity.color)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  function submit() {
    onSave(name.trim(), color)
    onClose()
  }

  return (
    <div className="w-60 rounded-xl border border-line bg-panel p-3 shadow-2xl shadow-black/50">
      <p className="text-[11px] font-medium text-fg-dim">修改本机昵称与颜色</p>

      <input
        ref={inputRef}
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            onClose()
            return
          }
          if (event.key === 'Enter') {
            event.preventDefault()
            if (isImeComposing(event.nativeEvent)) return
            submit()
          }
        }}
        maxLength={16}
        placeholder="访客"
        aria-label="修改昵称"
        className="mt-2 h-9 w-full rounded-lg border border-line bg-ink px-2.5 text-xs text-fg outline-none placeholder:text-fg-faint focus:border-accent/60"
      />

      <div className="mt-2.5 flex items-center justify-between gap-1">
        {MEMBER_COLORS.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setColor(item)}
            aria-label={`选择颜色 ${item}`}
            className={`grid h-6 w-6 place-items-center rounded-full transition-transform ${
              color === item ? 'ring-1 ring-fg' : 'hover:scale-110'
            }`}
          >
            <span className="h-3.5 w-3.5 rounded-full" style={{ background: item }} />
          </button>
        ))}
      </div>

      <div className="mt-3 flex justify-end gap-1.5">
        <button
          type="button"
          onClick={onClose}
          className="h-7 rounded-lg px-2.5 text-[11px] text-fg-dim hover:bg-panel-2 hover:text-fg"
        >
          取消
        </button>
        <button
          type="button"
          onClick={submit}
          className="h-7 rounded-lg bg-accent px-3 text-[11px] font-medium text-accent-ink hover:opacity-90"
        >
          保存
        </button>
      </div>
    </div>
  )
}
