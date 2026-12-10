import { lstatSync, mkdirSync, realpathSync, rmdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { OperatorError } from '../cli/error.js'

export function acquireDatabaseLock(path: string, suffix = '.lock') {
  mkdirSync(dirname(path), { mode: 0o700, recursive: true })
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new OperatorError('Set CANOPY_DB_PATH to the database file itself, without a file symlink.')
  }
  const lock = join(realpathSync(dirname(path)), basename(path) + suffix)
  try {
    mkdirSync(lock, { mode: 0o700 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    throw new OperatorError('Database is reserved by the hub or another maintenance command. Stop the hub before retrying. See docs/backup-restore.md for stale locks.')
  }
  return () => rmdirSync(lock)
}

export async function withDatabaseLock<T>(path: string, action: () => T | Promise<T>, suffix?: string) {
  const release = acquireDatabaseLock(path, suffix)
  try {
    return await action()
  } finally {
    release()
  }
}
