import { reportFailure, OperatorError } from '../cli/error.js'
import { verifiesPassword } from '../api/auth.js'
import { databasePath, openDatabase } from '../db/connection.js'
import { withDatabaseLock } from '../db/database-lock.js'
import { migrate } from '../db/migrations.js'
import { demoCredentials } from './demo.js'
import { seed } from './seed.js'

try {
  await withDatabaseLock(databasePath(), async () => {
    const db = openDatabase()
    try {
      migrate(db)
      const accounts = db.prepare('SELECT id,password_hash FROM accounts').all()
      if (accounts.length && (accounts.length !== 1 || accounts[0].id !== 'demo-account'
        || !await verifiesPassword(demoCredentials.password, String(accounts[0].password_hash)))) {
        throw new OperatorError('Demo data requires a separate database. Set CANOPY_DB_PATH to a fresh demo file.')
      }
      await seed(db)
    } finally {
      db.close()
    }
  })
  console.log('Fictional Canopy demo data is ready. See README.md for the demo sign-in.')
} catch (error) {
  reportFailure(error, 'Could not prepare the fictional demonstration database.')
}
