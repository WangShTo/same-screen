import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import {
  Code2,
  Columns2,
  Eye,
  FileText,
  PanelLeftClose,
  PanelLeftOpen,
  PenTool,
  StickyNote,
  X,
} from 'lucide-react'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { isValidRoomCode } from '@/lib/roomCode'
import { loadIdentity, saveIdentity } from '@/lib/identity'
import { useMediaQuery } from '@/lib/useMediaQuery'
import { CodeEditor } from '@/features/editor/CodeEditor'
import { MarkdownPreview } from '@/features/editor/MarkdownPreview'
import { usePresence } from '@/features/presence/usePresence'
import { modeFrom, type RoomMode } from '@/features/room/mode'
import { useRoomSession, type UndoScope } from '@/features/room/useRoomSession'
import { useSeedStarter } from '@/features/editor/useSeedStarter'
import { RoomHeader } from '@/features/room/RoomHeader'
import { RoomFooter } from '@/features/room/RoomFooter'
import { NotesEditor, NotesPanel } from '@/features/room/NotesPanel'

// 画板带着 konva（不小），不切画板/分屏就不下载
const Whiteboard = lazy(() =>
  import('@/features/canvas/Whiteboard').then((module) => ({ default: module.Whiteboard })),
)

type Tab = 'code' | 'preview' | 'board' | 'notes' | 'split'
type SplitRight = 'board' | 'preview'
type AwarenessView = { tab?: Tab; panX?: number; panY?: number }

const VIEW_PUBLISH_THROTTLE_MS = 80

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

function RoomFullView({ roomId, onRetry }: { roomId: string; onRetry: () => void }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-ink px-6">
      <div className="max-w-xs text-center">
        <p className="font-mono text-xs text-fg-faint">{roomId}</p>
        <h1 className="mt-2 text-lg font-medium text-fg">房间人数已满</h1>
        <p className="mt-2 text-xs leading-relaxed text-fg-dim">
          单个房间最多支持 20 人同时在线，可稍后重试或新建一个房间。
        </p>
        <div className="mt-6 flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={onRetry}
            className="rounded-lg bg-accent px-4 py-2 text-xs font-medium text-accent-ink hover:opacity-90"
          >
            重试连接
          </button>
          <Link
            to="/"
            className="rounded-lg border border-line px-4 py-2 text-xs text-fg-dim hover:text-fg"
          >
            回首页
          </Link>
        </div>
      </div>
    </main>
  )
}

