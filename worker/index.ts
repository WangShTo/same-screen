import { routePartykitRequest } from 'partyserver'

export { Room } from './Room'

export interface Env {
  Main: DurableObjectNamespace
  ASSETS: Fetcher
}

/** 与前端 src/lib/roomCode.ts 保持一致：只放行 6 位合法房间码，防扫号建空 DO */
const VALID_ROOM_CODE = /^[a-hj-km-np-z2-9]{6}$/

function rejectInvalidRoom(room: string): Response | undefined {
  if (VALID_ROOM_CODE.test(room)) return undefined
  return new Response('invalid room code', { status: 400 })
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // /parties/* 走房间 WebSocket，其余交给静态资源（同域部署，免 CORS）
    const party = await routePartykitRequest(request, env as unknown as Record<string, unknown>, {
      onBeforeConnect: (_req, lobby) => rejectInvalidRoom(lobby.name),
      onBeforeRequest: (_req, lobby) => rejectInvalidRoom(lobby.name),
    })
    if (party) return party
    return env.ASSETS.fetch(request)
  },
} satisfies ExportedHandler<Env>
