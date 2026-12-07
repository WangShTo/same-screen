import { useEffect, useRef } from 'react'
import type * as Y from 'yjs'
import type { RoomMode } from '@/features/room/mode'

type Options = {
  ydoc: Y.Doc
  /** provider 首次同步完成（session.everSynced）；没同步完就种会和服务端状态打架 */
  synced: boolean
  /** 只有点击「创建房间」进来的那个客户端才写入房间初始元信息 */
  isCreator: boolean
  readOnly: boolean
  initialMode: RoomMode
}

/**
 * 创建房间时只写入模式与默认格式元数据，不再自动塞入示例模板代码，
 * 让进入房间的主编辑区保持干净空白。
 */
export function useSeedStarter({ ydoc, synced, isCreator, readOnly, initialMode }: Options) {
  const seeded = useRef(false)

  useEffect(() => {
    if (!isCreator || readOnly || !synced || seeded.current) return
    const meta = ydoc.getMap('meta')
    if (meta.get('seeded') === true) {
      seeded.current = true
      return
    }
    seeded.current = true
    ydoc.transact(() => {
      meta.set('mode', initialMode)
      meta.set('lang', initialMode === 'code' ? 'java' : 'markdown')
      meta.set('seeded', true)
    })
  }, [ydoc, synced, isCreator, readOnly, initialMode])
}
