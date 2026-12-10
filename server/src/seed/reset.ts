import { reportFailure } from '../cli/error.js'
import { databasePath } from '../db/connection.js'
import { backupDirectory } from '../db/recovery.js'
import { demoMode, resetDemoFile } from './database.js'

try {
  const saved = await resetDemoFile(databasePath(), backupDirectory(), demoMode(process.argv.slice(2)))
  console.log(`Demo database reset with auto-arrivals off. Backup saved at ${saved}`)
} catch (error) {
  reportFailure(error, 'Could not reset the demo database.')
}
