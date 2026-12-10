import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance, HTTPMethods } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BookingInput, Customer, CustomerDetail, TrayPerson } from '../../shared/src/customers.js'
import { denverDay, denverDayRange, fromDenverLocal } from '../../shared/src/denver-time.js'
import { createHub } from '../src/api/app.js'
import { openDatabase } from '../src/db/connection.js'
import { migrate } from '../src/db/migrations.js'
import { assessCheckIn } from '../src/domain/check-in.js'
import { demoCredentials } from '../src/seed/demo.js'
import { seed } from '../src/seed/seed.js'

const booked: BookingInput = {
  name: 'Example Rivera',
  phone: '303-555-0199',
  jumpType: 'tandem',
  scheduledLocal: '2026-08-19T08:30',
  packageId: 'demo-tandem',
  paymentStatus: 'owes',
}
const checkedIn = { arrived: true, weightLb: 225, waiverSigned: true, paymentStatus: 'paid', version: 1 }
const checklist = { arrivalStatus: 'arrived', weightLb: 205, weighedAt: '2026-08-19T15:30:00.000Z', waiverSigned: true, paymentStatus: 'paid' } as const

describe('check-in evaluation', () => {
  it.each([
    [{ arrivalStatus: 'expected' }, 'Arrival'],
    [{ arrivalStatus: 'canceled' }, 'Arrival'],
    [{ weightLb: null }, 'Measured weight'],
    [{ weighedAt: null }, 'Measured weight'],
    [{ waiverSigned: false }, 'Signed waiver'],
    [{ paymentStatus: 'owes' }, 'Paid status'],
  ] as const)('reports the missing prerequisite for %j', (override, expected) => {
    expect(assessCheckIn({ ...checklist, ...override }, 220)).toMatchObject({
      eligible: false, missingPrerequisites: [expected],
    })
  })

  it('reports all missing items and treats the threshold itself as within the limit', () => {
    expect(assessCheckIn({ ...checklist, arrivalStatus: 'expected', waiverSigned: false, paymentStatus: 'owes',
      weightLb: null, weighedAt: null }, 220).missingPrerequisites)
      .toEqual(['Arrival', 'Measured weight', 'Signed waiver', 'Paid status'])
    expect(assessCheckIn({ ...checklist, weightLb: 220 }, 220)).toEqual({
      eligible: true, missingPrerequisites: [], overweight: false,
    })
    expect(assessCheckIn({ ...checklist, weightLb: 221 }, 220)).toEqual({
      eligible: true, missingPrerequisites: [], overweight: true,
    })
  })
})

describe('Denver booking time', () => {
  it('rejects invalid calendar and missing DST times, and uses the earlier repeated hour', () => {
    expect(fromDenverLocal('2026-02-30T09:00')).toBeNull()
    expect(fromDenverLocal('2026-03-08T02:30')).toBeNull()
    expect(fromDenverLocal('2026-11-01T01:30')).toBe('2026-11-01T07:30:00.000Z')
    expect(denverDayRange('2026-03-08')).toEqual({ start: '2026-03-08T07:00:00.000Z', end: '2026-03-09T06:00:00.000Z' })
    expect(denverDayRange('2026-11-01')).toEqual({ start: '2026-11-01T06:00:00.000Z', end: '2026-11-02T07:00:00.000Z' })
  })
})

