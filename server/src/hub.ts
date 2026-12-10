import { networkInterfaces } from 'node:os'
import { createHub } from './api/app.js'
import { databasePath, openDatabase } from './db/connection.js'
import { migrate } from './db/migrations.js'
import { acquireDatabaseLock } from './db/database-lock.js'
import { requirePrivateAccount } from './cli/account.js'
import { OperatorError } from './cli/error.js'

export async function startHub({
  production = process.env.NODE_ENV !== 'development',
  closeDevelopmentWatcher,
}: { production?: boolean; closeDevelopmentWatcher?: () => Promise<void> } = {}) {
  const path = databasePath()
  const release = acquireDatabaseLock(path)
  let db: ReturnType<typeof openDatabase> | undefined
  try {
    const database = db = openDatabase(path)
    migrate(database)
    if (production) await requirePrivateAccount(database)
    const { app } = await createHub(database, true, [], { production })
    let closing = false
    function shutdown() {
      if (closing) return
      closing = true
      void app.close().catch(() => {
        console.error('Could not close the hub cleanly. Check for a stale database lock before restarting.')
        process.exitCode = 1
      })
    }
    app.addHook('onClose', async () => {
      try {
        database.close()
      } finally {
        try {
          release()
          await closeDevelopmentWatcher?.()
        } finally {
          process.off('SIGINT', shutdown)
          process.off('SIGTERM', shutdown)
        }
      }
    })
    const port = Number(process.env.PORT ?? 3000)
    const host = process.env.HOST ?? '0.0.0.0'
    const address = await app.listen({ port, host })
    // npm and the terminal can deliver the same signal while close is still pending.
    process.on('SIGINT', shutdown)
    process.on('SIGTERM', shutdown)
    console.log(`Canopy Manifest is listening at ${address.replace('0.0.0.0', 'localhost')}`)
    if (host === '0.0.0.0') {
      const listeningPort = new URL(address).port
      for (const entry of Object.values(networkInterfaces()).flat()) {
        if (entry?.family === 'IPv4' && !entry.internal) console.log(`LAN: http://${entry.address}:${listeningPort}`)
      }
    }
    return app
  } catch (error) {
    try { db?.close() } finally { release() }
    if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      throw new OperatorError('The hub port is already in use. Set PORT to an available port and retry.')
    }
    throw error
  }
}
