import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Eye, History, LogOut, Pencil, Users } from 'lucide-react'
import { Button } from '@/components/Button'
import { ExportMenu } from '@/features/export/ExportMenu'
import { IdentityPopover } from '@/features/room/IdentityPopover'
import { SharePopover } from '@/features/room/SharePopover'
import { TimerControl } from '@/features/timer/TimerControl'
import { useTimer } from '@/features/timer/useTimer'
import { StatusDot } from '@/features/room/StatusDot'
import type { ConnStatus, Peer } from '@/features/presence/usePresence'
import type { Identity } from '@/lib/identity'
import type * as Y from 'yjs'
import type { Lang } from '@/features/editor/languages'

function AvatarButton({
  peer,
  following,
  onClick,
}: {
  peer: Peer
  following: boolean
  onClick: () => void
}) {
  const title = peer.self
    ? `${peer.name}（你 · 点击修改昵称）`
    : following
      ? `正在跟随 ${peer.name}（点击取消）`
      : `点击跟随 ${peer.name} 的视角${peer.readOnly ? ' · 旁观' : ''}`

  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative grid h-6 w-6 shrink-0 place-items-center rounded-full text-[10px] font-medium transition-transform hover:z-10 hover:scale-105 ${
        following ? 'z-10 ring-2 ring-accent' : 'ring-1 ring-ink'
      }`}
      style={{ background: `${peer.color}26`, color: peer.color }}
      title={title}
      aria-label={title}
      aria-pressed={following}
    >
      {peer.name.slice(0, 1).toUpperCase()}
      {peer.readOnly && (
        <span
          className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border border-ink bg-sky-400"
          title="只读旁观"
        />
      )}
    </button>
  )
}

type Props = {
  roomId: string
  doc: Y.Doc
  lang: Lang
  status: ConnStatus
  peers: Peer[]
  identity: Identity
  onUpdateIdentity: (name: string, color: string) => void
  followingId: number | null
  onToggleFollow: (clientId: number) => void
  readOnly: boolean
}

/** 顶栏：房间码、只读标记、计时、连接、在线成员（支持改名与跟随）、导出、分享、回放、离开。 */
export function RoomHeader({
  roomId,
  doc,
  lang,
  status,
  peers,
  identity,
  onUpdateIdentity,
  followingId,
  onToggleFollow,
  readOnly,
}: Props) {
  const navigate = useNavigate()
  const timer = useTimer(doc)
  const [panel, setPanel] = useState<'none' | 'identity' | 'peers'>('none')
  const popoverWrapRef = useRef<HTMLDivElement>(null)

  const visible = peers.slice(0, 3)
  const more = peers.length - visible.length

  useEffect(() => {
    if (panel === 'none') return
    const onPointerDown = (event: MouseEvent) => {
      if (!popoverWrapRef.current?.contains(event.target as Node)) setPanel('none')
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPanel('none')
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [panel])

  return (
    <header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-line px-3 sm:gap-3">
      <Link to="/" className="flex shrink-0 items-center gap-2" title="回首页">
        <div className="relative h-5 w-5">
          <span className="absolute left-0 top-0 h-3.5 w-3.5 rounded-[4px] border border-accent/70 bg-accent/15" />
          <span className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-[4px] border border-fg-faint/60 bg-panel" />
        </div>
        <span className="hidden text-sm font-medium sm:inline">同屏</span>
      </Link>

      <span className="hidden h-4 w-px bg-line sm:block" />

      <span className="shrink-0 rounded border border-line bg-panel px-1.5 py-0.5 font-mono text-[11px] tracking-wider text-fg-faint">
        {roomId}
      </span>

      {readOnly && (
        <span
          className="flex shrink-0 items-center gap-1 rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] text-sky-300"
          title="服务端强制只读模式，仅可观看与跟随"
        >
          <Eye className="h-3 w-3" />
          <span className="hidden xs:inline sm:inline">只读旁观</span>
        </span>
      )}

      <div className="ml-auto flex min-w-0 items-center gap-1.5 sm:gap-2">
        <TimerControl timer={timer} readOnly={readOnly} />
        <StatusDot status={status} />

        {/* 成员区：桌面端展示头像组（点自己改名、点别人跟随）；手机端展示人数按钮 */}
        <div ref={popoverWrapRef} className="relative flex items-center">
          <div className="hidden items-center -space-x-1.5 sm:flex">
            {visible.map((peer) => (
              <AvatarButton
                key={peer.clientId}
                peer={peer}
                following={followingId === peer.clientId}
                onClick={() => {
                  if (peer.self) {
                    setPanel((prev) => (prev === 'identity' ? 'none' : 'identity'))
                  } else {
                    setPanel('none')
                    onToggleFollow(peer.clientId)
                  }
                }}
              />
            ))}
            {more > 0 && (
              <button
                type="button"
                onClick={() => setPanel((prev) => (prev === 'peers' ? 'none' : 'peers'))}
                className="grid h-6 w-6 place-items-center rounded-full bg-panel-2 text-[10px] text-fg-dim ring-1 ring-ink hover:text-fg"
                title={`查看全部 ${peers.length} 位成员`}
              >
                +{more}
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setPanel((prev) => (prev === 'peers' ? 'none' : 'peers'))}
            className="flex h-7 items-center gap-1 rounded-lg border border-line bg-panel px-2 text-[11px] text-fg-dim sm:hidden"
            title="在线成员与昵称设置"
          >
            <Users className="h-3 w-3 text-fg-faint" />
            <span className="font-mono tabular-nums">{Math.max(1, peers.length)}</span>
          </button>

          {panel === 'identity' && (
            <div className="absolute right-0 top-9 z-30">
              <IdentityPopover
                identity={identity}
                onSave={onUpdateIdentity}
                onClose={() => setPanel('none')}
              />
            </div>
          )}

          {panel === 'peers' && (
            <div className="absolute right-0 top-9 z-30 w-56 rounded-xl border border-line bg-panel p-1.5 shadow-2xl shadow-black/50">
              <div className="px-2 py-1 text-[10px] text-fg-faint">
                在线成员（{peers.length}）· 点他人可跟随视角
              </div>
              <div className="max-h-56 space-y-0.5 overflow-auto">
                {peers.map((peer) => {
                  const isFollowing = followingId === peer.clientId
                  return (
                    <button
                      key={peer.clientId}
                      type="button"
                      onClick={() => {
                        if (peer.self) {
                          setPanel('identity')
                        } else {
                          onToggleFollow(peer.clientId)
                          setPanel('none')
                        }
                      }}
                      className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-panel-2 ${
                        isFollowing ? 'bg-accent/15 text-fg' : 'text-fg-dim'
                      }`}
                    >
                      <span
                        className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-medium"
                        style={{ background: `${peer.color}26`, color: peer.color }}
                      >
                        {peer.name.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-fg">
                        {peer.name}
                        {peer.self && <span className="ml-1 text-[10px] text-fg-faint">(你)</span>}
                      </span>
                      {peer.self ? (
                        <Pencil className="h-3 w-3 shrink-0 text-fg-faint" />
                      ) : isFollowing ? (
                        <span className="shrink-0 text-[10px] text-accent">跟随中</span>
                      ) : peer.readOnly ? (
                        <span className="shrink-0 text-[10px] text-sky-300">旁观</span>
                      ) : null}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        <ExportMenu doc={doc} roomId={roomId} lang={lang} readOnly={readOnly} />

        <SharePopover roomId={roomId} />

        <Link
          to={`/room/${roomId}/replay`}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs text-fg-dim transition-colors hover:border-fg-faint/50 hover:text-fg"
          title="回放"
        >
          <History className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">回放</span>
        </Link>

        <Button variant="ghost" className="h-8 px-2 py-1" title="离开房间" onClick={() => navigate('/')}>
          <LogOut className="h-3.5 w-3.5" />
        </Button>
      </div>
    </header>
  )
}
