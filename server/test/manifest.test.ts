import { readFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance, HTTPMethods } from 'fastify'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { BlockType, LoadState, ManifestLoad, ManifestView } from '../../shared/src/manifest.js'
import { createHub } from '../src/api/app.js'
import { openDatabase } from '../src/db/connection.js'
import { migrate, migrationNames } from '../src/db/migrations.js'
import { ManifestError, schedulingConflict } from '../src/domain/manifest.js'
import { demoCredentials } from '../src/seed/demo.js'
import { seed } from '../src/seed/seed.js'

const root = '/api/manifest'
let db: DatabaseSync
let app: FastifyInstance
let cookies: { canopy_session: string }
let blockBoarding: boolean

beforeEach(async () => {
  db = openDatabase(':memory:')
  migrate(db)
  await seed(db, 'bookings')
  blockBoarding = false
  app = (await createHub(db, false, [(_load, next) => {
    if (blockBoarding && next === 'boarding') throw new ManifestError(409, 'TEST_GUARD', 'Boarding stopped by test guard.')
  }])).app
  const auth = await app.inject({ method: 'POST', url: '/login', payload: demoCredentials })
  expect(auth.statusCode).toBe(303)
  cookies = { canopy_session: auth.cookies[0].value }
})

afterEach(async () => {
  await app?.close()
  db?.close()
})

function request(method: HTTPMethods, url: string, payload?: object) {
  return app.inject({ method, url: root + url, cookies, payload })
}

async function create(time = '10:00') {
  const response = await request('POST', '/loads', { aircraftId: 'demo-aircraft', plannedLocal: `2026-12-05T${time}` })
  expect(response.statusCode).toBe(201)
  return response.json<ManifestLoad>()
}

async function board() {
  return (await request('GET', '')).json<ManifestView>()
}

async function view(id: string) {
  return (await board()).loads.find(load => load.id === id)!
}

async function assign(load: ManifestLoad, personId: string, blockType: BlockType, parentId: string | null = null) {
  return request('POST', `/loads/${load.id}/assignments`, { version: load.version, personId, blockType, parentId })
}

async function add(load: ManifestLoad, personId: string, blockType: BlockType, parentId: string | null = null) {
  const response = await assign(await view(load.id), personId, blockType, parentId)
  expect(response.statusCode, response.body).toBe(201)
  return response.json<{ id: string }>().id
}

function transition(load: ManifestLoad, state: LoadState, reason?: string) {
  return request('POST', `/loads/${load.id}/transition`, { version: load.version, state, ...(reason === undefined ? {} : { reason }) })
}

async function advance(load: ManifestLoad, states: LoadState[]) {
  for (const state of states) {
    const result = await transition(await view(load.id), state, state === 'delayed' ? 'Timing adjustment' : undefined)
    expect(result.statusCode, result.body).toBe(200)
  }
  return view(load.id)
}

async function tray() {
  const response = await app.inject({ url: '/api/tray', cookies })
  return response.json().people.map((person: { id: string }) => person.id)
}

it('requires a DZM session on every manifest route', async () => {
  const routes: [HTTPMethods, string][] = [
    ['GET', ''], ['POST', '/loads'], ['PATCH', '/duration'], ['PATCH', '/loads/x/plan'],
    ['POST', '/aircraft/x/load-order'], ['POST', '/loads/x/transition'], ['GET', '/loads/x/candidates?blockType=instructor'],
    ['POST', '/loads/x/assignments'], ['POST', '/assignments/x/remove'], ['POST', '/assignments/x/move'], ['POST', '/assignments/x/void'],
  ]
  for (const [method, url] of routes) expect((await app.inject({ method, url: root + url })).statusCode).toBe(401)
  db.exec(`
    INSERT INTO staff_roles (id, staff_id, role) VALUES ('pilot-test', 'demo-dzm', 'pilot');
    UPDATE accounts SET role = 'pilot' WHERE id = 'demo-account';
  `)
  for (const [method, url] of routes) expect((await request(method, url)).statusCode).toBe(403)
})

it('permits exactly 18 seats and declines the 19th without changing the load', async () => {
  const load = await create()
  const insert = db.prepare(`
    INSERT INTO customers (id, name, phone, jump_type, booking_type, scheduled_at,
      weight_lb, weighed_at, arrival_status, waiver_signed, payment_status)
    VALUES (?, 'Demo AFF', '303-555-0189', 'aff', 'walk_in', '2026-12-05T16:00:00.000Z',
      150, '2026-12-05T16:00:00.000Z', 'arrived', 1, 'paid')
  `)
  for (let index = 1; index <= 19; index += 1) insert.run(`capacity-${index}`)
  for (let index = 1; index <= 18; index += 1) await add(load, `capacity-${index}`, 'aff')
  const full = await view(load.id)
  expect(full.assignments).toHaveLength(18)
  const rejected = await assign(full, 'capacity-19', 'aff')
  expect(rejected.statusCode).toBe(409)
  expect(rejected.json()).toMatchObject({ code: 'LOAD_FULL', message: expect.stringContaining('18-seat') })
  expect(await view(load.id)).toEqual(full)
})

