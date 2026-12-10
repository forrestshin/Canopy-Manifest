import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance, HTTPMethods } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ManifestLoad, ManifestView } from '../../shared/src/manifest.js'
import { workloadShares, workloadSummary } from '../../shared/src/workload.js'
import type { AdminView, Workload, WorkloadView } from '../../shared/src/workload.js'
import { createHub } from '../src/api/app.js'
import { openDatabase } from '../src/db/connection.js'
import { migrate } from '../src/db/migrations.js'
import { calculateWorkloads, operatingDay, rankInstructors } from '../src/domain/workload.js'
import { demoCredentials } from '../src/seed/demo.js'
import { seed } from '../src/seed/seed.js'

const row: Workload = {
  id: 'base', name: 'Example instructor', tier: 1, status: 'available', availability: 'available', version: 1,
  completedCount: 0, completedLb: 0, averageLb: 0, recentWeights: [], lastCompletedAt: null,
  waitingSince: '2026-12-05T15:00:00.000Z', committedCount: 0, committedLb: 0, restrictions: [],
}

describe('workload and ranking domain', () => {
  it('summarizes completed totals and keeps shares for both metrics and periods distinct, including zero totals', () => {
    const people = [
      { ...row, id: 'a', status: 'assigned' as const, completedCount: 2, completedLb: 300, committedCount: 1, committedLb: 180 },
      { ...row, id: 'b', completedCount: 1, completedLb: 200 },
      { ...row, id: 'c' },
    ]
    expect(workloadSummary(people)).toEqual({ jumps: 3, weight: 500, average: 500 / 3, working: 1, available: 2 })
    expect(workloadSummary([])).toEqual({ jumps: 0, weight: 0, average: 0, working: 0, available: 0 })
    expect(workloadShares(people, 'completed', 'jumps').rows.map(person => person.share)).toEqual([2 / 3, 1 / 3, 0])
    expect(workloadShares(people, 'completed', 'weight').rows.map(person => person.share)).toEqual([.6, .4, 0])
    expect(workloadShares(people, 'committed', 'jumps').total).toBe(1)
    expect(workloadShares(people, 'committed', 'weight').total).toBe(180)
    expect(workloadShares([row], 'completed', 'weight')).toEqual({
      total: 0, rows: [{ id: row.id, name: row.name, value: 0, share: 0 }],
    })
  })
  it('resets at the Denver operating boundary and handles both daylight-saving transitions', () => {
    expect(operatingDay('2026-12-05T13:59:59.999Z', '07:00')).toEqual({ day: '2026-12-04', start: '2026-12-04T14:00:00.000Z' })
    expect(operatingDay('2026-12-05T14:00:00.000Z', '07:00')).toEqual({ day: '2026-12-05', start: '2026-12-05T14:00:00.000Z' })
    expect(operatingDay('2026-03-08T09:01:00.000Z', '02:30')).toEqual({ day: '2026-03-08', start: '2026-03-08T09:00:00.000Z' })
    expect(operatingDay('2026-11-01T08:15:00.000Z', '01:30')).toEqual({ day: '2026-11-01', start: '2026-11-01T07:30:00.000Z' })
  })

  it('counts only current-day tandem passenger snapshots, with zero average and day-start wait for zero jumps', () => {
    const roster = ['a', 'b'].map(id => ({ id, name: id, instructor: true, media: false, tier: 1 as const, availability: 'available' as const, version: 1 }))
    const completedAt = '2026-12-05T14:00:00.000Z'
    const [a, b] = calculateWorkloads({
      roster, now: '2026-12-05T16:00:00.000Z', operatingDayStart: '07:00',
      completions: [
        { instructorId: 'a', blockType: 'tandem_passenger', weightLb: 190, completedAt },
        { instructorId: 'a', blockType: 'instructor', weightLb: 190, completedAt },
        { instructorId: 'a', blockType: 'tandem_passenger', weightLb: 180, completedAt: '2026-12-05T13:59:59.999Z' },
        { instructorId: 'b', blockType: 'tandem_passenger', weightLb: 150, completedAt: '2026-12-04T23:00:00.000Z' },
      ],
      committed: [{ instructorId: 'a', weightLb: 200 }], assigned: new Set(['a']), restrictions: [],
    })
    expect(a).toMatchObject({ completedCount: 1, completedLb: 190, averageLb: 190, recentWeights: [190],
      committedCount: 1, committedLb: 200, status: 'assigned' })
    expect(b).toMatchObject({ completedCount: 0, completedLb: 0, averageLb: 0, recentWeights: [],
      waitingSince: completedAt, lastCompletedAt: '2026-12-04T23:00:00.000Z' })
  })

  it('ranks by strict tier, total weight, total jumps, wait, and staff ID', () => {
    const input: Workload[] = [
      { ...row, id: 'tier2', tier: 2 },
      { ...row, id: 'more-weight', completedLb: 200, committedLb: 151, completedCount: 1, committedCount: 1 },
      { ...row, id: 'more-count', completedLb: 200, committedLb: 150, completedCount: 1, committedCount: 2 },
      { ...row, id: 'wait-less', completedLb: 200, committedLb: 150, completedCount: 1, committedCount: 1 },
      { ...row, id: 'stable-b', completedLb: 200, committedLb: 150, completedCount: 1, committedCount: 1, waitingSince: '2026-12-05T14:00:00.000Z' },
      { ...row, id: 'stable-a', completedLb: 155, committedLb: 195, completedCount: 0, committedCount: 2, waitingSince: '2026-12-05T14:00:00.000Z' },
    ]
    expect(rankInstructors(input, false, new Set(), new Set()).map(item => item.id)).toEqual([
      'stable-a', 'stable-b', 'wait-less', 'more-count', 'more-weight', 'tier2',
    ])
  })

  it('omits opt-ins by default and excludes unavailable, assigned, overlapping and flagged instructors', () => {
    const input: Workload[] = [
      { ...row, id: 'three', tier: 3 }, { ...row, id: 'two', tier: 2 }, { ...row, id: 'one' },
      { ...row, id: 'break', status: 'on_break' }, { ...row, id: 'unavailable', status: 'unavailable' },
      { ...row, id: 'assigned', status: 'assigned' }, { ...row, id: 'overlap' }, { ...row, id: 'restriction' },
    ]
    const overlaps = new Set(['overlap'])
    const restrictions = new Set(['restriction'])
    expect(rankInstructors(input, false, overlaps, restrictions).map(item => item.id)).toEqual(['one', 'two'])
    expect(rankInstructors(input, true, overlaps, restrictions).map(item => item.id)).toEqual(['one', 'two', 'three'])
  })
})