function RoomWorkspace({
  roomId,
  isCreator,
  readOnly,
  initialMode,
}: {
  roomId: string
  isCreator: boolean
  readOnly: boolean
  initialMode: RoomMode
}) {
  const [identity, setIdentity] = useState(loadIdentity)
  const [tab, setTab] = useState<Tab>(() => (initialMode === 'board' ? 'board' : 'code'))
  const [splitRight, setSplitRight] = useState<SplitRight>(() => (initialMode === 'doc' ? 'preview' : 'board'))
  const [notesOpen, setNotesOpen] = useState(() => initialMode !== 'board')
  const [cursor, setCursor] = useState({ line: 1, column: 1 })
  const [offline, setOffline] = useState(false)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [followingId, setFollowingId] = useState<number | null>(null)
  const [previewText, setPreviewText] = useState('')

  const manualTabRef = useRef(false)
  const appliedModeRef = useRef(false)
  const viewThrottleRef = useRef(0)

  const isDesktop = useMediaQuery('(min-width: 768px)')
  const isXl = useMediaQuery('(min-width: 1280px)')

  const session = useRoomSession(roomId, identity, readOnly, initialMode)
  const { status, peers } = usePresence(session.provider)
  useSeedStarter({
    ydoc: session.doc,
    synced: session.everSynced,
    isCreator,
    readOnly,
    initialMode,
  })

  const code = useMemo(() => session.doc.getText('code'), [session.doc])
  const notes = useMemo(() => session.doc.getText('notes'), [session.doc])
  const awareness = session.provider?.awareness ?? null

  const isDocLike = session.mode === 'doc' || session.lang === 'markdown'
  const showPreview = tab === 'preview' || (isXl && tab === 'split' && isDocLike && splitRight === 'preview')
  const showBoard = tab === 'board' || (isXl && tab === 'split' && (!isDocLike || splitRight === 'board'))

  const updateIdentity = useCallback((nextName: string, nextColor: string) => {
    saveIdentity(nextName, nextColor)
    setIdentity((prev) => ({ ...prev, name: nextName, color: nextColor }))
  }, [])

  // 首次同步完成后，根据房间实际 meta.mode 调整初始面板（被分享链接进入白板/文档房直接落到对应视图）
  useEffect(() => {
    if (!session.everSynced || appliedModeRef.current || manualTabRef.current) return
    appliedModeRef.current = true
    if (session.mode === 'board') {
      setTab('board')
      setNotesOpen(false)
    } else if (session.mode === 'doc') {
      setSplitRight('preview')
    }
  }, [session.everSynced, session.mode])

  // 仅当 Markdown 预览可见时订阅 code 文本，普通代码编辑零额外 React 渲染开销
  useEffect(() => {
    if (!showPreview) return
    const sync = () => setPreviewText(code.toString())
    code.observe(sync)
    sync()
    return () => code.unobserve(sync)
  }, [code, showPreview])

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
    if (tab === 'preview' && !isDocLike) setTab('code')
  }, [tab, isDesktop, isXl, isDocLike])

  // 发布本机视角（供其他成员点击头像「跟随」使用）
  useEffect(() => {
    if (!awareness) return
    const now = Date.now()
    const payload: AwarenessView = { tab, panX: pan.x, panY: pan.y }
    if (now - viewThrottleRef.current >= VIEW_PUBLISH_THROTTLE_MS) {
      viewThrottleRef.current = now
      awareness.setLocalStateField('view', payload)
      return
    }
    const timer = window.setTimeout(() => {
      viewThrottleRef.current = Date.now()
      awareness.setLocalStateField('view', payload)
    }, VIEW_PUBLISH_THROTTLE_MS)
    return () => window.clearTimeout(timer)
  }, [awareness, tab, pan.x, pan.y])

  // 跟随模式：同步被跟随者的 Tab 与画板平移；若对方离开则自动退出跟随
  const followedPeer = useMemo(
    () => (followingId !== null ? (peers.find((p) => p.clientId === followingId) ?? null) : null),
    [peers, followingId],
  )

  useEffect(() => {
    if (followingId !== null && !followedPeer) {
      setFollowingId(null)
    }
  }, [followingId, followedPeer])

  useEffect(() => {
    if (!awareness || followingId === null) return
    const applyTargetView = () => {
      const state = awareness.getStates().get(followingId) as { view?: AwarenessView } | undefined
      const view = state?.view
      if (!view) return
      if (typeof view.panX === 'number' && typeof view.panY === 'number') {
        setPan((prev) =>
          prev.x === view.panX && prev.y === view.panY ? prev : { x: view.panX!, y: view.panY! },
        )
      }
      if (view.tab) {
        let mapped: Tab = view.tab
        if (mapped === 'notes' && isDesktop) mapped = 'code'
        if (mapped === 'split' && !isXl) mapped = 'board'
        if (mapped === 'preview' && !isDocLike) mapped = 'code'
        setTab(mapped)
      }
    }
    awareness.on('change', applyTargetView)
    applyTargetView()
    return () => awareness.off('change', applyTargetView)
  }, [awareness, followingId, isDesktop, isXl, isDocLike])

  const handleSelectTab = useCallback((next: Tab) => {
    manualTabRef.current = true
    setFollowingId(null)
    setTab(next)
  }, [])

  const handlePanChange = useCallback((next: { x: number; y: number }, fromUser: boolean) => {
    if (fromUser) setFollowingId(null)
    setPan(next)
  }, [])

  const handleToggleFollow = useCallback((clientId: number) => {
    setFollowingId((prev) => (prev === clientId ? null : clientId))
  }, [])

  if (session.roomFull) {
    return <RoomFullView roomId={roomId} onRetry={session.retryConnect} />
  }

  const activeScope: UndoScope = tab === 'board' ? 'board' : tab === 'notes' ? 'notes' : 'code'
  const activeUndoManager =
    activeScope === 'board'
      ? session.boardUndo
      : activeScope === 'notes'
        ? session.notesUndo
        : session.codeUndo
  const activeUndoLabel =
    activeScope === 'board' ? '画板' : activeScope === 'notes' ? '笔记' : isDocLike ? '文档' : '代码'

  const tabs: Array<{ key: Tab; label: string; icon: typeof Code2; show: string }> = [
    { key: 'code', label: isDocLike ? '文档' : '代码', icon: isDocLike ? FileText : Code2, show: 'flex' },
    ...(isDocLike ? [{ key: 'preview' as const, label: '预览', icon: Eye, show: 'flex' }] : []),
    { key: 'board', label: '画板', icon: PenTool, show: 'flex' },
    { key: 'notes', label: '笔记', icon: StickyNote, show: 'flex md:hidden' },
    { key: 'split', label: '分屏', icon: Columns2, show: 'hidden xl:flex' },
  ]

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-ink">
      <RoomHeader
        roomId={roomId}
        doc={session.doc}
        lang={session.lang}
        status={status}
        peers={peers}
        identity={identity}
        onUpdateIdentity={updateIdentity}
        followingId={followingId}
        onToggleFollow={handleToggleFollow}
        readOnly={readOnly}
      />

      {offline && (
        <div className="flex h-7 shrink-0 items-center justify-center border-b border-amber-500/30 bg-amber-500/15 px-3 text-xs text-amber-300">
          连接已断开，正在重连（内容保留在本地）
        </div>
      )}

      {followedPeer && (
        <div className="flex h-7 shrink-0 items-center justify-center gap-2 border-b border-accent/30 bg-accent/15 px-3 text-xs text-accent">
          <span>
            正在跟随 <strong>{followedPeer.name}</strong> 的视角（手动切换或拖动将自动退出）
          </span>
          <button
            type="button"
            onClick={() => setFollowingId(null)}
            className="flex items-center gap-0.5 rounded bg-accent/20 px-1.5 py-0.5 text-[11px] hover:bg-accent/30"
          >
            <X className="h-3 w-3" />
            退出
          </button>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {isDesktop && (
          <NotesPanel
            ytext={notes}
            awareness={awareness}
            undoManager={session.notesUndo}
            synced={session.everSynced}
            mode={session.mode}
            readOnly={readOnly}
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

            {tabs.map(({ key, label, icon: Icon, show }) => (
              <button
                key={key}
                type="button"
                onClick={() => handleSelectTab(key)}
                className={`${show} items-center gap-1.5 rounded-md px-2.5 py-1 text-xs ${
                  tab === key ? 'bg-panel-2 text-fg' : 'text-fg-faint hover:text-fg-dim'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}

            {isXl && tab === 'split' && isDocLike && (
              <div className="ml-auto flex items-center gap-0.5 rounded-lg bg-panel p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setSplitRight('preview')}
                  className={`rounded-md px-2 py-0.5 ${
                    splitRight === 'preview' ? 'bg-panel-2 text-fg' : 'text-fg-faint hover:text-fg-dim'
                  }`}
                >
                  右侧预览
                </button>
                <button
                  type="button"
                  onClick={() => setSplitRight('board')}
                  className={`rounded-md px-2 py-0.5 ${
                    splitRight === 'board' ? 'bg-panel-2 text-fg' : 'text-fg-faint hover:text-fg-dim'
                  }`}
                >
                  右侧画板
                </button>
              </div>
            )}
          </div>

          <div className="relative min-h-0 flex-1">
            {/* 主编辑器常驻，切 Tab / 分屏只改显隐和宽度，避免重建丢光标 */}
            <div
              className={`absolute inset-y-0 left-0 ${
                isXl && tab === 'split' ? 'w-1/2' : 'w-full'
              } ${tab === 'code' || (isXl && tab === 'split') ? '' : 'hidden'}`}
            >
              {awareness && session.everSynced ? (
                <CodeEditor
                  ytext={code}
                  awareness={awareness}
                  undoManager={session.codeUndo}
                  language={session.lang}
                  readOnly={readOnly}
                  placeholderText={isDocLike ? '用 Markdown 记录思路、提纲或题解…' : '开始写代码'}
                  onCursor={(line, column) => setCursor({ line, column })}
                />
              ) : (
                <div className="grid h-full place-items-center text-xs text-fg-faint">连接中…</div>
              )}
            </div>

            {showPreview && (
              <div
                className={`absolute inset-y-0 right-0 bg-ink ${
                  isXl && tab === 'split' ? 'w-1/2 border-l border-line' : 'w-full'
                }`}
              >
                <MarkdownPreview text={previewText} />
              </div>
            )}

            {/* 手机「笔记」Tab：移动端不挂载 NotesPanel，全局只有这一份笔记编辑器 */}
            {!isDesktop && tab === 'notes' && (
              <div className="absolute inset-0">
                <NotesEditor
                  ytext={notes}
                  awareness={awareness}
                  undoManager={session.notesUndo}
                  synced={session.everSynced}
                  mode={session.mode}
                  readOnly={readOnly}
                />
              </div>
            )}

            {showBoard && (
              <div
                className={`absolute inset-y-0 right-0 ${
                  isXl && tab === 'split' ? 'w-1/2 border-l border-line' : 'w-full'
                }`}
              >
                <ErrorBoundary fallbackText="画板加载失败，请重试">
                  <Suspense
                    fallback={
                      <div className="grid h-full place-items-center text-xs text-fg-faint">画板加载中…</div>
                    }
                  >
                    <Whiteboard
                      ydoc={session.doc}
                      userId={identity.id}
                      undoManager={session.boardUndo}
                      awareness={awareness}
                      readOnly={readOnly}
                      pan={pan}
                      onPanChange={handlePanChange}
                    />
                  </Suspense>
                </ErrorBoundary>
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
        undoManager={activeUndoManager}
        undoState={session.undoStates[activeScope]}
        undoScopeLabel={activeUndoLabel}
        readOnly={readOnly}
      />
    </main>
  )
}

export default function Room() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  if (!isValidRoomCode(id)) return <InvalidRoom />
  const readOnly = params.get('view') === '1'
  const initialMode = modeFrom(params.get('mode'))
  // key 跟房间码与只读态走：切换房间或切换只读态时整棵树干净重挂
  return (
    <RoomWorkspace
      key={`${id}:${readOnly ? 'view' : 'edit'}`}
      roomId={id}
      isCreator={!readOnly && params.get('new') === '1'}
      readOnly={readOnly}
      initialMode={initialMode}
    />
  )
}
