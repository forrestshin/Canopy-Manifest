import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance, HTTPMethods } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { HubStatus } from '../../shared/src/hub.js'
import type { ManifestView } from '../../shared/src/manifest.js'
import type { ReadinessEntry, ReadinessView } from '../../shared/src/readiness.js'
import { createHub } from '../src/api/app.js'
import { openDatabase } from '../src/db/connection.js'
import { migrate } from '../src/db/migrations.js'
import { estimateStep, overallReadiness, readinessBlockers, sampleDurations, upcomingLoads } from '../src/domain/readiness.js'
import { operatingDay } from '../src/domain/workload.js'
import { demoCredentials } from '../src/seed/demo.js'
import { seed } from '../src/seed/seed.js'

const instant = (minutes: number) => new Date(Date.parse('2026-12-05T15:00:00.000Z') + minutes * 60000).toISOString()
const step = { manualAt: null, startedAt: instant(0), startLabel: 'no landing recorded', durations: [120000, 240000, 360000] }

describe('readiness calculations', () => {
  it('chooses the earliest sequence among created, delayed and boarding loads', () => {
    const loads = [
      { id: 'four', sequence: 4, state: 'created' }, { id: 'two', sequence: 2, state: 'landed' },
      { id: 'one', sequence: 1, state: 'canceled' }, { id: 'three', sequence: 3, state: 'delayed' },
      { id: 'five', sequence: 5, state: 'boarding' }, { id: 'six', sequence: 6, state: 'airborne' },
    ]
    expect(upcomingLoads(loads).map(load => load.id)).toEqual(['three', 'four', 'five'])
  })

  it('uses a manual estimate, then the average at the exact minimum, then says what is missing', () => {
    expect(estimateStep({ ...step, manualAt: instant(9), durations: [] }, 3, instant(2)))
      .toEqual({ state: 'estimated', at: instant(9), source: 'manual', missing: [] })
    expect(estimateStep(step, 3, instant(2))).toEqual({ state: 'estimated', at: instant(4), source: 'average', missing: [] })
    expect(estimateStep({ ...step, durations: step.durations.slice(0, 2) }, 3, instant(2)).missing)
      .toEqual(['needs 1 more completed sample today'])
    expect(estimateStep({ ...step, durations: [120000], startedAt: null }, 3, instant(2)).missing)
      .toEqual(['needs 2 more completed samples today', 'no landing recorded'])
    expect(estimateStep({ ...step, startedAt: null }, 3, instant(2)).state).toBe('unknown')
  })

  it('retains an overdue time and never substitutes a later average or moves the estimate forward', () => {
    expect(estimateStep({ ...step, manualAt: instant(1) }, 3, instant(2)))
      .toEqual({ state: 'overdue', at: instant(1), source: 'manual', missing: [] })
    expect(estimateStep(step, 3, instant(7)))
      .toEqual({ state: 'overdue', at: instant(4), source: 'average', missing: [] })
  })

  it('identifies each blocker and takes the latest known estimate, or reports all missing inputs', () => {
    const blockers = readinessBlockers({
      aircraft: { ...step, id: 'plane', status: 'fueling' },
      fueling: { ...step, finished: false, manualAt: instant(8) },
      instructors: [{ ...step, id: 'i', name: 'Demo Instructor', ready: false, manualAt: instant(12) }],
    }, 3, instant(1))
    expect(blockers.map(blocker => blocker.kind)).toEqual(['aircraft', 'fueling', 'instructor'])
    expect(overallReadiness(blockers)).toMatchObject({ state: 'estimated', at: instant(12) })
    expect(overallReadiness([blockers[0], { ...blockers[1], estimate: {
      state: 'unknown', at: null, missing: ['fueling start not recorded'],
    } }])).toEqual({ state: 'unknown', at: null, missing: ['Fueling unfinished: fueling start not recorded'] })
  })

  it('only checks fueling under fueling status and reports Ready now when blockers clear', () => {
    const clear = { aircraft: { ...step, id: 'plane', status: 'ready' as const }, fueling: { ...step, finished: false }, instructors: [] }
    expect(overallReadiness(readinessBlockers(clear, 3, instant(1)))).toEqual({ state: 'ready', at: null, missing: [] })
    for (const status of ['pending', 'out_of_service'] as const) {
      expect(readinessBlockers({ ...clear, aircraft: { ...clear.aircraft, status } }, 3, instant(1)).map(item => item.kind))
        .toEqual(['aircraft'])
    }
    expect(readinessBlockers({ ...clear, aircraft: { ...clear.aircraft, status: 'fueling' },
      fueling: { ...clear.fueling, finished: true } }, 3, instant(1)).map(item => item.kind)).toEqual(['aircraft'])
  })

  it('resets sample history at the Denver operating day and excludes incomplete, negative, and future events', () => {
    const start = operatingDay(instant(0), '08:00').start
    expect(start).toBe(instant(0))
    expect(sampleDurations([
      { startedAt: instant(-1), readyAt: instant(2) },
      { startedAt: instant(0), readyAt: instant(3) },
      { startedAt: instant(2), readyAt: instant(2) },
      { startedAt: instant(4), readyAt: instant(3) },
      { startedAt: null, readyAt: instant(3) },
      { startedAt: instant(5), readyAt: null },
      { startedAt: instant(1), readyAt: instant(11) },
    ], start, instant(10))).toEqual([180000, 0])
  })
})