it('enforces correct block types, a same-load instructor parent, and one tandem child', async () => {
  const first = await create()
  const second = await create('11:00')
  const instructor = await add(first, 'demo-instructor-1', 'instructor')
  const attempts = [
    [first, 'demo-customer-2', 'tandem_passenger', null, 'INVALID_NESTING'],
    [second, 'demo-customer-2', 'tandem_passenger', instructor, 'INVALID_NESTING'],
    [first, 'demo-customer-4', 'tandem_passenger', instructor, 'WRONG_BLOCK_TYPE'],
    [first, 'demo-customer-5', 'fun_jumper', null, 'WRONG_BLOCK_TYPE'],
    [first, 'demo-customer-2', 'aff', null, 'WRONG_BLOCK_TYPE'],
    [first, 'demo-instructor-2', 'media_flyer', null, 'WRONG_BLOCK_TYPE'],
    [first, 'demo-media-1', 'media_flyer', instructor, 'INVALID_NESTING'],
  ] as const
  for (const [load, person, type, parent, code] of attempts) {
    const result = await assign(await view(load.id), person, type, parent)
    expect(result.statusCode).toBe(409)
    expect(result.json().code).toBe(code)
  }
  await add(first, 'demo-customer-2', 'tandem_passenger', instructor)
  const extra = await assign(await view(first.id), 'demo-customer-3', 'tandem_passenger', instructor)
  expect(extra.json().code).toBe('TANDEM_SLOT_TAKEN')
})

it('rechecks tray eligibility and staff availability inside the assignment transaction', async () => {
  const load = await create()
  expect(await tray()).toContain('demo-customer-5')
  expect(await tray()).toContain('demo-instructor-1')
  db.exec(`
    UPDATE customers SET waiver_signed = 0 WHERE id = 'demo-customer-5';
    UPDATE staff SET availability = 'on_break' WHERE id = 'demo-instructor-1';
  `)
  const customer = await assign(load, 'demo-customer-5', 'aff')
  expect(customer.json()).toMatchObject({ code: 'CUSTOMER_NOT_READY', message: expect.stringContaining('Signed waiver') })
  const staff = await assign(load, 'demo-instructor-1', 'instructor')
  expect(staff.json().code).toBe('STAFF_UNAVAILABLE')
  expect((await view(load.id)).assignments).toEqual([])
})

it('rejects a duplicate active person and stale load versions', async () => {
  const first = await create()
  const second = await create('11:00')
  await add(first, 'demo-instructor-1', 'instructor')
  expect((await assign(second, 'demo-instructor-1', 'instructor')).json().code).toBe('PERSON_ALREADY_ASSIGNED')
  const stale = await assign(first, 'demo-media-1', 'media_flyer')
  expect(stale.statusCode).toBe(409)
  expect(stale.json()).toMatchObject({ code: 'VERSION_CONFLICT', message: expect.stringContaining('Refresh') })
  expect((await view(first.id)).assignments).toHaveLength(1)
})

it('checks completed schedule windows and validates planned time and duration changes', async () => {
  const first = await create('10:00')
  const overlap = await create('10:29')
  const adjacent = await create('10:30')
  await add(first, 'demo-instructor-1', 'instructor')
  await advance(first, ['boarding', 'airborne', 'landed', 'completed'])
  const rejected = await assign(overlap, 'demo-instructor-1', 'instructor')
  expect(rejected.json()).toMatchObject({ code: 'INSTRUCTOR_OVERLAP', message: expect.stringContaining('30-minute') })
  await add(adjacent, 'demo-instructor-1', 'instructor')
  const current = await view(adjacent.id)
  const badPlan = await request('PATCH', `/loads/${adjacent.id}/plan`, { plannedLocal: '2026-12-05T10:15', version: current.version })
  expect(badPlan.json().code).toBe('INSTRUCTOR_OVERLAP')
  const setting = (await board()).duration!
  expect((await request('PATCH', '/duration', { minutes: 31, version: setting.version })).json().code).toBe('INSTRUCTOR_OVERLAP')
  expect((await request('PATCH', '/duration', { minutes: 29, version: setting.version })).statusCode).toBe(200)
})

it('moves an instructor and nested passenger atomically and removes both to the tray', async () => {
  const first = await create()
  const second = await create('10:15')
  const instructor = await add(first, 'demo-instructor-1', 'instructor')
  const passenger = await add(first, 'demo-customer-2', 'tandem_passenger', instructor)
  const before = await view(first.id)
  const original = before.assignments.find(block => block.id === instructor)!
  const move = { assignmentVersion: original.version, fromVersion: before.version, targetVersion: second.version, targetId: second.id, parentId: null }
  db.prepare('UPDATE aircraft SET seat_capacity = 1 WHERE id = ?').run('demo-aircraft')
  expect((await request('POST', `/assignments/${instructor}/move`, move)).json().code).toBe('LOAD_FULL')
  expect((await view(first.id)).assignments).toHaveLength(2)
  expect((await view(second.id)).assignments).toHaveLength(0)
  db.prepare('UPDATE aircraft SET seat_capacity = 18 WHERE id = ?').run('demo-aircraft')
  expect((await request('POST', `/assignments/${instructor}/move`, move)).statusCode).toBe(200)
  expect((await view(first.id)).assignments).toEqual([])
  const moved = await view(second.id)
  const current = moved.assignments.find(block => block.blockType === 'instructor')!
  expect(moved.assignments.find(block => block.blockType === 'tandem_passenger')?.parentId).toBe(current.id)
  const audit = db.prepare("SELECT before_summary, after_summary FROM audit_events WHERE action = 'assignment_moved' AND entity_id = ?").get(passenger)!
  expect(JSON.parse(String(audit.before_summary)).loadId).toBe(first.id)
  expect(JSON.parse(String(audit.after_summary)).loadId).toBe(second.id)
  expect(await tray()).not.toContain('demo-customer-2')
  const remove = await request('POST', `/assignments/${current.id}/remove`, {
    assignmentVersion: current.version, loadVersion: moved.version,
  })
  expect(remove.statusCode).toBe(200)
  expect((await view(second.id)).assignments).toEqual([])
  expect(await tray()).toEqual(expect.arrayContaining(['demo-instructor-1', 'demo-customer-2']))
})

