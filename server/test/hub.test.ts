import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHub } from '../src/api/app.js'
import { createChangeWriter, requireVersion } from '../src/db/changes.js'
import { openDatabase } from '../src/db/connection.js'
import { migrate } from '../src/db/migrations.js'
import { demoCredentials } from '../src/seed/demo.js'
import { seed } from '../src/seed/seed.js'

let db: DatabaseSync
let app: FastifyInstance
let commitChange: Awaited<ReturnType<typeof createHub>>['commitChange']

beforeEach(async () => {
  db = openDatabase(':memory:')
  migrate(db)
  await seed(db)
  const hub = await createHub(db, false)
  app = hub.app
  commitChange = hub.commitChange
})

afterEach(async () => {
  await app?.close()
  db?.close()
})

async function signIn() {
  const response = await app.inject({
    method: 'POST', url: '/login',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams(demoCredentials).toString(),
  })
  expect(response.statusCode).toBe(303)
  expect(response.headers.location).toBe('/')
  expect(response.headers['set-cookie']).toContain('HttpOnly')
  expect(response.headers['set-cookie']).toContain('SameSite=Strict')
  return { canopy_session: response.cookies[0].value }
}

describe('hub authentication and permissions', () => {
  it('leaves login public and demands authentication for protected and unknown routes', async () => {
    expect((await app.inject('/login')).statusCode).toBe(200)
    for (const url of ['/api/status', '/api/events', '/assets/bundle.js', '/unknown']) {
      expect((await app.inject(url)).statusCode).toBe(401)
    }
    expect((await app.inject({ method: 'POST', url: '/logout' })).statusCode).toBe(401)
  })

  it('rejects invalid login fields, wrong passwords, and cross-origin posts', async () => {
    const post = { method: 'POST', url: '/login' } as const
    expect((await app.inject({ ...post, payload: { username: 'dzm' } })).statusCode).toBe(400)
    const wrong = await app.inject({ ...post, payload: { username: 'dzm', password: 'wrong' } })
    expect(wrong.statusCode).toBe(401)
    expect(wrong.headers['set-cookie']).toBeUndefined()
    expect(wrong.body).not.toContain(demoCredentials.password)
    expect((await app.inject({
      ...post, headers: { origin: 'https://outside.example' }, payload: demoCredentials,
    })).statusCode).toBe(403)
  })

  it('signs in a DZM, stores only a token digest, and invalidates the signed-out token', async () => {
    const cookies = await signIn()
    const row = db.prepare('SELECT token_hash FROM sessions').get()
    expect(row?.token_hash).not.toBe(cookies.canopy_session)
    const status = await app.inject({ url: '/api/status', cookies })
    expect(status.statusCode).toBe(200)
    expect(status.json().weatherHold.active).toBe(false)
    expect((await app.inject({
      method: 'POST', url: '/logout', cookies, headers: { origin: 'https://outside.example' },
    })).statusCode).toBe(403)
    expect((await app.inject({ method: 'POST', url: '/logout', cookies })).statusCode).toBe(303)
    expect((await app.inject({ url: '/api/status', cookies })).statusCode).toBe(401)
  })

  it('checks explicit route permissions and immediately refuses disabled or expired accounts', async () => {
    app.get('/pilot-example', { config: { permissions: ['pilot'] } }, () => 'protected')
    const cookies = await signIn()
    expect((await app.inject({ url: '/pilot-example', cookies })).statusCode).toBe(403)
    db.exec("UPDATE accounts SET enabled = 0 WHERE id = 'demo-account'")
    expect((await app.inject({ url: '/api/status', cookies })).statusCode).toBe(401)
    db.exec("UPDATE accounts SET enabled = 1 WHERE id = 'demo-account'; UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z'")
    expect((await app.inject({ url: '/api/status', cookies })).statusCode).toBe(401)
  })

  it('refuses sign-in and protected access even if a non-DZM account exists', async () => {
    const cookies = await signIn()
    db.exec(`
      INSERT INTO staff_roles (id, staff_id, role) VALUES ('pilot-role', 'demo-dzm', 'pilot');
      UPDATE accounts SET role = 'pilot' WHERE id = 'demo-account';
    `)
    expect((await app.inject({ url: '/api/status', cookies })).statusCode).toBe(403)
    expect((await app.inject({ method: 'POST', url: '/login', payload: demoCredentials })).statusCode).toBe(401)
  })
})

describe('transactional changes', () => {
  const capacity = () => db.prepare("SELECT seat_capacity, version FROM aircraft WHERE id = 'demo-aircraft'").get() as {
    seat_capacity: number
    version: number
  }

  it('returns a conflict and leaves data and audit history unchanged on a stale write', async () => {
    app.patch<{ Body: { version: number } }>('/test/change', {
      schema: { body: { type: 'object', required: ['version'], properties: { version: { type: 'integer', minimum: 1 } } } },
    }, request => commitChange(request.session!.staffId, now => {
      const before = capacity()
      requireVersion(before, request.body.version)
      db.prepare("UPDATE aircraft SET seat_capacity = 20, version = version + 1, updated_at = ? WHERE id = 'demo-aircraft'").run(now)
      return { action: 'updated', topic: 'aircraft', entityId: 'demo-aircraft', before, after: capacity(), result: capacity() }
    }))
    const cookies = await signIn()
    const update = () => app.inject({ method: 'PATCH', url: '/test/change', cookies, payload: { version: 1 } })
    expect((await update()).json()).toEqual({ seat_capacity: 20, version: 2 })
    const conflict = await update()
    expect(conflict.statusCode).toBe(409)
    expect(conflict.json()).toMatchObject({ code: 'VERSION_CONFLICT', currentVersion: 2, message: expect.stringContaining('Refresh') })
    expect(capacity()).toEqual({ seat_capacity: 20, version: 2 })
    expect(db.prepare('SELECT COUNT(*) AS count FROM audit_events').get()?.count).toBe(1)
  })

  it('persists audit and data together and publishes after commit only', () => {
    const publish = vi.fn(() => {
      expect(db.isTransaction).toBe(false)
      expect(db.prepare('SELECT COUNT(*) AS count FROM audit_events').get()?.count).toBe(1)
    })
    const commit = createChangeWriter(db, publish)
    const write = (now: string) => {
      db.prepare("UPDATE aircraft SET seat_capacity = 19, version = version + 1, updated_at = ? WHERE id = 'demo-aircraft'").run(now)
      return { action: 'updated', topic: 'aircraft', entityId: 'demo-aircraft', before: { seat_capacity: 18 }, after: { seat_capacity: 19 }, result: capacity() } as const
    }
    expect(() => commit('missing-actor', write)).toThrow(/FOREIGN KEY/)
    expect(capacity()).toEqual({ seat_capacity: 18, version: 1 })
    expect(db.prepare('SELECT COUNT(*) AS count FROM audit_events').get()?.count).toBe(0)
    expect(publish).not.toHaveBeenCalled()

    expect(commit('demo-dzm', write)).toEqual({ seat_capacity: 19, version: 2 })
    expect(publish).toHaveBeenCalledExactlyOnceWith('aircraft')
    expect(db.prepare('SELECT * FROM audit_events').get()).toMatchObject({
      actor_id: 'demo-dzm', entity_id: 'demo-aircraft', entity: 'aircraft', action: 'updated',
      before_summary: '{"seat_capacity":18}', after_summary: '{"seat_capacity":19}',
      occurred_at: expect.stringMatching(/T.*Z$/),
    })
  })
})