describe('customer API', () => {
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

  async function create(bookingType: 'reservation' | 'walk_in' = 'reservation', input = booked) {
    const response = await app.inject({ method: 'POST', url: '/api/customers', payload: { ...input, bookingType }, cookies })
    expect(response.statusCode).toBe(201)
    const customer = response.json<Customer>()
    expect(response.headers.location).toBe(`/api/customers/${customer.id}`)
    return customer
  }

  it('protects every Phase 2 route from unauthenticated and non-DZM access', async () => {
    const routes: [HTTPMethods, string][] = [
      ['GET', '/api/customers'], ['GET', '/api/customers/demo-customer-1'], ['GET', '/api/packages'],
      ['GET', '/api/today'], ['GET', '/api/tray'], ['POST', '/api/customers'],
      ['PUT', '/api/customers/demo-customer-1'], ['PATCH', '/api/customers/demo-customer-1/check-in'],
      ['PATCH', '/api/customers/demo-customer-1/media-package'],
      ['POST', '/api/customers/demo-customer-1/cancel'],
    ]
    for (const [method, url] of routes) expect((await app.inject({ method, url })).statusCode).toBe(401)
    db.exec(`
      INSERT INTO staff_roles (id, staff_id, role) VALUES ('desk-role', 'demo-dzm', 'front_desk');
      UPDATE accounts SET role = 'front_desk' WHERE id = 'demo-account';
    `)
    for (const [method, url] of routes) expect((await app.inject({ method, url, cookies })).statusCode).toBe(403)
  })

  it('applies customer filters in combination and rejects invalid filter values', async () => {
    const person = await create('walk_in', { ...booked, packageId: 'demo-photos' })
    const query = '/api/customers?name=Rivera&date=2026-08-19&status=missing&jump=tandem&media=P&paid=owes'
    const matches = await app.inject({ url: query, cookies })
    expect(matches.json().customers.map((row: Customer) => row.id)).toEqual([person.id])
    expect((await app.inject({ url: query.replace('status=missing', 'status=ready'), cookies })).json().customers).toEqual([])
    expect((await app.inject({ url: query.replace('media=P', 'media=X'), cookies })).statusCode).toBe(400)
    for (const filter of ['N', 'none']) {
      const { customers } = (await app.inject({ url: `/api/customers?media=${filter}`, cookies })).json()
      expect(customers.map((item: { id: string }) => item.id)).toEqual(['demo-customer-9', 'demo-customer-12'])
    }
  })

  it('versions and audits media changes while preserving assignments and enforcing flyer rules', async () => {
    await seed(db, 'history')
    const change = (id: number, packageId: string, version: number, paymentStatus = 'paid') => app.inject({
      method: 'PATCH', url: `/api/customers/demo-customer-${id}/media-package`, cookies,
      payload: { packageId, version, paymentStatus },
    })
    const versionOf = (id: number) => Number(db.prepare('SELECT version FROM customers WHERE id=?').get(`demo-customer-${id}`)?.version)
    const assignedVersion = versionOf(13)
    const downgrade = await change(13, 'demo-video', assignedVersion)
    expect(downgrade.json()).toMatchObject({ version: assignedVersion + 1, media: { flyer: false }, hasActiveAssignment: true })
    const upgrade = await change(13, 'demo-ultimate', assignedVersion + 1, 'owes')
    expect(upgrade.json()).toMatchObject({ version: assignedVersion + 2, media: { flyer: true }, hasActiveAssignment: true,
      eligible: false, paymentStatus: 'owes' })
    expect((await change(13, 'demo-photos', assignedVersion)).json().code).toBe('VERSION_CONFLICT')
    const history = (await app.inject({ url: '/api/customers/demo-customer-13', cookies })).json<CustomerDetail>().history
    expect(history[0]).toMatchObject({ action: 'media_package_updated', before: { packageId: 'demo-video' },
      after: { packageId: 'demo-ultimate', paymentStatus: 'owes' } })
    expect((await change(3, 'demo-video', versionOf(3))).json().code).toBe('MEDIA_FLYER_ATTACHED')
    expect((await change(2, 'demo-video', versionOf(2))).statusCode).toBe(200)
    expect((await change(2, 'demo-ultimate', versionOf(2))).json().code).toBe('LOAD_ALREADY_AIRBORNE')
    db.exec("UPDATE loads SET state='created' WHERE id='demo-load-1'; UPDATE assignments SET state='active' WHERE load_id='demo-load-1'")
    expect((await change(2, 'demo-ultimate', versionOf(2))).json().code).toBe('LOAD_ALREADY_AIRBORNE')
  })

  it('creates a phone reservation and an arrived walk-in and serves the package prices', async () => {
    const reservation = await create()
    expect(reservation).toMatchObject({ arrivalStatus: 'expected', eligible: false, version: 1,
      scheduledAt: '2026-08-19T14:30:00.000Z', packageName: 'Tandem Jump', priceCents: 23500 })
    const walkIn = await create('walk_in', { ...booked, name: 'Taylor Sample', paymentStatus: 'paid' })
    expect(walkIn).toMatchObject({ arrivalStatus: 'arrived', eligible: false,
      missingPrerequisites: ['Measured weight', 'Signed waiver'] })
    const packages = (await app.inject({ url: '/api/packages', cookies })).json().packages
    expect(packages).toHaveLength(8)
    expect(packages.every((item: { priceCents: number }) => Number.isInteger(item.priceCents))).toBe(true)
  })

  it('searches by name and Denver date and puts today’s arrivals on Today', async () => {
    const late = await create('reservation', { ...booked, scheduledLocal: '2026-08-19T23:45' })
    await create('reservation', { ...booked, scheduledLocal: '2026-08-20T00:00' })
    const search = (await app.inject({ url: '/api/customers?name=RIVERA+Example&date=2026-08-19', cookies })).json()
    expect(search.customers.map((customer: Customer) => customer.id)).toEqual([late.id])
    expect((await app.inject({ url: '/api/customers?date=2026-02-30', cookies })).statusCode).toBe(400)
    const today = (await app.inject({ url: '/api/today', cookies })).json()
    expect(today.date).toBe(denverDay(new Date()))
    expect(today.customers).toContainEqual(expect.objectContaining({ id: 'demo-customer-1', eligible: false }))
  })

  it('validates booking data and the referenced package on the server', async () => {
    for (const patch of [{ scheduledLocal: '2026-03-08T02:30' }, { packageId: 'unknown' }, { phone: '---- --' }, { name: '   ' }]) {
      const response = await app.inject({ method: 'POST', url: '/api/customers', cookies,
        payload: { ...booked, bookingType: 'reservation', ...patch },
      })
      expect(response.statusCode).toBe(400)
    }
  })

  it('rejects out-of-range, fractional, and string weights, then records a valid measurement in UTC', async () => {
    const customer = await create()
    const url = `/api/customers/${customer.id}/check-in`
    for (const weightLb of [39, 501, 145.5, '150']) {
      const response = await app.inject({ method: 'PATCH', url, cookies, payload: { ...checkedIn, weightLb } })
      expect(response.statusCode).toBe(400)
    }
    const response = await app.inject({ method: 'PATCH', url, cookies, payload: { ...checkedIn, weightLb: 500 } })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({
      weightLb: 500, weighedAt: expect.stringMatching(/T.*Z$/), eligible: true, missingPrerequisites: [], overweight: true, version: 2,
    })
    const cleared = await app.inject({ method: 'PATCH', url, cookies, payload: { ...checkedIn, version: 2, weightLb: null } })
    expect(cleared.statusCode).toBe(200)
    expect(cleared.json()).toMatchObject({ weightLb: null, weighedAt: null, missingPrerequisites: ['Measured weight'] })
  })

  it('uses the current weight setting for both the customer record and the tray', async () => {
    const url = '/api/customers/demo-customer-3'
    expect((await app.inject({ url, cookies })).json().customer).toMatchObject({ weightLb: 232, overweight: true })
    db.exec("UPDATE settings SET overweight_limit_lb = 240 WHERE id = 'default'")
    expect((await app.inject({ url, cookies })).json().customer).toMatchObject({ eligible: true, overweight: false, overweightLimitLb: 240 })
    const tray = (await app.inject({ url: '/api/tray', cookies })).json().people as TrayPerson[]
    expect(tray).toContainEqual(expect.objectContaining({ id: 'demo-customer-3', overweight: false }))
  })

  it('audits rescheduling and cancellation without deleting a booking or storing personal fields in summaries', async () => {
    const customer = await create()
    const url = `/api/customers/${customer.id}`
    const update = await app.inject({ method: 'PUT', url, cookies,
      payload: { ...booked, name: 'Corrected Rivera', scheduledLocal: '2026-08-20T09:15', version: 1 },
    })
    expect(update.statusCode).toBe(200)
    expect(update.json()).toMatchObject({ name: 'Corrected Rivera', scheduledAt: '2026-08-20T15:15:00.000Z', version: 2 })
    const cancel = await app.inject({ method: 'POST', url: url + '/cancel', cookies, payload: { version: 2 } })
    expect(cancel.statusCode).toBe(200)
    expect(cancel.json()).toMatchObject({ arrivalStatus: 'canceled', version: 3 })
    const detail = (await app.inject({ url, cookies })).json<CustomerDetail>()
    expect(detail.customer.id).toBe(customer.id)
    expect(detail.history.map(event => event.action)).toEqual(['canceled', 'rescheduled', 'created'])
    expect(detail.history[0]).toMatchObject({ actorName: 'Morgan Vale', before: { arrivalStatus: 'expected' }, after: { arrivalStatus: 'canceled' } })
    expect(detail.history[1]).toMatchObject({ before: { scheduledAt: '2026-08-19T14:30:00.000Z' },
      after: { scheduledAt: '2026-08-20T15:15:00.000Z' } })
    expect(JSON.stringify(detail.history)).not.toContain('Rivera')
    expect(JSON.stringify(detail.history)).not.toContain(booked.phone)
    const editCanceled = await app.inject({ method: 'PATCH', url: url + '/check-in', cookies, payload: { ...checkedIn, version: 3 } })
    expect(editCanceled.json()).toMatchObject({ code: 'BOOKING_CANCELED' })
  })

  it('rejects stale booking, check-in, and cancel mutations using one shared record version', async () => {
    const customer = await create()
    const url = `/api/customers/${customer.id}`
    const first = await app.inject({ method: 'PATCH', url: url + '/check-in', cookies, payload: checkedIn })
    expect(first.statusCode).toBe(200)
    const stale = [
      await app.inject({ method: 'PUT', url, cookies, payload: { ...booked, version: 1 } }),
      await app.inject({ method: 'PATCH', url: url + '/check-in', cookies, payload: checkedIn }),
      await app.inject({ method: 'POST', url: url + '/cancel', cookies, payload: { version: 1 } }),
    ]
    for (const response of stale) {
      expect(response.statusCode).toBe(409)
      expect(response.json()).toMatchObject({ code: 'VERSION_CONFLICT', currentVersion: 2 })
    }
    const { history } = (await app.inject({ url, cookies })).json<CustomerDetail>()
    expect(history.map(event => event.action)).toEqual(['check_in_updated', 'created'])
    expect(history[0].after).toMatchObject({ weightRecorded: true })
    expect(history[0].after).not.toHaveProperty('weightLb')
  })

  it('includes only eligible unassigned customers and available unassigned instructors and media flyers', async () => {
    db.exec(`
      UPDATE staff SET availability = 'on_break' WHERE id = 'demo-instructor-4';
      UPDATE staff SET availability = 'unavailable' WHERE id = 'demo-media-2';
      INSERT INTO loads (id, aircraft_id, sequence) VALUES ('example', 'demo-aircraft', 1);
      INSERT INTO assignments (id,load_id,staff_id,block_type) VALUES ('i','example','demo-instructor-1','instructor');
      INSERT INTO assignments (id,load_id,customer_id,block_type) VALUES ('a','example','demo-customer-4','fun_jumper');
      INSERT INTO assignments (id,load_id,customer_id,block_type,state) VALUES ('old','example','demo-customer-5','aff','canceled');
    `)
    const tray = (await app.inject({ url: '/api/tray', cookies })).json().people as TrayPerson[]
    expect(tray.map(person => person.id).sort()).toEqual([
      'demo-customer-13', 'demo-customer-2', 'demo-customer-3', 'demo-customer-5', 'demo-instructor-2', 'demo-instructor-3', 'demo-media-1',
    ])
    expect(tray).toContainEqual(expect.objectContaining({ id: 'demo-media-1', blockType: 'media_flyer' }))
    expect(tray).toContainEqual(expect.objectContaining({ id: 'demo-customer-5', blockType: 'aff' }))
    const assigned = await app.inject({ method: 'POST', url: '/api/customers/demo-customer-4/cancel', cookies, payload: { version: 1 } })
    expect(assigned.statusCode).toBe(409)
    expect(assigned.json().code).toBe('ACTIVE_ASSIGNMENT')
  })
})
