import { networkInterfaces } from 'node:os'
import { createHub } from './api/app.js'
import { openDatabase } from './db/connection.js'
import { migrate } from './db/migrations.js'

export async function startHub(closeDevelopmentWatcher?: () => Promise<void>) {
  const db = openDatabase()
  try {
    migrate(db)
    const { app } = await createHub(db)
    app.addHook('onClose', async () => {
      db.close()
      await closeDevelopmentWatcher?.()
    })
    const port = Number(process.env.PORT ?? 3000)
    const host = process.env.HOST ?? '0.0.0.0'
    const address = await app.listen({ port, host })
    console.log(`Canopy Manifest is listening at ${address.replace('0.0.0.0', 'localhost')}`)
    if (host === '0.0.0.0') {
      const listeningPort = new URL(address).port
      for (const entry of Object.values(networkInterfaces()).flat()) {
        if (entry?.family === 'IPv4' && !entry.internal) console.log(`LAN: http://${entry.address}:${listeningPort}`)
      }
    }
    process.once('SIGINT', () => void app.close())
    process.once('SIGTERM', () => void app.close())
    return app
  } catch (error) {
    db.close()
    throw error
  }
}
