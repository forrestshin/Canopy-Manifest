import { linkSync, lstatSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { verifiesPassword } from '../api/auth.js'
import { OperatorError } from '../cli/error.js'
import { openDatabase } from '../db/connection.js'
import { withDatabaseLock } from '../db/database-lock.js'
import { migrate } from '../db/migrations.js'
import { createBackup, settleSidecars } from '../db/recovery.js'
import { demoCredentials } from './demo.js'
import { seed } from './seed.js'

export type DemoMode = 'fresh' | 'history'
const notDemo = 'Choose a marked demo database using CANOPY_DB_PATH. Private and unmarked databases are ineligible. To create a fresh demo, set CANOPY_DB_PATH to an unused file and run npm run dev:fresh.'
const occupiedTables = ['accounts', 'staff', 'customers', 'packages', 'aircraft', 'settings', 'audit_events'] as const

export function demoMode(args: string[]): DemoMode {
  if (!args.length) return 'fresh'
  if (args.length === 1 && args[0] === '--with-history') return 'history'
  throw new OperatorError('Use --with-history to select the history-rich demo.')
}

function requireDevelopment(production: boolean) {
  if (production) throw new OperatorError('Demo commands are disabled in production mode.')
}

function marker(db: DatabaseSync) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='demo_dataset'").get()) return undefined
  return db.prepare("SELECT mode FROM demo_dataset WHERE id='demo'").get()?.mode as DemoMode | undefined
}

async function requireDemo(db: DatabaseSync) {
  const mode = marker(db)
  if (!mode) throw new OperatorError(notDemo)
  const accounts = db.prepare('SELECT id,username,password_hash FROM accounts').all()
  if (accounts.length !== 1 || accounts[0].id !== 'demo-account' || accounts[0].username !== demoCredentials.username
    || !await verifiesPassword(demoCredentials.password, String(accounts[0].password_hash))) {
    throw new OperatorError(notDemo)
  }
  return mode
}

function openReadOnly(path: string, standaloneOnly = false) {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) throw new OperatorError(notDemo)
  if (!standaloneOnly) return new DatabaseSync(path, { readOnly: true, timeout: 5000 })

  // Ordinary read-only WAL opens can create SQLite sidecars. Immutable inspection
  // avoids touching the target, but cannot be trusted to inspect pending changes.
  const wal = lstatSync(path + '-wal', { throwIfNoEntry: false })
  if ((wal && (!wal.isFile() || wal.size > 0)) || lstatSync(path + '-journal', { throwIfNoEntry: false })) {
    throw new OperatorError('Stop the hub cleanly before using dev:fresh. Pending SQLite changes were left in place.')
  }
  const uri = pathToFileURL(path)
  uri.searchParams.set('immutable', '1')
  return new DatabaseSync(uri.href, { readOnly: true })
}

// Call under the database lock before opening the hub's writable connection.
export async function requireDemoFile(path: string, standaloneOnly = true) {
  const db = openReadOnly(path, standaloneOnly)
  try { return await requireDemo(db) } finally { db.close() }
}

export async function seedDemoFile(path: string, mode: DemoMode, production = process.env.NODE_ENV === 'production') {
  requireDevelopment(production)
  return withDatabaseLock(path, async () => {
    if (lstatSync(path, { throwIfNoEntry: false })) {
      const existing = openReadOnly(path)
      try {
        if (marker(existing)) {
          const previous = await requireDemo(existing)
          if (previous !== mode) throw new OperatorError('Use npm run demo:reset to switch between fresh and history-rich demo data.')
        } else {
          const tables = new Set(existing.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row => row.name))
          if (occupiedTables.some(table => tables.has(table) && existing.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get())) {
            throw new OperatorError('Set CANOPY_DB_PATH to a new demo file. Existing unmarked records were left in place.')
          }
        }
      } finally { existing.close() }
    }
    const db = openDatabase(path)
    try {
      migrate(db)
      await seed(db, mode, new Date(), { includeGroups: true })
    } finally { db.close() }
  })
}

export function resetDemoFile(path: string, backupDir: string, mode: DemoMode, production?: boolean): Promise<string>
export function resetDemoFile(path: string, backupDir: string, mode: DemoMode, production: boolean, options: { createIfMissing: true }): Promise<string | undefined>
export async function resetDemoFile(
  path: string, backupDir: string, mode: DemoMode, production = process.env.NODE_ENV === 'production',
  { createIfMissing = false } = {},
) {
  requireDevelopment(production)
  return withDatabaseLock(path, async () => {
    const initial = lstatSync(path, { throwIfNoEntry: false })
    if (initial || !createIfMissing) await requireDemoFile(path, createIfMissing)
    const saved = initial ? await createBackup(path, backupDir) : undefined
    const stage = mkdtempSync(join(dirname(path), '.demo-reset-'))
    try {
      const replacement = join(stage, 'demo.sqlite')
      const db = openDatabase(replacement)
      try {
        migrate(db)
        await seed(db, mode, new Date(), { includeGroups: true })
      } finally { db.close() }
      settleSidecars(replacement)
      await withDatabaseLock(path, () => {
        if (!initial) {
          if (['-journal', '-wal', '-shm'].some(suffix => lstatSync(path + suffix, { throwIfNoEntry: false }))) {
            throw new OperatorError('SQLite sidecar files exist without the demo database. Choose a new demo path.')
          }
          try { linkSync(replacement, path) } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
              throw new OperatorError('A database appeared at the demo path. It was left in place.')
            }
            throw error
          }
          return
        }
        const current = lstatSync(path)
        if (!current.isFile() || current.dev !== initial.dev || current.ino !== initial.ino) {
          throw new OperatorError('The database file changed during reset. The backup is available for review.')
        }
        settleSidecars(path)
        renameSync(replacement, path)
      }, '.backup.lock')
      return saved
    } finally { rmSync(stage, { recursive: true, force: true }) }
  })
}
