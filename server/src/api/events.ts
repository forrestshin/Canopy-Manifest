import type { ServerResponse } from 'node:http'
import type { ChangeTopic } from '../../../shared/src/hub.js'

export function createEventStream() {
  const clients = new Set<{ sessionId: string; response: ServerResponse }>()
  return {
    subscribe(response: ServerResponse, sessionId: string, authorized: () => boolean) {
      const client = { response, sessionId }
      clients.add(client)
      response.write('retry: 2000\n: connected\n\n')
      const heartbeat = setInterval(() => {
        if (!authorized() || response.writableNeedDrain) {
          response.destroy()
          return
        }
        response.write(': heartbeat\n\n')
      }, 10_000)
      response.once('close', () => {
        clearInterval(heartbeat)
        clients.delete(client)
      })
    },
    publish(topic: ChangeTopic) {
      const event = `event: change\ndata: ${JSON.stringify({ topic })}\n\n`
      for (const { response } of clients) {
        if (response.destroyed || response.writableEnded) continue
        if (response.writableNeedDrain) response.destroy()
        else response.write(event)
      }
    },
    disconnect(sessionId?: string) {
      for (const client of clients) {
        if (sessionId === undefined || sessionId === client.sessionId) client.response.end()
      }
    },
  }
}