it('reorders and updates a planned time with version checks', async () => {
  const first = await create()
  const second = await create('11:00')
  const reordered = await request('POST', '/aircraft/demo-aircraft/load-order', { order: [second, first].map(({ id, version }) => ({ id, version })) })
  expect(reordered.statusCode).toBe(200)
  expect((await board()).loads.map(load => load.id)).toEqual([second.id, first.id])
  const stale = await request('PATCH', `/loads/${first.id}/plan`, { plannedLocal: '2026-12-05T13:00', version: first.version })
  expect(stale.json().code).toBe('VERSION_CONFLICT')
  const latest = await view(first.id)
  const planned = await request('PATCH', `/loads/${first.id}/plan`, { plannedLocal: '2026-12-05T13:00', version: latest.version })
  expect(planned.json().plannedAt).toBe('2026-12-05T20:00:00.000Z')
})

it('cancels an editable load and returns all active people to the tray with audit events', async () => {
  const load = await create()
  const parent = await add(load, 'demo-instructor-1', 'instructor')
  const passenger = await add(load, 'demo-customer-2', 'tandem_passenger', parent)
  await add(load, 'demo-media-1', 'media_flyer', passenger)
  const canceled = await advance(load, ['delayed', 'canceled'])
  expect(canceled.assignments).toEqual([])
  expect(await tray()).toEqual(expect.arrayContaining(['demo-instructor-1', 'demo-customer-2', 'demo-media-1']))
  expect(db.prepare("SELECT count(*) AS n FROM audit_events WHERE action = 'assignment_removed'").get()?.n).toBe(3)
  expect((await transition(canceled, 'created')).statusCode).toBe(200)
})

it('enforces every edge of the transition graph plus delays and registered guards', async () => {
  const expected: Record<LoadState, LoadState[]> = {
    created: ['boarding', 'delayed', 'canceled'], boarding: ['created', 'airborne', 'delayed', 'canceled'],
    airborne: ['created', 'boarding', 'landed'], landed: ['created', 'boarding', 'airborne', 'completed'],
    completed: ['created', 'boarding', 'airborne', 'landed'], delayed: ['created', 'boarding', 'canceled'], canceled: ['created'],
  }
  for (const state of Object.keys(expected) as LoadState[]) {
    for (const next of Object.keys(expected) as LoadState[]) {
      const load = await create()
      db.prepare('UPDATE loads SET state = ?, delay_reason = ? WHERE id = ?')
        .run(state, state === 'delayed' ? 'Test delay' : null, load.id)
      const result = await request('POST', `/loads/${load.id}/transition`, {
        version: load.version, state: next, ...(next === 'delayed' ? { reason: 'Timing adjustment' } : {}),
        ...(state === 'completed' ? { completions: 'void' } : {}),
      })
      expect(result.statusCode, `${state} → ${next}`).toBe(expected[state].includes(next) ? 200 : 409)
    }
  }
  const load = await create()
  expect((await transition(load, 'delayed', '  ')).json().code).toBe('DELAY_REASON_REQUIRED')
  blockBoarding = true
  expect((await transition(load, 'boarding')).json().code).toBe('TEST_GUARD')
  expect((await view(load.id)).state).toBe('created')
})

it('locks airborne assignments and snapshots all completions exactly once', async () => {
  const load = await create()
  const instructor = await add(load, 'demo-instructor-1', 'instructor')
  const passenger = await add(load, 'demo-customer-2', 'tandem_passenger', instructor)
  await add(load, 'demo-media-1', 'media_flyer', passenger)
  await add(load, 'demo-customer-5', 'aff')
  const boarded = await advance(load, ['boarding', 'airborne'])
  const target = await create('11:30')
  expect((await assign(boarded, 'demo-media-2', 'media_flyer')).json().code).toBe('LOAD_LOCKED')
  expect((await request('POST', `/assignments/${instructor}/remove`, {
    assignmentVersion: 1, loadVersion: boarded.version,
  })).json().code).toBe('LOAD_LOCKED')
  expect((await request('POST', `/assignments/${instructor}/move`, {
    assignmentVersion: 1, fromVersion: boarded.version, targetId: target.id, targetVersion: target.version, parentId: null,
  })).json().code).toBe('LOAD_LOCKED')
  const landed = await advance(load, ['landed'])
  expect((await transition(landed, 'completed')).statusCode).toBe(200)
  expect((await transition(landed, 'completed')).statusCode).toBe(200)
  const records = db.prepare('SELECT block_type, passenger_weight_lb, completed_at FROM jump_completions ORDER BY block_type').all()
  expect(records.map(record => [record.block_type, record.passenger_weight_lb])).toEqual([
    ['aff', 143], ['instructor', 184], ['media_flyer', null], ['tandem_passenger', 184],
  ])
  expect(new Set(records.map(record => record.completed_at)).size).toBe(1)
  expect(db.prepare("SELECT count(*) AS n FROM audit_events WHERE action = 'assignment_completed'").get()?.n).toBe(4)
  expect((await view(load.id)).assignments.every(block => block.state === 'completed')).toBe(true)
})

