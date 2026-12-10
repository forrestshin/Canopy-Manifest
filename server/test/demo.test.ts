import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { setDzmPassword } from '../src/cli/account.js'
import { openDatabase } from '../src/db/connection.js'
import { migrate } from '../src/db/migrations.js'
import { seed } from '../src/seed/seed.js'
import { demoMode, resetDemoFile, seedDemoFile } from '../src/seed/database.js'
import { denverDay } from '../../shared/src/denver-time.js'

let directory: string
let path: string
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'canopy-fresh-demo-'))
  path = join(directory, 'demo.sqlite')
})
afterEach(() => rm(directory, { recursive: true, force: true }))

it.each(['fresh', 'history'] as const)('seeds repeatable %s data relative to the Denver clock', async mode => {
  const db = openDatabase(path)
  try {
    migrate(db)
    const clock = new Date('2027-01-05T05:00:00Z')
    await seed(db, mode, clock)
    const schedules = () => db.prepare('SELECT id, scheduled_at FROM customers ORDER BY id').all()
    const first = schedules()
    for (const row of first) expect(denverDay(String(row.scheduled_at))).toBe(denverDay(clock))
    for (const row of db.prepare('SELECT planned_at FROM loads WHERE planned_at IS NOT NULL').all()) {
      expect(denverDay(String(row.planned_at))).toBe(denverDay(clock))
    }
    expect(first).toHaveLength(13)
    await seed(db, mode, clock)
    expect(schedules()).toEqual(first)
    if (mode === 'history') {
      expect(db.prepare('SELECT count(*) AS n FROM loads').get()?.n).toBe(4)
      expect(db.prepare('SELECT 1 FROM jump_completions').get()).toBeDefined()
      expect(db.prepare('SELECT 1 FROM readiness_entries').get()).toBeDefined()
    } else {
      expect(db.prepare('SELECT state, planned_at FROM loads ORDER BY sequence').all())
        .toEqual(Array.from({ length: 2 }, () => ({ state: 'created', planned_at: null })))
      for (const table of ['assignments', 'jump_completions', 'readiness_entries']) {
        expect(db.prepare(`SELECT 1 FROM ${table}`).get()).toBeUndefined()
      }
      expect(db.prepare('SELECT active FROM weather_holds').get()?.active).toBe(0)
      expect(db.prepare("SELECT count(*) AS n FROM customers WHERE weight_lb > 220").get()?.n).toBe(1)
      expect(db.prepare("SELECT count(*) AS n FROM customers WHERE package_id='demo-standard'").get()?.n).toBeGreaterThan(0)
    }
  } finally { db.close() }
})

it('backs up the marked demo before creating a fresh day and rejects a profile switch by seeding', async () => {
  expect(demoMode([])).toBe('fresh')
  expect(demoMode(['--with-history'])).toBe('history')
  expect(() => demoMode(['--unexpected'])).toThrow()
  await seedDemoFile(path, 'history', false)
  await seedDemoFile(path, 'history', false)
  await expect(seedDemoFile(path, 'fresh', false)).rejects.toThrow('demo:reset')
  const backupPath = await resetDemoFile(path, directory, 'fresh', false)
  expect(backupPath).toMatch(/canopy-\d{4}-\d{2}-\d{2}T/)
  const old = new DatabaseSync(backupPath, { readOnly: true })
  const fresh = new DatabaseSync(path, { readOnly: true })
  try {
    expect(old.prepare('SELECT count(*) AS n FROM jump_completions').get()?.n).toBeGreaterThan(0)
    expect(fresh.prepare('SELECT count(*) AS n FROM jump_completions').get()?.n).toBe(0)
    expect(fresh.prepare('SELECT count(*) AS n FROM loads').get()?.n).toBe(2)
    expect(fresh.prepare('SELECT mode FROM demo_dataset').get()?.mode).toBe('fresh')
  } finally { old.close(); fresh.close() }
})

it.each(['private', 'unmarked', 'production', 'converted'] as const)('refuses a %s reset and leaves the file intact', async kind => {
  if (kind === 'production' || kind === 'converted') await seedDemoFile(path, 'fresh', false)
  if (kind !== 'production') {
    const db = openDatabase(path)
    migrate(db)
    if (kind === 'unmarked') await seed(db, 'bookings')
    else await setDzmPassword(db, 'Private fixture password', kind === 'private')
    db.close()
  }
  const before = await readFile(path)
  await expect(resetDemoFile(path, directory, 'fresh', kind === 'production')).rejects.toThrow(/production|unmarked/)
  expect(await readFile(path)).toEqual(before)
  expect((await readdir(directory)).filter(name => name.startsWith('canopy-'))).toEqual([])
})

it.each(['unmarked', 'production'] as const)('dev:fresh refuses a %s database without changing its bytes or creating a backup', async kind => {
  if (kind === 'production') await seedDemoFile(path, 'fresh', false)
  else {
    const db = openDatabase(path)
    try { migrate(db); await seed(db, 'bookings') } finally { db.close() }
  }
  const before = await readFile(path)
  const entries = await readdir(directory)
  const npm = process.env.npm_execpath
  const args = npm ? [npm, 'run', 'dev:fresh'] : ['--import', 'tsx', 'server/src/dev.ts', '--fresh-demo']
  await expect(promisify(execFile)(process.execPath, args, {
    env: { ...process.env, NODE_ENV: kind === 'production' ? 'production' : 'development',
      CANOPY_DB_PATH: path, CANOPY_BACKUP_DIR: join(directory, 'backups') },
    timeout: 5000,
  })).rejects.toMatchObject({ code: 1, stderr: kind === 'production'
    ? expect.stringContaining('disabled in production mode') : expect.stringContaining('unmarked databases') })
  expect(await readFile(path)).toEqual(before)
  expect(await readdir(directory)).toEqual(entries)
}, 10_000)

it('creates a fresh marked demo when the requested file is absent', async () => {
  const directoryBefore = await readdir(directory)
  expect(directoryBefore).toEqual([])
  await expect(resetDemoFile(path, join(directory, 'backups'), 'fresh', true, { createIfMissing: true }))
    .rejects.toThrow('production')
  expect(await readdir(directory)).toEqual([])
  expect(await resetDemoFile(path, join(directory, 'backups'), 'fresh', false, { createIfMissing: true })).toBeUndefined()
  expect(await readdir(directory)).toEqual(['demo.sqlite'])
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    expect(db.prepare("SELECT mode FROM demo_dataset WHERE id='demo'").get()?.mode).toBe('fresh')
    expect(db.prepare('SELECT count(*) AS n FROM loads').get()?.n).toBe(2)
  } finally { db.close() }
})
