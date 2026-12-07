import * as Y from 'yjs'

/**
 * 本机操作的 origin。
 *
 * 画板/笔记/代码批注/导入里所有本地写入都必须走 `withLocalOrigin`，UndoManager 才认。
 * CodeMirror 侧不用手动加：y-codemirror.next 的 YUndoManagerPlugin 挂载时会
 * 自己 `addTrackedOrigin(syncConf)`、卸载时移除。
 */
export const LOCAL_ORIGIN = Symbol('same-screen/local')

/** awareness 节流：50ms ≈ 20 msg/s。全项目只在这一个地方定义，别写第二个数。 */
export const AWARENESS_THROTTLE_MS = 50

export type RoomDocBundle = {
  doc: Y.Doc
  /** 代码/文档主编辑区独立撤销栈 */
  codeUndo: Y.UndoManager
  /** 侧边笔记独立撤销栈 */
  notesUndo: Y.UndoManager
  /** 画板图元独立撤销栈（画板撤销不会误撤代码） */
  boardUndo: Y.UndoManager
  /** 代码区透明批注层独立撤销栈 */
  codeInkUndo: Y.UndoManager
}

/**
 * 房间文档的唯一装配点。
 *
 * - 四个共享区各自持有独立的 `Y.UndoManager`，均只追踪本机 origin，避免跨区误撤。
 * - 回放页不要用它，用 `createReplayDoc`：回放是只读的，挂 UndoManager 只会让人误以为能改。
 */
export function createRoomDoc(): RoomDocBundle {
  const doc = new Y.Doc()
  const opts = { trackedOrigins: new Set<unknown>([LOCAL_ORIGIN]) }
  const codeUndo = new Y.UndoManager([doc.getText('code')], opts)
  const notesUndo = new Y.UndoManager([doc.getText('notes')], opts)
  const boardUndo = new Y.UndoManager([doc.getMap('shapes')], opts)
  const codeInkUndo = new Y.UndoManager([doc.getMap('codeShapes')], opts)
  return { doc, codeUndo, notesUndo, boardUndo, codeInkUndo }
}

export function destroyRoomDoc(bundle: RoomDocBundle): void {
  bundle.codeUndo.destroy()
  bundle.notesUndo.destroy()
  bundle.boardUndo.destroy()
  bundle.codeInkUndo.destroy()
  bundle.doc.destroy()
}

/** 回放：空文档 + 按时间顺序 applyUpdate。不装 UndoManager。 */
export function createReplayDoc(): Y.Doc {
  return new Y.Doc()
}

/** 本地共享数据写入的唯一入口：保证 origin 一致，否则这一笔撤销不了。 */
export function withLocalOrigin<T>(doc: Y.Doc, fn: () => T): T {
  return doc.transact(fn, LOCAL_ORIGIN)
}
