import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { writeTransaction } from './connection.js'

const directory = resolve('server/src/db/migrations')

export function migrationNames() {
  return readdirSync(directory).filter(name => /^\d+-.+\.sql$/.test(name)).sort()
}

export function migrate(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ) STRICT`)
  const migrations = migrationNames()
  if (migrations.length === 0) throw new Error('No database migrations found')

  for (const name of migrations) {
    writeTransaction(db, () => {
      if (db.prepare('SELECT 1 FROM schema_migrations WHERE name = ?').get(name)) return
      db.exec(readFileSync(resolve(directory, name), 'utf8'))
      db.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(name)
    })
  }
}
