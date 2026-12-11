import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createHub } from '../src/api/app.js'
import { requirePrivateAccount, setDzmPassword } from '../src/cli/account.js'
import { openDatabase } from '../src/db/connection.js'
import { acquireDatabaseLock } from '../src/db/database-lock.js'
import { migrate, migrationNames } from '../src/db/migrations.js'
import { createBackup, restoreBackup } from '../src/db/recovery.js'
import { demoCredentials } from '../src/seed/demo.js'
import { seed } from '../src/seed/seed.js'

let directory: string
let path: string
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'canopy-delivery-'))
  path = join(directory, 'canopy.sqlite')
})
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

const privatePassword = 'Fixture private password only'
const changes = ['customers', 'loads', 'assignments', 'jump_completions', 'flags', 'readiness_entries',
  'settings', 'weather_holds', 'accounts', 'staff', 'packages'] as const
const snapshot = (db: DatabaseSync) => Object.fromEntries(changes.map(table =>
  [table, db.prepare(`SELECT * FROM ${table} ORDER BY id`).all()]))

it('renders the login form under the same TSX loader as the development hub', async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
    import { createHub } from './server/src/api/app.ts'
    import { openDatabase } from './server/src/db/connection.ts'
    import { migrate } from './server/src/db/migrations.ts'
    const db = openDatabase(':memory:')
    migrate(db)
    const { app } = await createHub(db, false)
    try {
      const response = await app.inject('/login')
      console.log(response.statusCode, response.body.includes('Sign in to the hub'))
    } finally {
      await app.close()
      db.close()
    }
  `], { timeout: 5000 })
  expect(stdout.trim()).toBe('200 true')
})

it('sets up private credentials and usable base records without fictional data', async () => {
  const db = openDatabase(path)
  try {
    migrate(db)
    await expect(requirePrivateAccount(db)).rejects.toThrow('No DZM account')
    await expect(setDzmPassword(db, 'too short', true)).rejects.toThrow('14–128')
    await expect(setDzmPassword(db, demoCredentials.password, true)).rejects.toThrow('private password')
    await setDzmPassword(db, privatePassword, true)
    await expect(requirePrivateAccount(db)).resolves.toBeUndefined()
    await expect(setDzmPassword(db, privatePassword, true)).rejects.toThrow('already exists')
    for (const table of ['customers', 'loads', 'assignments', 'restrictions', 'readiness_entries']) {
      expect(db.prepare(`SELECT 1 FROM ${table}`).get()).toBeUndefined()
    }
    expect(db.prepare('SELECT name FROM staff').all()).toEqual([{ name: 'Drop Zone Manager' }])
    expect(db.prepare('SELECT price_cents FROM packages').all()).toEqual(Array.from({ length: 3 }, () => ({ price_cents: 0 })))
    expect(db.prepare('SELECT seat_capacity FROM aircraft').get()?.seat_capacity).toBe(18)
    expect(db.prepare('SELECT overweight_limit_lb FROM settings').get()?.overweight_limit_lb).toBe(220)
    expect(db.prepare('SELECT password_hash FROM accounts').get()?.password_hash).not.toBe(privatePassword)
  } finally { db.close() }
})

it('rejects the demo password in production and revokes every session when changing it', async () => {
  const db = openDatabase(path)
  migrate(db)
  await seed(db)
  const { app } = await createHub(db, false)
  try {
    await expect(requirePrivateAccount(db)).rejects.toThrow('npm run user:set-password')
    const login = (password: string) => app.inject({ method: 'POST', url: '/login', payload: { username: 'dzm', password } })
    const sessions = await Promise.all([login(demoCredentials.password), login(demoCredentials.password)])
    expect(sessions.map(result => result.statusCode)).toEqual([303, 303])
    await setDzmPassword(db, privatePassword, false)
    await expect(requirePrivateAccount(db)).resolves.toBeUndefined()
    for (const session of sessions) {
      expect((await app.inject({ url: '/api/status', cookies: { canopy_session: session.cookies[0].value } })).statusCode).toBe(401)
    }
    expect((await login(demoCredentials.password)).statusCode).toBe(401)
    expect((await login(privatePassword)).statusCode).toBe(303)
  } finally { await app.close(); db.close() }
})

it('publishes minimal health and rate limits login without exposing sensitive data in logs', async () => {
  const db = openDatabase(path)
  migrate(db)
  await seed(db)
  const { app } = await createHub(db, false)
  const secrets = ['Private Log Fixture', '720-555-0178', '487', privatePassword]
  const output: string[] = []
  const capture = (chunk: string | Uint8Array) => {
    output.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString())
    return true
  }
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(capture)
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(capture)
  try {
    app.post('/test-unexpected', request => { throw new Error(JSON.stringify({ fields: request.body, cookie: request.headers.cookie })) })
    const health = await app.inject('/health')
    expect(health.json()).toEqual({ ok: true })
    expect(health.headers['cache-control']).toBe('no-store')
    expect(health.headers['content-security-policy']).toContain("connect-src 'self'")
    expect(health.headers['permissions-policy']).toContain('camera=()')
    const login = await app.inject({ method: 'POST', url: '/login', payload: demoCredentials })
    const token = login.cookies[0].value
    const cookies = { canopy_session: token }
    expect(login.headers['set-cookie']).toContain('Max-Age=43200')
    expect(login.headers['set-cookie']).not.toContain('; Secure')
    const booking = await app.inject({ method: 'POST', url: '/api/customers', cookies, payload: {
      name: secrets[0], phone: secrets[1], jumpType: 'tandem', bookingType: 'walk_in',
      scheduledLocal: '2026-12-09T10:00', packageId: 'demo-tandem', paymentStatus: 'paid',
    } })
    expect(booking.statusCode).toBe(201)
    const saved = await app.inject({ method: 'PATCH', url: booking.headers.location + '/check-in', cookies, payload: {
      version: booking.json().version, weightLb: Number(secrets[2]), arrived: true, waiverSigned: true, paymentStatus: 'paid',
    } })
    expect(saved.statusCode).toBe(200)
    const error = await app.inject({ method: 'POST', url: '/test-unexpected', cookies, payload: secrets })
    expect(error.json()).toEqual({ code: 'INTERNAL_ERROR', message: 'The hub could not complete the request.' })
    for (let i = 0; i < 14; i++) {
      expect((await app.inject({ method: 'POST', url: '/login', payload: { username: 'dzm', password: privatePassword } })).statusCode).toBe(401)
    }
    expect((await app.inject({ method: 'POST', url: '/login', payload: demoCredentials })).statusCode).toBe(429)
    for (const secret of [...secrets, token, demoCredentials.password]) expect(output.join('')).not.toContain(secret)
  } finally {
    stdout.mockRestore()
    stderr.mockRestore()
    await app.close()
    db.close()
  }
})

it('backs up a live demo database, restores all operating records, retains changed data, and requires a new sign-in', async () => {
  const db = openDatabase(path)
  migrate(db)
  await seed(db)
  const release = acquireDatabaseLock(path)
  const { app } = await createHub(db, false)
  const login = (hub: typeof app) => hub.inject({ method: 'POST', url: '/login', payload: demoCredentials })
  const backupDirectory = join(directory, 'backups')
  const session = await login(app)
  const cookies = { canopy_session: session.cookies[0].value }
  const workload = async (hub: typeof app, sessionCookies: typeof cookies) =>
    (await hub.inject({ url: '/api/workload', cookies: sessionCookies })).json().instructors
  const beforeWorkload = await workload(app, cookies)
  expect(beforeWorkload.length).toBeGreaterThan(0)
  const before = snapshot(db)
  let file: string
  try {
    file = await createBackup(path, backupDirectory)
    await expect(restoreBackup(path, file)).rejects.toThrow('Stop the hub')
    db.exec("UPDATE customers SET name='Changed after backup'; UPDATE settings SET overweight_limit_lb=245")
  } finally { await app.close(); db.close(); release() }
  const invalid = join(directory, 'bad.sqlite')
  await writeFile(invalid, 'this is not SQLite')
  await expect(restoreBackup(path, invalid)).rejects.toThrow('left in place')
  const previous = await restoreBackup(path, file)
  const old = new DatabaseSync(previous!, { readOnly: true })
  try {
    expect(old.prepare('SELECT DISTINCT name FROM customers').all()).toEqual([{ name: 'Changed after backup' }])
    expect(old.prepare('SELECT overweight_limit_lb FROM settings').get()?.overweight_limit_lb).toBe(245)
  } finally { old.close() }
  const restored = openDatabase(path)
  const { app: returned } = await createHub(restored, false)
  try {
    expect(snapshot(restored)).toEqual(before)
    expect((await returned.inject({ url: '/api/status', cookies })).statusCode).toBe(401)
    const newSession = await login(returned)
    expect(newSession.statusCode).toBe(303)
    expect(await workload(returned, { canopy_session: newSession.cookies[0].value })).toEqual(beforeWorkload)
  } finally { await returned.close(); restored.close() }
})

it('retains an unreadable standalone original while restoring a verified snapshot', async () => {
  const db = openDatabase(path)
  migrate(db)
  await seed(db)
  db.close()
  const backup = await createBackup(path, join(directory, 'backups'))
  const invalid = Buffer.from('unreadable original')
  await writeFile(path, invalid)
  const previous = await restoreBackup(path, backup)
  expect(previous).toContain('-raw-')
  expect(await readFile(previous!)).toEqual(invalid)
  const restored = openDatabase(path)
  try {
    expect(restored.prepare('SELECT count(*) AS count FROM customers').get()?.count).toBe(13)
  } finally { restored.close() }
})

it.each([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])('migrates from schema revision %i with existing records intact', prior => {
  const db = openDatabase(path)
  try {
    db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP) STRICT')
    for (const name of migrationNames().slice(0, prior)) {
      db.exec(readFileSync(join('server/src/db/migrations', name), 'utf8'))
      db.prepare('INSERT INTO schema_migrations(name) VALUES (?)').run(name)
    }
    if (prior) db.exec("INSERT INTO staff(id,name) VALUES('legacy-actor','Legacy Staff'); INSERT INTO settings(id) VALUES ('default')")
    migrate(db)
    expect(db.prepare('SELECT name FROM schema_migrations ORDER BY name').all().map(row => row.name)).toEqual(migrationNames())
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    if (prior) expect(db.prepare("SELECT name FROM staff WHERE id='legacy-actor'").get()?.name).toBe('Legacy Staff')
  } finally { db.close() }
})
