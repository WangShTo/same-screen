import { useCallback, useEffect, useRef, useState } from 'react'
import type YProvider from 'y-partyserver/provider'
import type * as Y from 'yjs'
import { createRoomProvider } from '@/lib/provider'
import { createRoomDoc, destroyRoomDoc, withLocalOrigin } from '@/lib/ydoc'
import { isLang, type Lang } from '@/features/editor/languages'
import { isRoomMode, type RoomMode } from '@/features/room/mode'
import type { Identity } from '@/lib/identity'

export type UndoState = { undo: number; redo: number }
export type UndoScope = 'code' | 'notes' | 'board' | 'codeInk'

export type RoomSession = {
  doc: Y.Doc
  codeUndo: Y.UndoManager
  notesUndo: Y.UndoManager
  boardUndo: Y.UndoManager
  codeInkUndo: Y.UndoManager
  provider: YProvider | null
  /** 首次与服务端同步完成；没同步完就挂编辑器会出现「文档有内容、编辑器空白」 */
  synced: boolean
  /** 同步过一次之后一直为 true：断线时不能卸载编辑器，否则用户眼前的内容会消失 */
  everSynced: boolean
  /** 房间连接数已满（服务端 429 / 4429 拒绝） */
  roomFull: boolean
  retryConnect: () => void
  lang: Lang
  setLang: (next: Lang) => void
  mode: RoomMode
  setMode: (next: RoomMode) => void
  undoStates: Record<UndoScope, UndoState>
}

async function probeRoomFull(roomId: string): Promise<boolean> {
  try {
    const res = await fetch(`/parties/main/${roomId}/stats`)
    if (!res.ok) return false
    const stats = (await res.json()) as { peers?: number; maxPeers?: number }
    return (
      typeof stats.peers === 'number' &&
      typeof stats.maxPeers === 'number' &&
      stats.peers >= stats.maxPeers
    )
  } catch {
    return false
  }
}

/**
 * 房间会话：一个 Y.Doc、一个 Provider、三组独立作用域 UndoManager。
 * 共享数据只从 Yjs 读；修改昵称/颜色只刷新 awareness，不重连 WebSocket。
 */