it('seeds exactly four loads with historical completions without duplicating them', async () => {
  await seed(db)
  const first = await board()
  expect(first.loads.map(load => load.state)).toEqual(['completed', 'completed', 'created', 'boarding'])
  expect(db.prepare('SELECT count(*) AS n FROM jump_completions').get()?.n).toBe(5)
  await seed(db)
  expect(await board()).toEqual(first)
})

it('creates an untimed load, keeps sequence order, and plans it later', async () => {
  const first = await create('12:00')
  const response = await request('POST', '/loads', {})
  expect(response.statusCode).toBe(201)
  const load = response.json<ManifestLoad>()
  expect(load.plannedAt).toBeNull()
  await add(load, 'demo-instructor-1', 'instructor')
  const timed = await request('PATCH', `/loads/${load.id}/plan`, {
    version: (await view(load.id)).version, plannedLocal: '2026-12-05T09:00',
  })
  expect(timed.statusCode).toBe(200)
  expect((await board()).loads.map(item => item.id)).toEqual([first.id, load.id])
})

it('uses time windows for timed loads and underway states for untimed loads', () => {
  const boarding = { plannedAt: null, state: 'boarding' } as const
  const airborne = { plannedAt: '2026-12-05T17:00:00Z', state: 'airborne' } as const
  expect(schedulingConflict(boarding, airborne, 30)).toBe(true)
  expect(schedulingConflict(boarding, { ...airborne, state: 'landed' }, 30)).toBe(false)
  expect(schedulingConflict({ ...boarding, plannedAt: '2026-12-05T18:00:00Z' }, airborne, 30)).toBe(false)
  expect(schedulingConflict({ ...boarding, plannedAt: '2026-12-05T17:10:00Z' }, airborne, 30)).toBe(true)
})

it('requires the flyer parent and package, enforces one seat per person, and moves the whole group', async () => {
  const source = await create()
  const target = await create('13:00')
  const instructor = await add(source, 'demo-instructor-1', 'instructor')
  const passenger = await add(source, 'demo-customer-2', 'tandem_passenger', instructor)
  const flyer = 'demo-media-1'
  expect((await assign(await view(source.id), flyer, 'media_flyer')).json().code).toBe('INVALID_NESTING')
  expect(() => db.prepare("INSERT INTO assignments(id,load_id,staff_id,block_type) VALUES ('loose',?,?,'media_flyer')").run(source.id, flyer))
    .toThrow(/requires an eligible tandem/)
  db.prepare("UPDATE customers SET package_id='demo-standard' WHERE id='demo-customer-2'").run()
  expect((await assign(await view(source.id), flyer, 'media_flyer', passenger)).json().code).toBe('PACKAGE_EXCLUDES_FLYER')
  db.prepare("UPDATE customers SET package_id='demo-ultimate' WHERE id='demo-customer-2'").run()
  db.exec("UPDATE aircraft SET seat_capacity=2")
  expect((await assign(await view(source.id), flyer, 'media_flyer', passenger)).json().code).toBe('LOAD_FULL')
  db.exec("UPDATE aircraft SET seat_capacity=18")
  await add(source, flyer, 'media_flyer', passenger)
  expect((await assign(await view(source.id), 'demo-media-2', 'media_flyer', passenger)).json().code).toBe('MEDIA_SLOT_TAKEN')
  expect((await app.inject({method:'PATCH', url:'/api/admin/packages/demo-ultimate', cookies,
    payload:{ version:1, name:'Ultimate', priceCents:39900, flyer:false }})).json().code).toBe('MEDIA_FLYER_ATTACHED')
  const result = await request('POST', `/assignments/${instructor}/move`, {
    assignmentVersion: 1, fromVersion: (await view(source.id)).version, targetVersion: target.version, targetId: target.id, parentId: null,
  })
  expect(result.statusCode, result.body).toBe(200)
  const group = (await view(target.id)).assignments
  expect(group).toHaveLength(3)
  expect(group.find(block => block.blockType === 'media_flyer')?.parentId).toBe(group.find(block => block.blockType === 'tandem_passenger')?.id)
  const movedPassenger = group.find(block => block.blockType === 'tandem_passenger')!
  const removed = await request('POST', `/assignments/${movedPassenger.id}/remove`, {
    assignmentVersion: movedPassenger.version, loadVersion: (await view(target.id)).version,
  })
  expect(removed.statusCode, removed.body).toBe(200)
  expect((await view(target.id)).assignments.map(block => block.blockType)).toEqual(['instructor'])
  expect(await tray()).toContain(flyer)
})

