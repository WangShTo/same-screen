import { useEffect, useRef } from 'react'
import type * as Y from 'yjs'
import type { RoomMode } from '@/features/room/mode'
import { STARTER } from './starter'

type Options = {
  ydoc: Y.Doc
  /** provider 首次同步完成（session.everSynced）；没同步完就种会和服务端状态打架 */
  synced: boolean
  /** 只有点击「创建房间」进来的那个客户端才种骨架 */
  isCreator: boolean
  readOnly: boolean
  initialMode: RoomMode
}

/**
 * 创建房间时按所选模式写入初始元数据与轻量起点：
 * - `code`：写 Java 默认骨架；
 * - `doc`：写 Markdown 简短提纲；
 * - `board`：不塞代码，保持空白画板。
 */
export function useSeedStarter({ ydoc, synced, isCreator, readOnly, initialMode }: Options) {
  const seeded = useRef(false)

  useEffect(() => {
    if (!isCreator || readOnly || !synced || seeded.current) return
    const code = ydoc.getText('code')
    const meta = ydoc.getMap('meta')
    if (code.length > 0 || meta.get('seeded') === true) {
      seeded.current = true
      return
    }
    seeded.current = true
    ydoc.transact(() => {
      meta.set('mode', initialMode)
      meta.set('lang', initialMode === 'code' ? 'java' : 'markdown')
      meta.set('seeded', true)
      if (code.length === 0) {
        if (initialMode === 'code') code.insert(0, STARTER.java)
        else if (initialMode === 'doc') code.insert(0, STARTER.markdown)
      }
    })
  }, [ydoc, synced, isCreator, readOnly, initialMode])
}
