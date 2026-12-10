import { reportFailure } from '../cli/error.js'
import { databasePath, openDatabase } from './connection.js'
import { withDatabaseLock } from './database-lock.js'
import { migrate } from './migrations.js'

try {
  await withDatabaseLock(databasePath(), () => {
    const db = openDatabase()
    try { migrate(db) } finally { db.close() }
  })
  console.log('Database migrations are current.')
} catch (error) {
  reportFailure(error, 'Could not migrate the Canopy database. Check its location and permissions.')
}