it('applies active-assignment and time-window protections to flyers', async () => {
  const first = await create('10:00')
  const later = await create('10:15')
  const firstInstructor = await add(first, 'demo-instructor-1', 'instructor')
  const secondInstructor = await add(later, 'demo-instructor-2', 'instructor')
  const firstPassenger = await add(first, 'demo-customer-2', 'tandem_passenger', firstInstructor)
  const secondPassenger = await add(later, 'demo-customer-3', 'tandem_passenger', secondInstructor)
  const flyer = 'demo-media-1'
  await add(first, flyer, 'media_flyer', firstPassenger)
  expect((await assign(await view(later.id), flyer, 'media_flyer', secondPassenger)).json().code).toBe('PERSON_ALREADY_ASSIGNED')
  await advance(first, ['boarding', 'airborne', 'landed', 'completed'])
  expect((await assign(await view(later.id), flyer, 'media_flyer', secondPassenger)).json().code).toBe('INSTRUCTOR_OVERLAP')
  const planned = await request('PATCH', `/loads/${later.id}/plan`, {
    version: (await view(later.id)).version, plannedLocal: '2026-12-05T10:30',
  })
  expect(planned.statusCode, planned.body).toBe(200)
  await add(later, flyer, 'media_flyer', secondPassenger)
  await advance(later, ['canceled'])
  expect(await tray()).toContain(flyer)
})

it('requires both applicable correction decisions and resets only progressed following loads as one audit group', async () => {
  const first = await create('08:00')
  const later = await create('10:00')
  const delayed = await create('11:00')
  const canceled = await create('12:00')
  const parent = await add(later, 'demo-instructor-1', 'instructor')
  await add(later, 'demo-customer-2', 'tandem_passenger', parent)
  await advance(first, ['boarding', 'airborne', 'landed'])
  await advance(later, ['boarding', 'airborne', 'landed', 'completed'])
  await advance(delayed, ['delayed'])
  await advance(canceled, ['canceled'])
  const initial = await view(first.id)
  const rewind = (options: object) => request('POST', `/loads/${first.id}/transition`, {
    version: initial.version, state: 'boarding', ...options,
  })
  expect((await rewind({})).json().code).toBe('REOPEN_DECISION_REQUIRED')
  const versions = [{ id: later.id, version: (await view(later.id)).version }]
  expect((await rewind({ following: 'reset', followingVersions: versions })).json().code).toBe('COMPLETION_DECISION_REQUIRED')
  blockBoarding = true
  const corrected = await rewind({ following: 'reset', followingVersions: versions, completions: 'void' })
  expect(corrected.statusCode, corrected.body).toBe(200)
  expect((await board()).loads.map(item => item.state)).toEqual(['boarding', 'created', 'delayed', 'canceled'])
  expect(db.prepare('SELECT landed_at FROM loads WHERE id=?').get(first.id)?.landed_at).toBeNull()
  expect(db.prepare("SELECT count(*) AS n FROM jump_completions WHERE voided_at IS NOT NULL").get()?.n).toBe(2)
  const correction = db.prepare("SELECT group_id FROM audit_events WHERE action='load_corrected'").get()
  expect(db.prepare('SELECT action FROM audit_events WHERE group_id=?').all(correction?.group_id ?? null).map(row => row.action))
    .toEqual(expect.arrayContaining(['load_corrected', 'load_rewound', 'following_load_reset', 'jump_voided']))
})

it('keeps counted assignments locked until voided and cannot double-count a re-completion', async () => {
  const load = await create()
  const instructor = await add(load, 'demo-instructor-1', 'instructor')
  const passenger = await add(load, 'demo-customer-2', 'tandem_passenger', instructor)
  const finished = await advance(load, ['boarding', 'airborne', 'landed', 'completed'])
  const initial = await request('POST', `/loads/${load.id}/transition`, { version: finished.version, state: 'created', completions: 'keep' })
  expect(initial.statusCode, initial.body).toBe(200)
  const reopened = await view(load.id)
  const member = reopened.assignments.find(block => block.id === passenger)!
  const removal = await request('POST', `/assignments/${passenger}/remove`, { assignmentVersion: member.version, loadVersion: reopened.version })
  expect(removal.json().code).toBe('COUNTED_ASSIGNMENT')
  expect((await request('POST', `/assignments/${passenger}/void`, { version: member.version, loadVersion: reopened.version })).statusCode).toBe(200)
  await advance(load, ['boarding', 'airborne', 'landed', 'completed'])
  expect(db.prepare("SELECT count(*) AS n FROM jump_completions WHERE assignment_id=? AND voided_at IS NULL").get(passenger)?.n).toBe(1)
})

it('retains landing-derived readiness records while superseding the milestone used for predictions', async () => {
  const first = await create('09:00')
  const next = await create('12:00')
  await add(first, 'demo-instructor-3', 'instructor')
  const landed = await advance(first, ['boarding', 'airborne', 'landed'])
  const saved = db.prepare("SELECT * FROM readiness_entries WHERE load_id=? AND kind='instructor'").get(first.id)
  expect(saved?.started_at).toBeTruthy()
  const corrected = await transition(landed, 'created')
  expect(corrected.statusCode).toBe(200)
  expect(db.prepare("SELECT * FROM readiness_entries WHERE load_id=? AND kind='instructor'").get(first.id)).toEqual(saved)
  expect(db.prepare('SELECT landed_at FROM loads WHERE id=?').get(first.id)?.landed_at).toBeNull()
  expect(db.prepare("SELECT before_summary FROM audit_events WHERE entity_id=? AND action='load_rewound'").get(first.id)?.before_summary)
    .toContain(String(saved?.started_at))
  const result = (await app.inject({ url: '/api/readiness', cookies })).json()
  expect(result.loads.find((entry: {id:string}) => entry.id === next.id)).toBeTruthy()
  expect(result.loads.find((entry: {id:string}) => entry.id === first.id).blockers.find((blocker: {kind:string}) => blocker.kind === 'instructor')
    .estimate.missing).toContain('no instructor landing recorded')
})