describe('workload, flags and administration API', () => {
  let db: DatabaseSync
  let app: FastifyInstance
  let cookies: { canopy_session: string }

  beforeEach(async () => {
    db = openDatabase(':memory:')
    migrate(db)
    await seed(db, 'bookings')
    app = (await createHub(db, false)).app
    const auth = await app.inject({ method: 'POST', url: '/login', payload: demoCredentials })
    expect(auth.statusCode).toBe(303)
    cookies = { canopy_session: auth.cookies[0].value }
  })
  afterEach(async () => {
    await app?.close()
    db?.close()
  })

  function call(method: HTTPMethods, url: string, payload?: object) {
    return app.inject({ method, url: '/api' + url, payload, cookies })
  }
  async function board() {
    return (await call('GET', '/manifest')).json<ManifestView>()
  }
  async function load(id: string) {
    return (await board()).loads.find(item => item.id === id)!
  }
  async function admin() {
    return (await call('GET', '/admin')).json<AdminView>()
  }
  async function workload(id: string) {
    return (await call('GET', '/workload')).json<{ instructors: Workload[] }>().instructors.find(person => person.id === id)!
  }
  async function create(time: string) {
    const res = await call('POST', '/manifest/loads', { aircraftId: 'demo-aircraft', plannedLocal: `2026-12-05T${time}` })
    expect(res.statusCode).toBe(201)
    return res.json<ManifestLoad>().id
  }
  async function assign(id: string, personId: string, blockType = 'instructor', parentId: string | null = null, extra: object = {}) {
    return call('POST', `/manifest/loads/${id}/assignments`, { version: (await load(id)).version, personId, blockType, parentId, ...extra })
  }
  async function add(id: string, personId: string, blockType = 'instructor', parentId: string | null = null, extra: object = {}) {
    const res = await assign(id, personId, blockType, parentId, extra)
    expect(res.statusCode, res.body).toBe(201)
    return res.json<{ id: string }>().id
  }
  async function transition(id: string, state: string) {
    return call('POST', `/manifest/loads/${id}/transition`, { version: (await load(id)).version, state })
  }

  it('requires the DZM for the new read and mutation routes', async () => {
    const routes: [HTTPMethods, string][] = [
      ['GET', '/workload'], ['GET', '/manifest/loads/x/suggestions'], ['POST', '/manifest/flags/x/clear'],
      ['GET', '/admin'], ['PATCH', '/admin/settings'], ['PATCH', '/admin/aircraft/x'],
      ['PATCH', '/admin/appearance'],
      ['POST', '/admin/packages'], ['PATCH', '/admin/packages/x'], ['POST', '/admin/staff'],
      ['PATCH', '/admin/staff/x'], ['PATCH', '/admin/staff/x/availability'],
      ['POST', '/admin/staff/x/restrictions'], ['PATCH', '/admin/restrictions/x'],
    ]
    for (const [method, url] of routes) expect((await app.inject({ method, url: '/api' + url })).statusCode).toBe(401)
    db.exec("INSERT INTO staff_roles (id,staff_id,role) VALUES ('pilot-fixture','demo-dzm','pilot'); UPDATE accounts SET role = 'pilot'")
    for (const [method, url] of routes) expect((await call(method, url)).statusCode).toBe(403)
  })

  it('updates committed workload after a passenger move and cancellation', async () => {
    const first = await create('13:00')
    const second = await create('14:00')
    const a = await add(first, 'demo-instructor-4')
    const b = await add(second, 'demo-instructor-2')
    const passenger = await add(first, 'demo-customer-2', 'tandem_passenger', a)
    expect(await workload('demo-instructor-4')).toMatchObject({ committedCount: 1, committedLb: 184, status: 'assigned' })
    const move = await call('POST', `/manifest/assignments/${passenger}/move`, {
      assignmentVersion: 1, fromVersion: (await load(first)).version, targetId: second,
      targetVersion: (await load(second)).version, parentId: b,
    })
    expect(move.statusCode).toBe(200)
    expect(await workload('demo-instructor-4')).toMatchObject({ committedCount: 0, committedLb: 0 })
    expect(await workload('demo-instructor-2')).toMatchObject({ committedCount: 1, committedLb: 184 })
    expect((await transition(second, 'canceled')).statusCode).toBe(200)
    expect(await workload('demo-instructor-2')).toMatchObject({ committedCount: 0, committedLb: 0, status: 'available' })
  })

  it('uses idempotent completion snapshots and ignores companion records', async () => {
    const id = await create('13:00')
    const parent = await add(id, 'demo-instructor-4')
    await add(id, 'demo-customer-2', 'tandem_passenger', parent)
    for (const state of ['boarding', 'airborne', 'landed']) expect((await transition(id, state)).statusCode).toBe(200)
    const version = (await load(id)).version
    for (let retry = 0; retry < 2; retry++) {
      expect((await call('POST', `/manifest/loads/${id}/transition`, { version, state: 'completed' })).statusCode).toBe(200)
    }
    db.exec("UPDATE customers SET weight_lb = 199 WHERE id = 'demo-customer-2'")
    expect(await workload('demo-instructor-4')).toMatchObject({ completedCount: 1, completedLb: 184,
      averageLb: 184, recentWeights: [184], committedCount: 0 })
    expect(db.prepare('SELECT COUNT(*) AS count FROM jump_completions').get()?.count).toBe(2)
  })

  it('keeps or excludes reopened jumps in the feed and both chart metrics, then counts one re-completion', async () => {
    const id = await create('13:00')
    const parent = await add(id, 'demo-instructor-4')
    const passenger = await add(id, 'demo-customer-2', 'tandem_passenger', parent)
    const advance = async () => {
      for (const state of ['boarding', 'airborne', 'landed', 'completed']) {
        const result = await transition(id, state)
        expect(result.statusCode, result.body).toBe(200)
      }
    }
    const correct = async (completions: 'keep' | 'void') => {
      const result = await call('POST', `/manifest/loads/${id}/transition`, {
        version: (await load(id)).version, state: 'created', completions,
      })
      expect(result.statusCode, result.body).toBe(200)
    }
    const expectFeed = async (completedCount: number, completedLb: number, committedCount = 0, committedLb = 0) => {
      const { instructors } = (await call('GET', '/workload')).json<WorkloadView>()
      expect(instructors.find(person => person.id === 'demo-instructor-4'))
        .toMatchObject({ completedCount, completedLb, committedCount, committedLb })
      expect(workloadSummary(instructors)).toMatchObject({ jumps: completedCount, weight: completedLb })
      expect(workloadShares(instructors, 'completed', 'jumps').total).toBe(completedCount)
      expect(workloadShares(instructors, 'completed', 'weight').total).toBe(completedLb)
      expect(workloadShares(instructors, 'committed', 'jumps').total).toBe(committedCount)
      expect(workloadShares(instructors, 'committed', 'weight').total).toBe(committedLb)
    }
    await expectFeed(0, 0, 1, 184)
    await advance()
    await correct('keep')
    await expectFeed(1, 184)
    await advance()
    await expectFeed(1, 184)
    await correct('void')
    await expectFeed(0, 0)
    await advance()
    await expectFeed(1, 184)
    expect(db.prepare('SELECT count(*) AS n FROM jump_completions WHERE assignment_id = ?').get(passenger)?.n).toBe(1)
  })

  it('previews soft warnings, creates both weight flags, audits clearing, and blocks boarding until both clear', async () => {
    const id = await create('14:00')
    const preview = await call('GET', `/manifest/loads/${id}/suggestions?passengerId=demo-customer-3`)
    expect(preview.json().people.find((person: { id: string }) => person.id === 'demo-instructor-2').warnings).toEqual([
      'Passenger exceeds the instructor’s 205 lb limit', 'Passenger exceeds the 220 lb overweight limit',
    ])
    await add(id, 'demo-instructor-2', 'instructor', null, { includeOptIn: false, passengerId: 'demo-customer-3' })
    const flags = (await board()).flags
    expect(flags).toHaveLength(2)
    const dashboard = (await call('GET', '/workload')).json<WorkloadView>()
    expect(dashboard.openFlags).toEqual(flags.map(flag => ({ id: flag.id, reason: flag.reason, staffId: 'demo-instructor-2' })))
    expect(dashboard.rankDetails.find(person => person.id === 'demo-instructor-2')).toMatchObject({
      rank: null, reason: 'Already on this load.',
    })
    expect(dashboard.rankDetails.find(person => person.id === 'demo-instructor-3')).toMatchObject({
      rank: null, reason: 'Opt-in Tier 3 is not included.',
    })
    const ranked = (await call('GET', `/manifest/loads/${id}/suggestions`)).json().people as
      { id: string; rank: number; warnings: string[] }[]
    expect(dashboard.suggestion).toEqual({
      loadSequence: 1, instructors: ranked.map(({ id, rank, warnings }) => ({ id, rank, warnings })),
    })
    expect((await transition(id, 'boarding')).json().code).toBe('OPEN_FLAGS')
    const clear = (flag: typeof flags[number]) => call('POST', `/manifest/flags/${flag.id}/clear`, { version: flag.version })
    expect((await clear(flags[0])).statusCode).toBe(200)
    expect((await clear(flags[0])).json().code).toBe('VERSION_CONFLICT')
    expect((await transition(id, 'boarding')).json().code).toBe('OPEN_FLAGS')
    expect((await clear(flags[1])).statusCode).toBe(200)
    expect((await call('GET', '/workload')).json<WorkloadView>().openFlags).toEqual([])
    expect((await transition(id, 'boarding')).statusCode).toBe(200)
    const audit = db.prepare("SELECT actor_id, occurred_at FROM audit_events WHERE action = 'flag_cleared'").all()
    expect(audit).toHaveLength(2)
    expect(audit[0]).toMatchObject({ actor_id: 'demo-dzm', occurred_at: expect.stringMatching(/Z$/) })
    expect(db.prepare('SELECT cleared_by, cleared_at FROM flags WHERE id = ?').get(flags[0].id)).toMatchObject({
      cleared_by: 'demo-dzm', cleared_at: expect.stringMatching(/Z$/),
    })
  })

  it('raises a back-to-back flag for an adjacent same-day load and a note flag on assignment', async () => {
    const first = await create('13:00')
    const second = await create('14:00')
    await add(first, 'demo-instructor-1')
    for (const state of ['boarding', 'airborne', 'landed', 'completed']) expect((await transition(first, state)).statusCode).toBe(200)
    await add(second, 'demo-instructor-1')
    expect((await board()).flags[0].reason).toBe('Back-to-back with Load 1')
    const saved = await call('POST', '/admin/staff/demo-instructor-4/restrictions', {
      kind: 'operational_note', note: 'Review harness cart handoff', limitLb: null, active: true,
    })
    expect(saved.statusCode, saved.body).toBe(200)
    const third = await create('15:00')
    await add(third, 'demo-instructor-4')
    expect((await board()).flags.map(flag => flag.reason)).toContain('Operational note: Review harness cart handoff')
  })

  it('retires and re-evaluates flags on a move, settings change, restriction edit and removal', async () => {
    const first = await create('13:00')
    const second = await create('14:00')
    const instructor = await add(first, 'demo-instructor-2', 'instructor', null,
      { includeOptIn: false, passengerId: 'demo-customer-3' })
    const previous = (await board()).flags
    const move = await call('POST', `/manifest/assignments/${instructor}/move`, {
      assignmentVersion: 1, fromVersion: (await load(first)).version, targetId: second, targetVersion: (await load(second)).version, parentId: null,
    })
    expect(move.statusCode, move.body).toBe(200)
    const moved = (await board()).flags
    expect(moved).toHaveLength(2)
    expect(moved.every(flag => flag.assignmentId === move.json().id && !previous.some(old => old.id === flag.id))).toBe(true)
    const settings = (await admin()).settings
    expect((await call('PATCH', '/admin/settings', { ...settings, overweightLimitLb: 245 })).statusCode).toBe(200)
    expect((await board()).flags.map(flag => flag.reason)).toEqual(['Passenger exceeds the instructor’s 205 lb limit'])
    const rule = (await admin()).restrictions.find(item => item.id === 'demo-max-passenger')!
    const { id: ruleId, ...body } = rule
    expect((await call('PATCH', `/admin/restrictions/${ruleId}`, { ...body, limitLb: 240 })).statusCode).toBe(200)
    expect((await board()).flags).toHaveLength(0)
    expect((await transition(second, 'canceled')).statusCode).toBe(200)
    expect(db.prepare("SELECT count(*) AS n FROM audit_events WHERE action = 'flag_removed'").get()?.n).toBe(4)
  })

  it('records an override reason while enforcing opt-in, availability, eligibility and capacity', async () => {
    const id = await create('14:00')
    const optIn = await assign(id, 'demo-instructor-3', 'instructor', null, { includeOptIn: false, overrideReason: 'Crew rotation' })
    expect(optIn.json().code).toBe('SUGGESTION_CHANGED')
    const ineligible = await assign(id, 'demo-instructor-4', 'instructor', null, {
      includeOptIn: false, passengerId: 'demo-customer-1', overrideReason: 'Crew rotation',
    })
    expect(ineligible.json().code).toBe('CUSTOMER_NOT_READY')
    db.exec("UPDATE staff SET availability = 'on_break' WHERE id = 'demo-instructor-4'")
    expect((await assign(id, 'demo-instructor-4', 'instructor', null, { includeOptIn: false, overrideReason: 'Crew rotation' })).json().code).toBe('STAFF_UNAVAILABLE')
    db.exec('UPDATE aircraft SET seat_capacity = 1')
    expect((await assign(id, 'demo-instructor-2', 'instructor', null, {
      includeOptIn: false, passengerId: 'demo-customer-2', overrideReason: 'Crew rotation',
    })).json().code).toBe('LOAD_FULL')
    const override = await add(id, 'demo-instructor-2', 'instructor', null, { includeOptIn: false, overrideReason: 'Crew rotation' })
    const audit = db.prepare('SELECT after_summary FROM audit_events WHERE entity_id = ?').get(override)!
    expect(JSON.parse(String(audit.after_summary))).toMatchObject({ suggestedInstructorId: 'demo-instructor-1', overrideReason: 'Crew rotation' })
  })

  it('validates admin inputs, rejects stale records and protects current load capacity', async () => {
    const id = await create('14:00')
    await add(id, 'demo-instructor-4', 'instructor', null, { includeOptIn: false, passengerId: 'demo-customer-2' })
    const data = await admin()
    const patchCapacity = (capacity: number) => call('PATCH', '/admin/aircraft/demo-aircraft', { version: data.aircraft[0].version, capacity })
    expect((await patchCapacity(1)).json().code).toBe('CAPACITY_BELOW_ASSIGNED')
    expect((await patchCapacity(17.1)).json().code).toBe('INVALID_ADMIN_VALUE')
    expect((await patchCapacity(17)).statusCode).toBe(200)
    expect((await patchCapacity(18)).json().code).toBe('VERSION_CONFLICT')
    expect((await call('PATCH', '/admin/settings', { ...data.settings, operatingDayStart: '24:00' })).statusCode).toBe(400)
    expect((await call('POST', '/admin/packages', { name: 'New package', priceCents: -4 })).statusCode).toBe(400)
    expect((await call('POST', '/admin/staff/demo-instructor-4/restrictions', {
      kind: 'operational_note', note: 'Review injury diagnosis', limitLb: null, active: true,
    })).json().code).toBe('PRIVATE_OPERATIONAL_TEXT')
    expect((await call('PATCH', '/admin/staff/demo-instructor-4/availability', { version: 1, availability: 'on_break' })).statusCode).toBe(200)
    expect(await workload('demo-instructor-4')).toMatchObject({ availability: 'on_break', status: 'assigned' })
    expect((await call('PATCH', '/admin/staff/demo-instructor-4/availability', { version: 1, availability: 'available' })).json().code).toBe('VERSION_CONFLICT')
  })
})
