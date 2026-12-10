import { randomUUID } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { OperatorError } from '../cli/error.js'
import { withDatabaseLock } from './database-lock.js'
import { migrate, migrationNames } from './migrations.js'

export function backupDirectory() {
  return resolve(process.env.CANOPY_BACKUP_DIR ?? 'data/backups')
}

function name(prefix: string) {
  return `${prefix}-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}.sqlite`
}

function validate(db: DatabaseSync) {
  const check = db.prepare('PRAGMA integrity_check').all()
  const applied = db.prepare('SELECT name FROM schema_migrations ORDER BY name').all()
  const known = migrationNames()
  if (check.length !== 1 || check[0].integrity_check !== 'ok'
    || db.prepare('PRAGMA foreign_key_check').get()
    || !applied.length || applied.some((file, index) => file.name !== known[index])) {
    throw new Error('Invalid Canopy snapshot')
  }
  for (const table of ['accounts', 'sessions', 'customers', 'loads', 'assignments', 'jump_completions',
    'flags', 'readiness_entries', 'settings']) {
    db.prepare(`SELECT 1 FROM ${table} LIMIT 0`).all()
  }
}

async function copySnapshot(source: string, target: string, readOnly: boolean) {
  if (!statSync(source).isFile()) throw new Error('Not a database file')
  const db = new DatabaseSync(source, { readOnly, timeout: 5000 })
  try {
    await backup(db, target)
  } finally {
    db.close()
  }
  chmodSync(target, 0o600)
}

export function createBackup(path: string, directory: string) {
  return withDatabaseLock(path, () => writeSnapshot(path, directory, 'canopy'), '.backup.lock')
}

export function settleSidecars(path: string) {
  const current = new DatabaseSync(path, { timeout: 5000 })
  try {
    const checkpoint = current.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()
    if (checkpoint?.busy) throw new OperatorError('Stop all programs using the Canopy database and retry.')
    current.exec('PRAGMA journal_mode=DELETE')
  } finally { current.close() }
  if (['-wal', '-shm', '-journal'].some(suffix => existsSync(path + suffix))) {
    throw new OperatorError('SQLite sidecar files remain. Close every program using the database before retrying.')
  }
}

async function writeSnapshot(path: string, directory: string, prefix: string) {
  mkdirSync(directory, { mode: 0o700, recursive: true })
  const staging = mkdtempSync(join(directory, '.backup-'))
  const temp = join(staging, 'snapshot.sqlite')
  const destination = join(directory, name(prefix))
  try {
    await copySnapshot(path, temp, false)
    const db = new DatabaseSync(temp)
    try {
      validate(db)
      db.exec('PRAGMA journal_mode=DELETE')
    } finally { db.close() }
    renameSync(temp, destination)
    return destination
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

export async function restoreBackup(path: string, source: string) {
  return withDatabaseLock(path, () => withDatabaseLock(path, async () => {
    if (!existsSync(source) || source === path || (existsSync(path) && statSync(source).ino === statSync(path).ino
      && statSync(source).dev === statSync(path).dev) || ['-wal', '-shm', '-journal'].some(suffix => existsSync(source + suffix))) {
      throw new OperatorError('Choose a standalone Canopy backup file created by npm run backup.')
    }
    const staging = mkdtempSync(join(dirname(path), '.restore-'))
    const temp = join(staging, 'restore.sqlite')
    try {
      try {
        await copySnapshot(source, temp, true)
        const candidate = new DatabaseSync(temp)
        try {
          validate(candidate)
          migrate(candidate)
          candidate.exec('DELETE FROM sessions')
          validate(candidate)
          candidate.exec('PRAGMA journal_mode=DELETE')
        } finally { candidate.close() }
      } catch {
        throw new OperatorError('This file is not a valid compatible Canopy backup. The current database was left in place.')
      }

      let previous: string | undefined
      if (existsSync(path)) {
        // Recover a previous crash's WAL before taking the retained snapshot.
        try {
          settleSidecars(path)
          previous = await writeSnapshot(path, dirname(path), 'canopy-before-restore')
        } catch (error) {
          if (error instanceof OperatorError || ['-wal', '-shm', '-journal'].some(suffix => existsSync(path + suffix))) throw error
          // Retain an unreadable standalone database byte-for-byte for later inspection.
          const raw = join(staging, 'previous.sqlite')
          copyFileSync(path, raw)
          chmodSync(raw, 0o600)
          previous = join(dirname(path), name('canopy-before-restore-raw'))
          renameSync(raw, previous)
        }
      }
      if (['-wal', '-shm', '-journal'].some(suffix => existsSync(path + suffix))) {
        throw new OperatorError('SQLite sidecar files remain. Close every program using the database before restoring.')
      }
      renameSync(temp, path)
      return previous
    } finally {
      rmSync(staging, { recursive: true, force: true })
    }
  }, '.backup.lock'))
}
