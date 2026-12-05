export type RoomMode = 'code' | 'doc' | 'board'

export const ROOM_MODES: ReadonlyArray<{ id: RoomMode; label: string }> = [
  { id: 'code', label: '代码' },
  { id: 'doc', label: '文档' },
  { id: 'board', label: '白板' },
]

export function isRoomMode(value: unknown): value is RoomMode {
  return value === 'code' || value === 'doc' || value === 'board'
}

export function modeFrom(value: unknown): RoomMode {
  return isRoomMode(value) ? value : 'code'
}