describe('readiness and weather API', () => {
  let db: DatabaseSync
  let app: FastifyInstance
  let cookies: { canopy_session: string }
  const empty = { entryId: null, version: 0 }
  function token(entry: ReadinessEntry) { return { entryId: entry.id, version: entry.version } }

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
  function call(method: HTTPMethods, path: string, payload?: object) {
    return app.inject({ method, url: '/api' + path, payload, cookies })
  }
  async function readiness() { return (await call('GET', '/readiness')).json<ReadinessView>() }
  async function status() { return (await call('GET', '/status')).json<HubStatus>().weatherHold }
  async function load(id: string) { return (await call('GET', '/manifest')).json<ManifestView>().loads.find(item => item.id === id)! }
  async function create(time = '09:30') {
    const response = await call('POST', '/manifest/loads', { aircraftId: 'demo-aircraft', plannedLocal: `2026-12-05T${time}` })
    expect(response.statusCode).toBe(201)
    return response.json().id as string
  }
  async function transition(id: string, state: string) {
    return call('POST', `/manifest/loads/${id}/transition`, { version: (await load(id)).version, state })
  }

  it('requires authentication and the DZM on every new route', async () => {
    const routes: [HTTPMethods,string][] = [
      ['GET','/readiness'], ['PATCH','/readiness/aircraft/x/status'], ['POST','/readiness/fueling/x/event'],
      ['POST','/readiness/instructor/x/ready'], ['PATCH','/readiness/aircraft/x/estimate'], ['PATCH','/weather-hold'],
    ]
    for (const [method, path] of routes) expect((await app.inject({ method, url: '/api' + path })).statusCode).toBe(401)
    db.exec("INSERT INTO staff_roles (id,staff_id,role) VALUES ('test-pilot','demo-dzm','pilot'); UPDATE accounts SET role='pilot'")
    for (const [method, path] of routes) expect((await call(method, path)).statusCode).toBe(403)
  })

  it('records fueling only on explicit taps and rejects stale or out-of-order writes', async () => {
    const loadId = await create()
    const planeUrl = '/readiness/aircraft/demo-aircraft/status'
    const fuelUrl = '/readiness/fueling/demo-aircraft/event'
    const plane = await call('PATCH', planeUrl, { ...empty, status: 'fueling' })
    expect(plane.statusCode).toBe(200)
    let view = await readiness()
    expect(view.nextLoadId).toBe(loadId)
    expect(view.loads[0].blockers.map(item => item.kind)).toEqual(['aircraft', 'fueling'])
    expect(view.aircraft[0].fueling).toBeNull()
    expect((await call('POST', fuelUrl, { ...empty, action: 'finish' })).json().code).toBe('FUELING_NOT_STARTED')
    const started = (await call('POST', fuelUrl, { ...empty, action: 'start' })).json<ReadinessEntry>()
    expect(started).toMatchObject({ status: 'in_progress', startedAt: expect.stringMatching(/Z$/), readyAt: null, actorName: 'Morgan Vale' })
    expect((await call('POST', fuelUrl, { ...empty, action: 'finish' })).json().code).toBe('VERSION_CONFLICT')
    const finished = (await call('POST', fuelUrl, { ...token(started), action: 'finish' })).json<ReadinessEntry>()
    expect(finished).toMatchObject({ status: 'ready', startedAt: started.startedAt, readyAt: expect.stringMatching(/Z$/) })
    view = await readiness()
    expect(view.loads[0].blockers.map(item => item.kind)).toEqual(['aircraft'])
    const ready = await call('PATCH', planeUrl, { ...token(plane.json()), status: 'ready' })
    expect(ready.statusCode).toBe(200)
    expect((await readiness()).loads[0].estimate.state).toBe('ready')
    expect(db.prepare("SELECT actor_id FROM audit_events WHERE action='fueling_finished'").get()?.actor_id).toBe('demo-dzm')
  })

  it('records manual estimates and keeps a past estimate overdue after saving it', async () => {
    await create()
    const estimate = await call('PATCH', '/readiness/aircraft/demo-aircraft/estimate', { ...empty, estimatedLocal: '2020-01-01T12:00' })
    expect(estimate.statusCode).toBe(200)
    expect((await readiness()).loads[0].estimate).toMatchObject({ state: 'overdue', at: '2020-01-01T19:00:00.000Z', source: 'manual' })
    expect((await call('PATCH', '/readiness/aircraft/demo-aircraft/estimate', { ...empty, estimatedLocal: null })).json().code).toBe('VERSION_CONFLICT')
    const cleared = await call('PATCH', '/readiness/aircraft/demo-aircraft/estimate', { ...token(estimate.json()), estimatedLocal: null })
    expect(cleared.statusCode).toBe(200)
    expect((await readiness()).loads[0].estimate.missing).toContain('Aircraft not ready: no aircraft landing recorded')
  })

  it('uses the actual aircraft landing for a single sample and preserves it on repeated status taps', async () => {
    const id = await create()
    for (const state of ['boarding', 'airborne', 'landed']) expect((await transition(id, state)).statusCode).toBe(200)
    const landed = db.prepare('SELECT landed_at FROM loads WHERE id=?').get(id)?.landed_at
    const path = '/readiness/aircraft/demo-aircraft/status'
    const first = await call('PATCH', path, { ...empty, status: 'ready' })
    expect(first.statusCode).toBe(200)
    expect(first.json()).toMatchObject({ startedAt: landed, readyAt: expect.stringMatching(/Z$/), actorName: 'Morgan Vale' })
    const second = await call('PATCH', path, { ...token(first.json()), status: 'ready' })
    expect(second.json()).toMatchObject({ id: first.json().id, readyAt: first.json().readyAt })
    const down = await call('PATCH', path, { ...token(second.json()), status: 'pending' })
    const back = await call('PATCH', path, { ...token(down.json()), status: 'ready' })
    expect(back.statusCode).toBe(200)
    expect(back.json().startedAt).toBeNull()
    expect(db.prepare("SELECT count(*) AS n FROM readiness_entries WHERE kind='aircraft' AND load_id=? AND ready_at IS NOT NULL").get(id)?.n).toBe(1)
  })

  it('marks a landed instructor not ready and uses the recorded landing without a second entry', async () => {
    const first = await create()
    const second = await create('11:00')
    const instructorId = 'demo-instructor-4'
    const readyUrl = `/readiness/instructor/${instructorId}/ready`
    const initial = (await call('POST', readyUrl, empty)).json<ReadinessEntry>()
    expect(initial.status).toBe('ready')
    const assign = async (id: string) => call('POST', `/manifest/loads/${id}/assignments`, {
      version: (await load(id)).version, personId: instructorId, blockType: 'instructor', parentId: null,
    })
    expect((await assign(first)).statusCode).toBe(201)
    for (const state of ['boarding', 'airborne', 'landed']) expect((await transition(first, state)).statusCode).toBe(200)
    const pending = (await readiness()).returningInstructors.find(item => item.id === instructorId)!.readiness
    expect(pending).toMatchObject({ status: 'pending', readyAt: null, actorName: 'Morgan Vale' })
    expect(pending.startedAt).toBe(db.prepare('SELECT landed_at FROM loads WHERE id=?').get(first)?.landed_at)
    expect((await call('POST', readyUrl, token(initial))).json().code).toBe('VERSION_CONFLICT')
    expect((await transition(first, 'completed')).statusCode).toBe(200)
    expect((await assign(second)).statusCode).toBe(201)
    const blocked = (await readiness()).loads[0]
    expect(blocked.blockers.map(item => item.kind)).toContain('instructor')
    const marked = (await call('POST', readyUrl, token(pending))).json<ReadinessEntry>()
    expect(marked).toMatchObject({ status: 'ready', startedAt: pending.startedAt, readyAt: expect.stringMatching(/Z$/) })
    expect((await readiness()).loads[0].blockers.map(item => item.kind)).not.toContain('instructor')
    expect(db.prepare("SELECT actor_id,occurred_at FROM audit_events WHERE action='instructor_landed'").get()).toMatchObject({
      actor_id: 'demo-dzm', occurred_at: pending.startedAt,
    })
  })

  it('requires a hold reason, applies the operation-wide guard, preserves assignment edits, and audits both actions', async () => {
    const board = await create('09:00')
    const ground = await create('11:00')
    const air = await create('12:00')
    expect((await transition(board, 'boarding')).statusCode).toBe(200)
    expect((await transition(air, 'boarding')).statusCode).toBe(200)
    expect((await transition(air, 'airborne')).statusCode).toBe(200)
    const initial = await status()
    const blank = await call('PATCH', '/weather-hold', { active: true, version: initial.version, reason: ' ' })
    expect(blank.json().code).toBe('HOLD_REASON_REQUIRED')
    const set = await call('PATCH', '/weather-hold', { active: true, version: initial.version, reason: 'Visibility hold' })
    expect(set.statusCode).toBe(200)
    const active = await status()
    expect(active).toMatchObject({ active: true, reason: 'Visibility hold', setBy: 'Morgan Vale', setAt: expect.stringMatching(/Z$/) })
    for (const [id, state] of [[board, 'airborne'], [ground, 'boarding']]) {
      const blocked = await transition(id, state)
      expect(blocked.statusCode).toBe(409)
      expect(blocked.json().code).toBe('WEATHER_HOLD')
    }
    const assignment = await call('POST', `/manifest/loads/${ground}/assignments`, {
      version: (await load(ground)).version, personId: 'demo-customer-5', blockType: 'aff', parentId: null,
    })
    expect(assignment.statusCode).toBe(201)
    expect((await transition(air, 'landed')).statusCode).toBe(200)
    expect((await transition(air, 'completed')).statusCode).toBe(200)
    expect((await call('PATCH', '/weather-hold', { active: false, version: initial.version })).json().code).toBe('VERSION_CONFLICT')
    expect((await call('PATCH', '/weather-hold', { active: false, version: active.version })).statusCode).toBe(200)
    expect((await transition(board, 'airborne')).statusCode).toBe(200)
    expect((await transition(ground, 'boarding')).statusCode).toBe(200)
    const entries = db.prepare("SELECT action,actor_id FROM audit_events WHERE entity='weather' ORDER BY rowid").all()
    expect(entries).toEqual([
      { action: 'weather_hold_set', actor_id: 'demo-dzm' }, { action: 'weather_hold_lifted', actor_id: 'demo-dzm' },
    ])
  })
})
