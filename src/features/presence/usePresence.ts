import { useEffect, useState } from 'react'
import type YProvider from 'y-partyserver/provider'

export type ConnStatus = 'connecting' | 'connected' | 'disconnected'

export type Peer = {
  clientId: number
  name: string
  color: string
  self: boolean
  readOnly: boolean
}

type AwarenessUser = { name?: unknown; color?: unknown; readOnly?: unknown }

function readUser(state: unknown): { name: string; color: string; readOnly: boolean } | null {
  if (typeof state !== 'object' || state === null) return null
  const user = (state as { user?: unknown }).user
  if (typeof user !== 'object' || user === null) return null
  const { name, color, readOnly } = user as AwarenessUser
  if (typeof name !== 'string' || name.length === 0) return null
  return {
    name,
    color: typeof color === 'string' ? color : '#8b93a1',
    readOnly: readOnly === true,
  }
}

function samePeers(a: Peer[], b: Peer[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!
    const y = b[i]!
    if (
      x.clientId !== y.clientId ||
      x.name !== y.name ||
      x.color !== y.color ||
      x.self !== y.self ||
      x.readOnly !== y.readOnly
    ) {
      return false
    }
  }
  return true
}

/**
 * 在线成员 + 连接状态。
 * 成员来自 Awareness（不进 Y.Doc）；断线时 Awareness 会自动清掉本机以外的状态。
 * 仅在成员名单实际变化时更新 React state，避免画板移鼠标或激光笔高频重渲染顶栏。
 */
export function usePresence(provider: YProvider | null): { status: ConnStatus; peers: Peer[] } {
  const [status, setStatus] = useState<ConnStatus>('connecting')
  const [peers, setPeers] = useState<Peer[]>([])

  useEffect(() => {
    if (!provider) return
    const awareness = provider.awareness

    const sync = () => {
      const next: Peer[] = []
      awareness.getStates().forEach((state, clientId) => {
        const user = readUser(state)
        if (!user) return
        next.push({
          clientId,
          name: user.name,
          color: user.color,
          self: clientId === awareness.clientID,
          readOnly: user.readOnly,
        })
      })
      next.sort((a, b) => Number(b.self) - Number(a.self) || a.clientId - b.clientId)
      setPeers((prev) => (samePeers(prev, next) ? prev : next))
    }

    const onStatus = (event: { status?: unknown }) => {
      const value = event.status
      setStatus(value === 'connected' ? 'connected' : value === 'disconnected' ? 'disconnected' : 'connecting')
    }

    awareness.on('change', sync)
    provider.on('status', onStatus)
    sync()
    if (provider.wsconnected) setStatus('connected')

    return () => {
      awareness.off('change', sync)
      provider.off('status', onStatus)
    }
  }, [provider])

  return { status, peers }
}