export function useRoomSession(
  roomId: string,
  identity: Identity,
  readOnly: boolean,
  initialMode: RoomMode = 'code',
): RoomSession {
  const [bundle] = useState(createRoomDoc)
  const [provider, setProvider] = useState<YProvider | null>(null)
  const [lang, setLangState] = useState<Lang>(initialMode === 'code' ? 'java' : 'markdown')
  const [mode, setModeState] = useState<RoomMode>(initialMode)
  const [undoStates, setUndoStates] = useState<Record<UndoScope, UndoState>>({
    code: { undo: 0, redo: 0 },
    notes: { undo: 0, redo: 0 },
    board: { undo: 0, redo: 0 },
    codeInk: { undo: 0, redo: 0 },
  })
  const [synced, setSynced] = useState(false)
  const [everSynced, setEverSynced] = useState(false)
  const [roomFull, setRoomFull] = useState(false)
  const [reconnectTick, setReconnectTick] = useState(0)

  // StrictMode 在开发环境会「卸载再挂载」模拟一次，直接销毁会让复挂载后的文档不可用
  const aliveRef = useRef(false)
  const identityRef = useRef(identity)
  identityRef.current = identity

  const retryConnect = useCallback(() => {
    setRoomFull(false)
    setReconnectTick((n) => n + 1)
  }, [])

  // 连接：仅在 roomId / readOnly / 手动重试时重建，改昵称不重连
  useEffect(() => {
    let active = true
    const next = createRoomProvider(bundle.doc, roomId, { readOnly })
    next.awareness.setLocalStateField('user', {
      name: identityRef.current.name || '访客',
      color: identityRef.current.color,
      readOnly,
    })

    const onSynced = (state: boolean) => {
      if (!active) return
      setSynced(state)
      if (state) {
        setEverSynced(true)
        setRoomFull(false)
      }
    }

    const onClose = (event: CloseEvent | null) => {
      if (!active || !event) return
      if (event.code === 4429) {
        setRoomFull(true)
        next.disconnect()
        return
      }
      // 浏览器 WebSocket 握手收到 HTTP 429 时 close code 为 1006，补一次 /stats 确认是否满员
      if (!next.wsconnected && event.code === 1006) {
        void probeRoomFull(roomId).then((full) => {
          if (!active || !full) return
          setRoomFull(true)
          next.disconnect()
        })
      }
    }

    next.on('synced', onSynced)
    next.on('connection-close', onClose)
    setSynced(next.synced)
    if (next.synced) setEverSynced(true)
    setProvider(next)

    return () => {
      active = false
      next.off('synced', onSynced)
      next.off('connection-close', onClose)
      setProvider(null)
      setSynced(false)
      next.destroy()
    }
  }, [bundle.doc, roomId, readOnly, reconnectTick])

  // 房内改昵称/颜色：只更新 awareness，不断开连接
  useEffect(() => {
    if (!provider) return
    provider.awareness.setLocalStateField('user', {
      name: identity.name || '访客',
      color: identity.color,
      readOnly,
    })
  }, [provider, identity.name, identity.color, readOnly])

  // 释放顺序：provider cleanup 先跑，再延迟销毁三组 UndoManager 和 Y.Doc
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      window.setTimeout(() => {
        if (aliveRef.current) return
        destroyRoomDoc(bundle)
      }, 0)
    }
  }, [bundle])

  // 语言与房间模式跟随 meta（一 key 一值）
  useEffect(() => {
    const meta = bundle.doc.getMap<unknown>('meta')
    const sync = () => {
      const nextLang = meta.get('lang')
      if (isLang(nextLang)) setLangState(nextLang)
      const nextMode = meta.get('mode')
      if (isRoomMode(nextMode)) setModeState(nextMode)
    }
    meta.observe(sync)
    sync()
    return () => meta.unobserve(sync)
  }, [bundle.doc])

  // 监听四组独立 UndoManager 栈深
  useEffect(() => {
    const entries: Array<[UndoScope, Y.UndoManager]> = [
      ['code', bundle.codeUndo],
      ['notes', bundle.notesUndo],
      ['board', bundle.boardUndo],
      ['codeInk', bundle.codeInkUndo],
    ]
    const syncAll = () => {
      setUndoStates({
        code: { undo: bundle.codeUndo.undoStack.length, redo: bundle.codeUndo.redoStack.length },
        notes: { undo: bundle.notesUndo.undoStack.length, redo: bundle.notesUndo.redoStack.length },
        board: { undo: bundle.boardUndo.undoStack.length, redo: bundle.boardUndo.redoStack.length },
        codeInk: { undo: bundle.codeInkUndo.undoStack.length, redo: bundle.codeInkUndo.redoStack.length },
      })
    }
    for (const [, mgr] of entries) {
      mgr.on('stack-item-added', syncAll)
      mgr.on('stack-item-popped', syncAll)
      mgr.on('stack-cleared', syncAll)
    }
    syncAll()
    return () => {
      for (const [, mgr] of entries) {
        mgr.off('stack-item-added', syncAll)
        mgr.off('stack-item-popped', syncAll)
        mgr.off('stack-cleared', syncAll)
      }
    }
  }, [bundle])

  const setLang = useCallback(
    (next: Lang) => {
      if (readOnly) return
      withLocalOrigin(bundle.doc, () => {
        bundle.doc.getMap<unknown>('meta').set('lang', next)
      })
    },
    [bundle.doc, readOnly],
  )

  const setMode = useCallback(
    (next: RoomMode) => {
      if (readOnly) return
      withLocalOrigin(bundle.doc, () => {
        bundle.doc.getMap<unknown>('meta').set('mode', next)
      })
    },
    [bundle.doc, readOnly],
  )

  return {
    doc: bundle.doc,
    codeUndo: bundle.codeUndo,
    notesUndo: bundle.notesUndo,
    boardUndo: bundle.boardUndo,
    codeInkUndo: bundle.codeInkUndo,
    provider,
    synced,
    everSynced,
    roomFull,
    retryConnect,
    lang,
    setLang,
    mode,
    setMode,
    undoStates,
  }
}