it('rejects stale corrections atomically and leaves already reassigned crew on their active load', async () => {
  const first = await create('09:00')
  const second = await create('13:00')
  await add(first, 'demo-instructor-3', 'instructor')
  const complete = await advance(first, ['boarding', 'airborne', 'landed', 'completed'])
  await add(second, 'demo-instructor-3', 'instructor')
  const later = await advance(second, ['boarding'])
  const before = db.prepare('SELECT count(*) AS n FROM audit_events').get()
  const correct = (version: number) => request('POST', `/loads/${first.id}/transition`, {
    state: 'created', version: complete.version, following: 'reset', completions: 'void',
    followingVersions: [{ id: second.id, version }],
  })
  expect((await correct(later.version - 1)).json().code).toBe('FOLLOWING_LOADS_CHANGED')
  expect((await board()).loads.map(item => item.state)).toEqual(['completed', 'boarding'])
  expect(db.prepare('SELECT count(*) AS n FROM audit_events').get()).toEqual(before)
  expect(db.prepare('SELECT voided_at FROM jump_completions').get()?.voided_at).toBeNull()
  const saved = await correct(later.version)
  expect(saved.statusCode, saved.body).toBe(200)
  expect(saved.json().releasedGroups).toBe(1)
  expect((await view(first.id)).assignments).toEqual([])
  expect((await view(second.id)).assignments).toHaveLength(1)
  expect(db.prepare('SELECT voided_at FROM jump_completions').get()?.voided_at).toBeTruthy()
  expect(db.prepare("SELECT group_id FROM audit_events WHERE action='historical_assignment_released'").get()?.group_id)
    .toBe(db.prepare("SELECT group_id FROM audit_events WHERE action='load_corrected'").get()?.group_id)
})

it('shares three checklist states, validates permissions and versions, and resets on landing with audit', async () => {
  const call = (method: HTTPMethods, url: string, payload?: object) => app.inject({ method, url, cookies, payload })
  const checklist = async () => (await call('GET', '/api/turnaround')).json()
  const routes: [HTTPMethods, string][] = [['GET', '/api/turnaround'], ['PATCH', '/api/turnaround/items/fuel'],
    ['POST', '/api/turnaround/reset'], ['POST', '/api/admin/turnaround'], ['PATCH', '/api/admin/turnaround/fuel']]
  for (const [method, url] of routes) expect((await app.inject({ method, url })).statusCode).toBe(401)
  const initial = await checklist()
  expect(initial.items.map((item: { state: string }) => item.state)).toEqual(Array(5).fill('unchecked'))
  expect((await call('PATCH', '/api/turnaround/items/fuel', { state: 'not_needed', version: initial.version })).statusCode).toBe(200)
  expect((await call('PATCH', '/api/turnaround/items/packers', { state: 'checked', version: initial.version })).statusCode).toBe(409)
  expect((await call('PATCH', '/api/turnaround/items/packers', { state: 'checked', version: (await checklist()).version })).statusCode).toBe(200)
  expect((await checklist()).items.map((item: { state: string }) => item.state)).toEqual(['checked', 'unchecked', 'unchecked', 'not_needed', 'unchecked'])
  const configured = await call('PATCH', '/api/admin/turnaround/fuel', {
    label: 'Fuel review', position: 8, enabled: false, version: (await checklist()).version,
  })
  expect(configured.statusCode).toBe(200)
  expect((await checklist()).items.at(-1)).toMatchObject({ label: 'Fuel review', enabled: false, position: 8 })
  expect((await call('POST', '/api/admin/turnaround', {
    label: 'Equipment review', position: 6, enabled: true, version: (await checklist()).version,
  })).statusCode).toBe(200)
  expect((await call('POST', '/api/turnaround/reset', { version: (await checklist()).version })).statusCode).toBe(200)
  expect((await checklist()).items[0].state).toBe('unchecked')
  expect((await call('PATCH', '/api/turnaround/items/packers', { state: 'checked', version: (await checklist()).version })).statusCode).toBe(200)
  const load = await create()
  await advance(load, ['boarding', 'airborne', 'landed'])
  const after = await checklist()
  expect(after.resetLoadId).toBe(load.id)
  expect(after.items.every((item: { state: string }) => item.state === 'unchecked')).toBe(true)
  const reset = db.prepare("SELECT actor_id, group_id FROM audit_events WHERE action='turnaround_reset' ORDER BY rowid DESC").get()
  expect(reset?.actor_id).toBe('demo-dzm')
  expect(db.prepare("SELECT 1 FROM audit_events WHERE group_id=? AND action='load_transitioned'").get(reset?.group_id ?? null)).toBeDefined()
})

