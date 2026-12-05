import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { Code2, Columns2, PanelLeftClose, PanelLeftOpen, PenTool, StickyNote } from 'lucide-react'
import { isValidRoomCode } from '@/lib/roomCode'
import { loadIdentity } from '@/lib/identity'
import { useMediaQuery } from '@/lib/useMediaQuery'
import { CodeEditor } from '@/features/editor/CodeEditor'
import { usePresence } from '@/features/presence/usePresence'
import { useRoomSession } from '@/features/room/useRoomSession'
import { useSeedStarter } from '@/features/editor/useSeedStarter'
import { RoomHeader } from '@/features/room/RoomHeader'
import { RoomFooter } from '@/features/room/RoomFooter'
import { NotesEditor, NotesPanel } from '@/features/room/NotesPanel'

// 画板带着 konva（不小），不切画板/分屏就不下载
const Whiteboard = lazy(() =>
  import('@/features/canvas/Whiteboard').then((module) => ({ default: module.Whiteboard })),
)

type Tab = 'code' | 'board' | 'notes' | 'split'

const TABS = [
  { key: 'code', label: '代码', icon: Code2, show: 'flex' },
  { key: 'board', label: '画板', icon: PenTool, show: 'flex' },
  { key: 'notes', label: '笔记', icon: StickyNote, show: 'flex md:hidden' },
  { key: 'split', label: '分屏', icon: Columns2, show: 'hidden xl:flex' },
] as const

function InvalidRoom() {
  return (
    <main className="grid min-h-dvh place-items-center px-6">
      <div className="text-center">
        <p className="font-mono text-sm text-fg-faint">room</p>
        <h1 className="mt-2 text-lg font-medium">房间码不对</h1>
        <Link to="/" className="mt-6 inline-block rounded-lg border border-line px-4 py-2 text-sm text-fg-dim hover:text-fg">
          回首页
        </Link>
      </div>
    </main>
  )
}

function RoomWorkspace({ roomId, isCreator }: { roomId: string; isCreator: boolean }) {
  const [identity] = useState(loadIdentity)
  const [tab, setTab] = useState<Tab>('code')
  const [notesOpen, setNotesOpen] = useState(true)
  const [cursor, setCursor] = useState({ line: 1, column: 1 })
  const [offline, setOffline] = useState(false)
  const isDesktop = useMediaQuery('(min-width: 768px)')
  const isXl = useMediaQuery('(min-width: 1280px)')

  const session = useRoomSession(roomId, identity)
  const { status, peers } = usePresence(session.provider)
  useSeedStarter({ ydoc: session.doc, synced: session.everSynced, isCreator })

  const code = useMemo(() => session.doc.getText('code'), [session.doc])
  const notes = useMemo(() => session.doc.getText('notes'), [session.doc])
  const awareness = session.provider?.awareness ?? null

  // 调试用：只在 dev 下挂，方便脚本/控制台看真实同步状态
  useEffect(() => {
    if (!import.meta.env.DEV) return
    ;(window as unknown as { __ssRoom?: unknown }).__ssRoom = { doc: session.doc, awareness }
  }, [session.doc, awareness])

  // 断线超过 1.5s 才提示，短暂抖动不闪；恢复连接立刻收起
  useEffect(() => {
    if (!session.everSynced || status === 'connected') {
      setOffline(false)
      return
    }
    const timer = window.setTimeout(() => setOffline(true), 1500)
    return () => window.clearTimeout(timer)
  }, [session.everSynced, status])

  // 窗口缩窄后把当前 Tab 拉回该断点存在的项，避免主区空白
  useEffect(() => {
    if (tab === 'notes' && isDesktop) setTab('code')
    if (tab === 'split' && !isXl) setTab('code')
  }, [tab, isDesktop, isXl])

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-ink">
      <RoomHeader
        roomId={roomId}
        doc={session.doc}
        lang={session.lang}
        status={status}
        peers={peers}
      />

      {offline && (
        <div className="flex h-7 shrink-0 items-center justify-center border-b border-amber-500/30 bg-amber-500/15 px-3 text-xs text-amber-300">
          连接已断开，正在重连（内容保留在本地）
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {isDesktop && (
          <NotesPanel
            ytext={notes}
            awareness={awareness}
            undoManager={session.undoManager}
            synced={session.everSynced}
            open={notesOpen}
          />
        )}
        <section className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2">
            <button
              type="button"
              onClick={() => setNotesOpen((v) => !v)}
              className="mr-1 hidden h-7 w-7 place-items-center rounded-md text-fg-faint hover:bg-panel-2 hover:text-fg md:grid"
              title={notesOpen ? '收起笔记' : '展开笔记'}
            >
              {notesOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
            </button>

            {TABS.map(({ key, label, icon: Icon, show }) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`${show} items-center gap-1.5 rounded-md px-2.5 py-1 text-xs ${
                  tab === key ? 'bg-panel-2 text-fg' : 'text-fg-faint hover:text-fg-dim'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          <div className="relative min-h-0 flex-1">
            {/* 代码编辑器常驻，切 Tab / 分屏只改显隐和宽度，避免重建丢光标 */}
            <div
              className={`absolute inset-y-0 left-0 ${
                isXl && tab === 'split' ? 'w-1/2' : 'w-full'
              } ${tab === 'code' || (isXl && tab === 'split') ? '' : 'hidden'}`}
            >
              {awareness && session.everSynced ? (
                <CodeEditor
                  ytext={code}
                  awareness={awareness}
                  undoManager={session.undoManager}
                  language={session.lang}
                  placeholderText="开始写代码"
                  onCursor={(line, column) => setCursor({ line, column })}
                />
              ) : (
                <div className="grid h-full place-items-center text-xs text-fg-faint">连接中…</div>
              )}
            </div>

            {/* 手机「笔记」Tab：移动端不挂载 NotesPanel，全局只有这一份笔记编辑器 */}
            {!isDesktop && tab === 'notes' && (
              <div className="absolute inset-0">
                <NotesEditor
                  ytext={notes}
                  awareness={awareness}
                  undoManager={session.undoManager}
                  synced={session.everSynced}
                />
              </div>
            )}

            {(tab === 'board' || (isXl && tab === 'split')) && (
              <div
                className={`absolute inset-y-0 right-0 ${
                  isXl && tab === 'split' ? 'w-1/2 border-l border-line' : 'w-full'
                }`}
              >
                <Suspense
                  fallback={
                    <div className="grid h-full place-items-center text-xs text-fg-faint">画板加载中…</div>
                  }
                >
                  <Whiteboard
                    ydoc={session.doc}
                    userId={identity.id}
                    undoManager={session.undoManager}
                    awareness={awareness}
                  />
                </Suspense>
              </div>
            )}
          </div>
        </section>
      </div>

      <RoomFooter
        lang={session.lang}
        setLang={session.setLang}
        cursor={cursor}
        status={status}
        undoManager={session.undoManager}
        undoState={session.undoState}
      />
    </main>
  )
}

export default function Room() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  if (!isValidRoomCode(id)) return <InvalidRoom />
  // key 跟房间走：换房码时整棵树重挂，旧 provider / doc / Y.Doc 一起释放，避免串文档
  return <RoomWorkspace key={id} roomId={id} isCreator={params.get('new') === '1'} />
}
