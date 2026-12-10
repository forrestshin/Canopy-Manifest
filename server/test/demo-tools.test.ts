import { expect, it, vi } from 'vitest'
import { createHub } from '../src/api/app.js'
import { seededRandom } from '../src/api/demo-tools.js'
import { openDatabase } from '../src/db/connection.js'
import { migrate } from '../src/db/migrations.js'
import { seed } from '../src/seed/seed.js'
import { demoCredentials } from '../src/seed/demo.js'
import { denverDay } from '../../shared/src/denver-time.js'

it.each([{ mode: 'fresh', production: true }, { mode: 'bookings', production: false }] as const)(
  'hides and rejects demo tools with $mode and production=$production', async ({ mode, production }) => {
    const db = openDatabase(':memory:')
    migrate(db)
    await seed(db, mode)
    const { app } = await createHub(db, false, [], { production, demoAutoArrivalsMinutes: 4 })
    try {
      const login = await app.inject({ method: 'POST', url: '/login', payload: demoCredentials })
      const cookies = { canopy_session: login.cookies[0].value }
      expect(db.prepare("SELECT 1 FROM audit_events WHERE action='demo_auto_arrivals_changed'").get()).toBeUndefined()
      expect((await app.inject({ url: '/api/admin', cookies })).json().demoTools).toBe(false)
      expect((await app.inject({ url: '/api/admin/demo-tools', cookies })).statusCode).toBe(404)
      expect((await app.inject({ method: 'POST', url: '/api/admin/demo-tools/arrivals', payload: { count: 1 }, cookies })).statusCode).toBe(404)
      expect((await app.inject({ method: 'PATCH', url: '/api/admin/demo-tools/auto', payload: { enabled: true, minutes: 2 }, cookies })).statusCode).toBe(404)
    } finally { await app.close(); db.close() }
  },
)

it('adds unique unassigned arrivals on the Denver day and stops the audited timer', async () => {
  const db = openDatabase(':memory:')
  migrate(db)
  await seed(db, 'fresh')
  const { app } = await createHub(db, false, [], { demoRandom: seededRandom(42) })
  try {
    const url = '/api/admin/demo-tools'
    expect((await app.inject({ method: 'POST', url: url + '/arrivals', payload: { count: 1 } })).statusCode).toBe(401)
    const login = await app.inject({ method: 'POST', url: '/login', payload: demoCredentials })
    const cookies = { canopy_session: login.cookies[0].value }
    const add = (count: number) => app.inject({ method: 'POST', url: url + '/arrivals', payload: { count }, cookies })
    const auto = (enabled: boolean) => app.inject({ method: 'PATCH', url: url + '/auto', payload: { enabled, minutes: 2 }, cookies })
    expect((await app.inject({ url, cookies })).json().enabled).toBe(false)
    expect((await add(21)).statusCode).toBe(400)
    for (let run = 0; run < 3; run++) expect((await add(20)).json().count).toBe(20)
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    expect((await auto(true)).json().enabled).toBe(true)
    vi.advanceTimersByTime(120000)
    expect((await auto(false)).json().enabled).toBe(false)
    vi.advanceTimersByTime(120000)
    const customers = db.prepare('SELECT name,scheduled_at FROM customers').all()
    expect(customers).toHaveLength(74)
    expect(new Set(customers.map(row => row.name)).size).toBe(74)
    expect(customers.every(row => denverDay(String(row.scheduled_at)) === denverDay(new Date()))).toBe(true)
    expect(db.prepare('SELECT 1 FROM assignments').get()).toBeUndefined()
    expect(db.prepare("SELECT count(*) AS n FROM audit_events WHERE json_extract(after_summary,'$.demoTools')=1").get()?.n).toBe(6)
    db.exec("INSERT INTO staff_roles(id,staff_id,role) VALUES('demo-extra','demo-dzm','pilot'); UPDATE accounts SET role='pilot'")
    expect((await add(1)).statusCode).toBe(403)
  } finally { await app.close(); vi.useRealTimers(); db.close() }
})

it('starts the configured timer on a marked demo and lets the DZM stop it for this run', async () => {
  const db = openDatabase(':memory:')
  migrate(db)
  await seed(db, 'fresh')
  const { app } = await createHub(db, false, [], { demoAutoArrivalsMinutes: 4, demoRandom: seededRandom(123) })
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  try {
    const login = await app.inject({ method: 'POST', url: '/login', payload: demoCredentials })
    const cookies = { canopy_session: login.cookies[0].value }
    const url = '/api/admin/demo-tools'
    const read = async () => (await app.inject({ url, cookies })).json()
    const count = () => db.prepare('SELECT count(*) AS n FROM customers').get()?.n
    expect(await read()).toEqual({ enabled: true, minutes: 4 })
    expect(count()).toBe(13)
    vi.advanceTimersByTime(4 * 60000)
    expect(count()).toBe(14)
    expect((await app.inject({ method: 'PATCH', url: url + '/auto', cookies, payload: { enabled: false, minutes: 4 } })).json())
      .toEqual({ enabled: false, minutes: 4 })
    vi.advanceTimersByTime(4 * 60000)
    expect(await read()).toEqual({ enabled: false, minutes: 4 })
    expect(count()).toBe(14)
  } finally { await app.close(); vi.useRealTimers(); db.close() }
})