const orderEndpoint = '/aircraft/demo-aircraft/load-order'
const expectedOrder = (loads: { id: string; version: number }[]) => loads.map(({ id, version }) => ({ id, version }))

it('rotates only open slots with a unique index, retaining the complete tandem group and all locked numbers', async () => {
  const loads: ManifestLoad[] = []
  for (const time of ['08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00']) loads.push(await create(time))
  const [completed, first, airborne, middle, landed, last, canceled] = loads
  const setState = db.prepare('UPDATE loads SET state=?, delay_reason=? WHERE id=?')
  for (const [load, state] of [[completed, 'completed'], [airborne, 'airborne'], [middle, 'delayed'],
    [landed, 'landed'], [last, 'boarding'], [canceled, 'canceled']] as const) {
    setState.run(state, state === 'delayed' ? 'Fixture delay' : null, load.id)
  }
  const instructor = await add(first, 'demo-instructor-2', 'instructor')
  const passenger = await add(first, 'demo-customer-2', 'tandem_passenger', instructor)
  await add(first, 'demo-media-1', 'media_flyer', passenger)
  db.exec('CREATE UNIQUE INDEX test_load_slots ON loads(aircraft_id, sequence)')
  migrate(db)
  const before = (await board()).loads
  const pick = (id: string) => before.find(load => load.id === id)!
  const assignments = db.prepare('SELECT * FROM assignments ORDER BY id').all()
  const auditCount = () => db.prepare("SELECT count(*) AS n FROM audit_events WHERE action='load_reordered'").get()?.n
  const blocked = await request('POST', orderEndpoint, { order: expectedOrder([middle, last, completed].map(load => pick(load.id))) })
  expect(blocked.statusCode).toBe(409)
  expect((await board()).loads).toEqual(before)

  const moved = await request('POST', orderEndpoint, { order: expectedOrder([middle, last, first].map(load => pick(load.id))) })
  expect(moved.statusCode, moved.body).toBe(200)
  const { order, undoId, nextLoadId } = moved.json()
  expect(nextLoadId).toBe(middle.id)
  const after = (await board()).loads
  expect(after.map(load => load.id)).toEqual([completed.id, middle.id, airborne.id, last.id, landed.id, first.id, canceled.id])
  for (const item of after) {
    const prior = pick(item.id)
    expect(item).toEqual({ ...prior, sequence: item.sequence, version: prior.version + Number(item.sequence !== prior.sequence) })
    if ([completed, airborne, landed, canceled].some(load => load.id === item.id)) expect(item).toEqual(prior)
  }
  expect(db.prepare('SELECT * FROM assignments ORDER BY id').all()).toEqual(assignments)
  const audit = db.prepare("SELECT * FROM audit_events WHERE action='load_reordered' AND group_id=?").get(undoId)!
  expect(audit.actor_id).toBe('demo-dzm')
  expect(audit.occurred_at).toBeTruthy()
  expect(JSON.parse(String(audit.before_summary)).order.map((row: { id: string; label: string }) => [row.id, row.label]))
    .toEqual([[first.id, 'Load 2'], [middle.id, 'Load 4'], [last.id, 'Load 6']])
  expect(JSON.parse(String(audit.after_summary)).order.map((row: { id: string; label: string }) => [row.id, row.label]))
    .toEqual([[middle.id, 'Load 2'], [last.id, 'Load 4'], [first.id, 'Load 6']])
  expect((await request('POST', orderEndpoint, { order: expectedOrder(order) })).json().undoId).toBeNull()
  expect(auditCount()).toBe(1)

  const other = await app.inject({ method: 'POST', url: '/login', payload: demoCredentials })
  const stale = await app.inject({ method: 'POST', url: root + orderEndpoint,
    payload: { order: expectedOrder([last, first, middle].map(load => pick(load.id))) },
    cookies: { canopy_session: other.cookies[0].value } })
  expect(stale.statusCode).toBe(409)
  expect(stale.json().message).toContain('changed')
  const readiness = (await app.inject({ url: '/api/readiness', cookies })).json()
  expect(readiness.nextLoadId).toBe(middle.id)
  expect(readiness.loads[0]).toMatchObject({ id: middle.id, sequence: 2, estimate: expect.any(Object) })
  expect((await board()).loads).toEqual(after)
})

it('rolls back a rotation and its audit if a final sequence write fails', async () => {
  const first = await create()
  const second = await create('11:00')
  const before = await board()
  db.exec(`CREATE TRIGGER test_fail_final BEFORE UPDATE OF version ON loads
    WHEN NEW.sequence = 1 BEGIN SELECT RAISE(ABORT, 'fixture'); END`)
  const response = await request('POST', orderEndpoint, { order: expectedOrder([second, first]) })
  expect(response.statusCode).toBe(500)
  expect(await board()).toEqual(before)
  expect(db.prepare("SELECT 1 FROM audit_events WHERE action='load_reordered'").get()).toBeUndefined()
})

