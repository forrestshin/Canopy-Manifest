import { resolve } from 'node:path'
import { databasePath } from '../db/connection.js'
import { backupDirectory, createBackup, restoreBackup } from '../db/recovery.js'
import { OperatorError, reportFailure } from './error.js'

try {
  const [action, file, ...extra] = process.argv.slice(2)
  if (action === 'backup' && !file) {
    console.log('Backup created at', await createBackup(databasePath(), backupDirectory()))
  } else if (action === 'restore' && file && !extra.length) {
    const previous = await restoreBackup(databasePath(), resolve(file))
    console.log('Database restored. Start the hub and sign in with the credentials from the backup.')
    if (previous) console.log('Previous database retained at', previous)
  } else {
    throw new OperatorError('Run npm run backup or npm run restore -- <backup-file>.')
  }
} catch (error) {
  reportFailure(error, 'Could not complete database recovery. Check the database and backup folder permissions and available space.')
}