it('reconciles adjacency flags, preserves a continuous clear, and restores a retired clear on Undo', async () => {
  const historic = await create('08:00')
  await add(historic, 'demo-instructor-1', 'instructor')
  await advance(historic, ['boarding', 'airborne', 'landed', 'completed'])
  const instructorLoad = await create('09:00')
  const adjacent = await create('10:00')
  const later = await create('11:00')
  const instructor = await add(instructorLoad, 'demo-instructor-1', 'instructor')
  const flag = (await board()).flags.find(item => item.assignmentId === instructor)!
  expect(flag.reason).toBe('Back-to-back with Load 1')
  expect((await request('POST', `/flags/${flag.id}/clear`, { version: flag.version })).statusCode).toBe(200)
  const reorder = async (ids: string[], undoId?: string) => {
    const loads = (await board()).loads
    return request('POST', orderEndpoint, { order: expectedOrder(ids.map(id => loads.find(load => load.id === id)!)), undoId })
  }
  const status = () => db.prepare('SELECT status, retired_at AS retiredAt FROM flags WHERE id=?').get(flag.id)
  expect((await reorder([instructorLoad.id, later.id, adjacent.id])).statusCode).toBe(200)
  expect(status()).toEqual({ status: 'cleared', retiredAt: null })
  const removed = (await reorder([later.id, adjacent.id, instructorLoad.id])).json()
  expect(status()?.retiredAt).toBeTruthy()
  expect((await reorder([instructorLoad.id, later.id, adjacent.id], removed.undoId)).statusCode).toBe(200)
  expect(status()).toEqual({ status: 'cleared', retiredAt: null })
  expect((await board()).flags.find(item => item.assignmentId === instructor)).toBeUndefined()

  await reorder([later.id, adjacent.id, instructorLoad.id])
  const opened = (await reorder([instructorLoad.id, later.id, adjacent.id])).json()
  expect(opened.newBackToBackFlags).toBe(1)
  expect((await board()).flags.find(item => item.assignmentId === instructor)?.reason).toBe('Back-to-back with Load 1')
  expect((await reorder([later.id, adjacent.id, instructorLoad.id], opened.undoId)).statusCode).toBe(200)
  expect((await board()).flags.find(item => item.assignmentId === instructor)).toBeUndefined()
})

it('keeps the same cleared adjacency when the neighbor number changes', async () => {
  const active = await create('08:00')
  const neighbor = await create('09:00')
  const spare = await create('10:00')
  // A retained historical assignment in an editable load can still be a sequencing neighbor.
  await add(neighbor, 'demo-instructor-1', 'instructor')
  await advance(neighbor, ['boarding', 'airborne', 'landed', 'completed'])
  db.prepare("UPDATE loads SET state='created' WHERE id=?").run(neighbor.id)
  const instructor = await add(active, 'demo-instructor-1', 'instructor')
  const flag = (await board()).flags.find(item => item.assignmentId === instructor)!
  expect(flag.reason).toBe('Back-to-back with Load 2')
  expect((await request('POST', `/flags/${flag.id}/clear`, { version: flag.version })).statusCode).toBe(200)
  const current = (await board()).loads
  const order = [spare.id, active.id, neighbor.id].map(id => current.find(load => load.id === id)!)
  const result = await request('POST', orderEndpoint, { order: expectedOrder(order) })
  expect(result.statusCode, result.body).toBe(200)
  expect(result.json().newBackToBackFlags).toBe(0)
  expect(db.prepare('SELECT status, reason, retired_at AS retiredAt FROM flags WHERE id=?').get(flag.id))
    .toEqual({ status: 'cleared', reason: 'Back-to-back with Load 3', retiredAt: null })
})

it('uses legacy sequence gaps after upgrading a populated database', async () => {
  const legacy = openDatabase(':memory:')
  let legacyApp: FastifyInstance | undefined
  try {
    legacy.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP) STRICT')
    for (const name of migrationNames().slice(0, 5)) {
      legacy.exec(readFileSync(new URL(`../src/db/migrations/${name}`, import.meta.url), 'utf8'))
      legacy.prepare('INSERT INTO schema_migrations(name) VALUES (?)').run(name)
    }
    legacy.exec(`
      INSERT INTO aircraft(id, name, seat_capacity) VALUES ('old-aircraft', 'Legacy fixture', 18);
      INSERT INTO loads(id, aircraft_id, sequence, state) VALUES
        ('legacy-a','old-aircraft',4,'created'), ('legacy-locked','old-aircraft',8,'completed'),
        ('legacy-b','old-aircraft',12,'boarding');
      CREATE UNIQUE INDEX legacy_unique_order ON loads(aircraft_id, sequence);
    `)
    migrate(legacy)
    await seed(legacy, 'bookings')
    legacyApp = (await createHub(legacy, false)).app
    const login = await legacyApp.inject({ method: 'POST', url: '/login', payload: demoCredentials })
    const response = await legacyApp.inject({ method: 'POST', url: root + '/aircraft/old-aircraft/load-order',
      cookies: { canopy_session: login.cookies[0].value },
      payload: { order: [{ id: 'legacy-b', version: 1 }, { id: 'legacy-a', version: 1 }] } })
    expect(response.statusCode, response.body).toBe(200)
    expect(legacy.prepare("SELECT id, sequence FROM loads WHERE aircraft_id='old-aircraft' ORDER BY sequence").all())
      .toEqual([{ id: 'legacy-b', sequence: 4 }, { id: 'legacy-locked', sequence: 8 }, { id: 'legacy-a', sequence: 12 }])
  } finally { await legacyApp?.close(); legacy.close() }
})
