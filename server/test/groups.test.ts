import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHub } from '../src/api/app.js'
import { openDatabase } from '../src/db/connection.js'
import { migrate } from '../src/db/migrations.js'
import { seed } from '../src/seed/seed.js'
import { demoCredentials } from '../src/seed/demo.js'
import { denverDay, denverLocal } from '../../shared/src/denver-time.js'
import type { Customer } from '../../shared/src/customers.js'
import type { GroupBooking, GroupPlan, PreferenceGroup, Revision } from '../../shared/src/groups.js'
import { buildGroupPlan } from '../src/domain/group-plan.js'
import { workloadStore } from '../src/db/workload.js'

let db: DatabaseSync
let app: Awaited<ReturnType<typeof createHub>>['app']
let cookies: Record<string, string>
const ref = ({ id, version }: Revision) => ({ id, version })
const scheduledLocal = denverLocal(new Date())
const booking = {
  name: 'Fictional Rivera', phone: '303-555-0191', scheduledLocal, bookingType: 'reservation',
  jumpType: 'tandem', packageId: 'demo-tandem', paymentStatus: 'paid',
}
const bookingPath = (id: string) => '/api/groups/bookings/' + id
const preferencePath = (id: string) => '/api/groups/preferences/' + id
const customerPath = (id: string) => '/api/customers/' + id

beforeEach(async () => {
  db = openDatabase(':memory:')
  migrate(db)
  await seed(db, 'fresh')
  ;({ app } = await createHub(db, false, [], { production: false }))
  cookies = await session()
})
afterEach(async () => {
  await app.close()
  db.close()
})

async function session() {
  const login = await app.inject({ method: 'POST', url: '/login', payload: demoCredentials })
  expect(login.statusCode).toBe(303)
  return { canopy_session: login.cookies[0].value }
}
const json = async <T,>(url: string): Promise<T> => {
  const response = await app.inject({ url, cookies })
  expect(response.statusCode).toBe(200)
  return response.json<T>()
}
async function write(method: 'POST' | 'PATCH' | 'PUT', url: string, payload: object, status = 200, acting = cookies) {
  const response = await app.inject({ method, url, payload, cookies: acting })
  expect(response.statusCode, response.body).toBe(status)
  return response
}
async function party(size = 3, details = {}) {
  const response = await write('POST', '/api/customers', { ...booking, groupSize: size, ...details }, 201)
  const caller = response.json<Customer>()
  return json<GroupBooking>(bookingPath(caller.groupBookingId!))
}
async function checkIn(member: Customer, weightLb = 168) {
  return (await write('PATCH', customerPath(member.id) + '/check-in', {
    version: member.version, arrived: true, waiverSigned: true, paymentStatus: 'paid', weightLb,
  })).json<Customer>()
}
async function nameGuest(member: Customer, name: string) {
  return (await write('PATCH', '/api/groups/guests/' + member.id, { version: member.version, name })).json<Customer>()
}
async function preferenceOf(group: GroupBooking) {
  return json<PreferenceGroup>(preferencePath(group.members.find(member => member.id === group.callerId)!.preferenceGroupId!))
}

describe('group booking', () => {
  it('creates inherited placeholders and converts them in place only through guest naming', async () => {
    const group = await party(5, { packageId: 'demo-ultimate', paymentStatus: 'owes' })
    expect(group.name).toBe('Rivera party')
    expect(group.members).toHaveLength(5)
    const guests = group.members.filter(member => member.isPlaceholder)
    expect(guests.map(member => member.name).sort()).toEqual([2, 3, 4, 5].map(number => `Guest ${number} · Rivera party`))
    for (const guest of guests) {
      expect(guest).toMatchObject({ phone: booking.phone, usesGroupContact: true, packageId: 'demo-ultimate',
        jumpType: 'tandem', paymentStatus: 'owes', eligible: false })
      expect(guest.missingPrerequisites).toContain('Guest name')
    }
    const guest = await checkIn(guests[0])
    expect(guest.missingPrerequisites).toEqual(['Guest name'])
    expect(guest.eligible).toBe(false)
    const named = await nameGuest(guest, 'Morgan Rivera')
    expect(named).toMatchObject({ id: guest.id, eligible: true, isPlaceholder: false, name: 'Morgan Rivera' })
    const detail = await json<{ history: { action: string }[] }>(customerPath(named.id))
    expect(detail.history.map(event => event.action)).toEqual(['guest_named', 'check_in_updated', 'created'])
    const { bookingType: _bookingType, ...editable } = booking
    const upgraded = (await write('PUT', customerPath(named.id), {
      ...editable, name: named.name, jumpType: 'aff', packageId: 'demo-aff', version: named.version,
    })).json<Customer>()
    expect(upgraded.jumpType).toBe('aff')
    await write('PUT', customerPath(named.id), {
      ...editable, name: named.name, jumpType: 'aff', packageId: 'demo-ultimate', version: upgraded.version,
    }, 400)
  })

  it('limits size, adds monotonically numbered guests, removes without deleting, and updates group defaults', async () => {
    const settings = (await json<{ settings: object }>('/api/admin')).settings
    await write('PATCH', '/api/admin/settings', { ...settings, groupSizeLimit: 3 })
    await write('POST', '/api/customers', { ...booking, groupSize: 4 }, 400)
    const group = await party(3)
    const url = bookingPath(group.id)
    await write('PATCH', url, { version: group.version, action: 'add' }, 400)
    const guest = group.members.find(member => member.isPlaceholder)!
    await write('PATCH', url, { version: group.version, action: 'remove', member: ref(guest) })
    let updated = await json<GroupBooking>(url)
    expect(updated.members.find(member => member.id === guest.id)?.arrivalStatus).toBe('canceled')
    await write('PATCH', url, { version: updated.version, action: 'add' })
    updated = await json<GroupBooking>(url)
    expect(updated.members.find(member => member.name.startsWith('Guest 4'))?.isPlaceholder).toBe(true)
    await write('PATCH', url, { version: updated.version, action: 'defaults', packageId: 'demo-photos', paymentStatus: 'owes',
      members: updated.members.filter(member => member.arrivalStatus !== 'canceled').map(ref) })
    updated = await json<GroupBooking>(url)
    expect(updated.members.filter(member => member.arrivalStatus !== 'canceled')
      .every(member => member.paymentStatus === 'owes' && member.packageId === 'demo-photos')).toBe(true)
  })

  it('reschedules active members, keeps single cancellations local, and can dissolve or cancel', async () => {
    let group = await party()
    const url = bookingPath(group.id)
    const guest = group.members.find(member => member.isPlaceholder)!
    await write('POST', customerPath(guest.id) + '/cancel', { version: guest.version })
    group = await json<GroupBooking>(url)
    expect(group.status).toBe('active')
    const date = '2028-01-10T11:00'
    await write('PATCH', url, { action: 'reschedule', version: group.version, scheduledLocal: date,
      members: group.members.filter(member => member.arrivalStatus !== 'canceled').map(ref) })
    group = await json<GroupBooking>(url)
    expect(group.members.filter(member => member.arrivalStatus !== 'canceled').map(member => denverLocal(member.scheduledAt)))
      .toEqual([date, date])
    expect((await preferenceOf(group)).day).toBe(date.slice(0, 10))
    await write('PATCH', url, { action: 'dissolve', version: group.version,
      members: group.members.filter(member => member.arrivalStatus !== 'canceled').map(ref) })
    group = await json<GroupBooking>(url)
    expect(group.status).toBe('dissolved')
    expect(group.members.filter(member => member.arrivalStatus !== 'canceled')).toHaveLength(2)
    expect(group.members.filter(member => member.arrivalStatus !== 'canceled').every(member => !member.preferenceGroupId)).toBe(true)
    const another = await party(2)
    await write('PATCH', bookingPath(another.id), { action: 'cancel', version: another.version, members: another.members.map(ref) })
    expect((await json<GroupBooking>(bookingPath(another.id))).members.every(member => member.arrivalStatus === 'canceled')).toBe(true)
  })
})

describe('preference membership', () => {
  it('splits, renames, adds cross-booking, merges and leaves with one group per person', async () => {
    const group = await party()
    let first = await preferenceOf(group)
    const guest = first.members.find(member => member.isPlaceholder)!
    let second = (await write('POST', '/api/groups/preferences', { name: 'Rivera later', member: ref(guest), from: ref(first) })).json<PreferenceGroup>()
    expect(second.members[0].groupMark).toBeNull()
    expect(second.shortLabel).not.toBe(first.shortLabel)
    await write('PATCH', preferencePath(second.id), { action: 'rename', name: 'Later group', version: second.version })
    second = await json<PreferenceGroup>(preferencePath(second.id))
    expect(second.name).toBe('Later group')
    const outside = (await write('POST', '/api/customers', { ...booking, name: 'Outside Booking' }, 201)).json<Customer>()
    await write('PATCH', preferencePath(second.id), { action: 'move', member: ref(outside), version: second.version })
    second = await json<PreferenceGroup>(preferencePath(second.id))
    expect(second.members.every(member => member.groupMark?.id === second.id)).toBe(true)
    first = await json<PreferenceGroup>(preferencePath(first.id))
    await write('PATCH', preferencePath(first.id), { action: 'merge', source: ref(second), members: second.members.map(ref), version: first.version })
    first = await json<PreferenceGroup>(preferencePath(first.id))
    expect(first.members).toHaveLength(4)
    const joined = first.members.find(member => member.id === outside.id)!
    expect(joined.groupBookingId).toBeNull()
    await write('PATCH', preferencePath(first.id), { action: 'leave', member: ref(joined), version: first.version })
    expect((await json<{ customer: Customer }>(customerPath(outside.id))).customer.preferenceGroupId).toBeNull()
  })

  it('reserves the first free color, reuses past ten, and frees a canceled preference color', async () => {
    const bookings = []
    const colors = []
    for (let index = 0; index < 11; index++) {
      const group = await party(2, { groupName: 'Alpha ' + index })
      bookings.push(group)
      colors.push(await preferenceOf(group))
    }
    expect(colors.map(group => group.colorKey)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0])
    expect(new Set(colors.map(group => group.shortLabel)).size).toBe(11)
    await write('PATCH', bookingPath(bookings[1].id), { action: 'cancel', version: bookings[1].version,
      members: bookings[1].members.map(ref) })
    expect((await preferenceOf(await party(2))).colorKey).toBe(1)
  })
})

describe('placement', () => {
  async function readyParty() {
    const group = await party(4, { packageId: 'demo-ultimate' })
    await checkIn(group.members.find(member => member.id === group.callerId)!, 231)
    const guests = group.members.filter(member => member.isPlaceholder)
    await checkIn(await nameGuest(guests[0], 'Ready Rivera'), 148)
    await checkIn(await nameGuest(guests[1], 'Robin Rivera'), 185)
    return preferenceOf(group)
  }

  it('plans with the existing fit and ranking, then rolls back an invalid row, places and undoes atomically', async () => {
    const group = await readyParty()
    const load = 'demo-load-1'
    const path = `/api/manifest/loads/${load}/groups/${group.id}`
    const plan = await json<GroupPlan>(path + '/plan')
    const chosen = plan.rows.filter(row => row.checked)
    expect(chosen).toHaveLength(3)
    expect(plan.rows.find(row => !row.checked)?.reason).toContain('Guest name')
    expect(plan.instructors.map(person => person.tier)).toEqual([1, 1, 2])
    expect(chosen.every(row => row.fit?.includes('workload') || row.fit?.includes('weight'))).toBe(true)
    expect(chosen.flatMap(row => row.warnings)).toEqual(expect.arrayContaining([expect.stringMatching(/Overweight/i), 'Media flyer needed']))
    const choices = chosen.map(row => ({ member: ref(row.member), instructor: ref(row.instructor!),
      flyer: row.flyer ? ref(row.flyer) : undefined }))
    const body = { loadVersion: plan.load.version, groupVersion: plan.group.version, choices }
    const auditCount = db.prepare("SELECT count(*) AS n FROM audit_events WHERE action='group_placement_applied'")
    await write('POST', path + '/place', { ...body, choices: [choices[0], { ...choices[1], instructor: choices[0].instructor }] }, 409)
    expect(db.prepare('SELECT 1 FROM assignments').get()).toBeUndefined()
    expect(auditCount.get()?.n).toBe(0)
    const other = await session()
    const receipt = (await write('POST', path + '/place', body)).json<{ undoId: string; loadVersion: number; count: number }>()
    expect(receipt.count).toBe(3)
    expect(auditCount.get()?.n).toBe(1)
    const conflict = await write('POST', path + '/place', body, 409, other)
    expect(conflict.json().message).toContain('changed')
    expect(db.prepare("SELECT count(*) AS n FROM assignments WHERE state='active'").get()?.n).toBe(8)
    await write('POST', `/api/manifest/loads/${load}/groups/undo`, { undoId: receipt.undoId, loadVersion: receipt.loadVersion })
    expect(db.prepare("SELECT 1 FROM assignments WHERE state='active'").get()).toBeUndefined()
  })

  it('preserves existing empty instructor slots and proposes sport blocks within capacity', async () => {
    const group = await readyParty()
    const [first, second, third] = group.members.filter(member => member.eligible)
    const snapshot = workloadStore(db).workload(new Date().toISOString())
    const ranked = snapshot.find(person => person.tier === 1)!
    const plan = buildGroupPlan({
      group, load: { id: 'load', version: 1, sequence: 1 }, seatsLeft: 3,
      members: [first, { ...second, jumpType: 'fun_jumper' as const }, { ...third, jumpType: 'aff' as const }]
        .map(member => ({ ...member, media: { photos: false, video: false, flyer: false }, waitingAt: member.scheduledAt })),
      workload: [{ ...ranked, status: 'assigned' }], emptyInstructorSlots: new Map([[ranked.id, 'existing']]),
      overlapping: new Set(), restricted: new Set(), flyers: [], includeOptIn: false,
      warnings: () => ['Advisory'],
    })
    expect(plan.rows.map(row => row.checked)).toEqual([true, true, true])
    expect(plan.rows[0].instructor?.assignmentId).toBe('existing')
    expect(plan.rows.slice(1).every(row => !row.instructor)).toBe(true)
  })
})

it('protects every new group route before validating payloads', async () => {
  const routes = [
    ['GET', '/api/groups'], ['GET', '/api/groups/bookings/id'], ['GET', '/api/groups/preferences/id'],
    ['PATCH', '/api/groups/guests/id'], ['PATCH', '/api/groups/bookings/id'],
    ['POST', '/api/groups/preferences'], ['PATCH', '/api/groups/preferences/id'],
    ['GET', '/api/manifest/loads/id/groups/id/plan'], ['POST', '/api/manifest/loads/id/groups/id/place'],
    ['POST', '/api/manifest/loads/id/groups/undo'], ['POST', '/api/admin/demo-tools/groups'],
  ] as const
  for (const [method, url] of routes) expect((await app.inject({ method, url })).statusCode).toBe(401)
  db.exec("INSERT INTO staff_roles(id,staff_id,role) VALUES('groups-pilot','demo-dzm','pilot'); UPDATE accounts SET role='pilot'")
  for (const [method, url] of routes) expect((await app.inject({ method, url, cookies })).statusCode).toBe(403)
})

it('seeds repeatable groups and creates fictional demo groups with named and unnamed guests', async () => {
  const clock = new Date()
  await seed(db, 'fresh', clock, { includeGroups: true })
  await seed(db, 'fresh', clock, { includeGroups: true })
  const rows = db.prepare('SELECT id FROM group_bookings').all()
  expect(rows).toHaveLength(3)
  const sizes = await Promise.all(rows.map(row => json<GroupBooking>(bookingPath(String(row.id)))))
  expect(sizes.map(group => group.members.length).sort()).toEqual([3, 4, 5])
  expect(sizes.find(group => group.members.length === 5)?.members.filter(member => member.isPlaceholder)).toHaveLength(2)
  expect(sizes.find(group => group.members.length === 3)?.members.every(member => member.eligible)).toBe(true)
  expect((await json<{ preferences: PreferenceGroup[] }>('/api/groups')).preferences.every(group => group.day === denverDay(clock))).toBe(true)
  await write('POST', '/api/admin/demo-tools/groups', { count: 5 })
  expect(db.prepare('SELECT count(*) AS n FROM group_bookings').get()?.n).toBe(4)
})

it('releases a preference color after every member completes a jump', async () => {
  const booking = await party(2, { jumpType: 'aff', packageId: 'demo-aff' })
  const caller = booking.members.find(member => member.id === booking.callerId)!
  const guest = booking.members.find(member => member.isPlaceholder)!
  await checkIn(caller)
  await checkIn(await nameGuest(guest, 'Sage Rivera'))
  const group = await preferenceOf(booking)
  const load = '/api/manifest/loads/demo-load-1'
  const path = load + '/groups/' + group.id
  const plan = await json<GroupPlan>(path + '/plan')
  const receipt = (await write('POST', path + '/place', { loadVersion: plan.load.version, groupVersion: plan.group.version,
    choices: plan.rows.map(row => ({ member: ref(row.member) })) })).json<{ loadVersion: number }>()
  let version = receipt.loadVersion
  for (const state of ['boarding', 'airborne', 'landed', 'completed']) {
    version = (await write('POST', load + '/transition', { version, state })).json<{ version: number }>().version
  }
  expect(db.prepare('SELECT status FROM preference_groups WHERE id=?').get(group.id)?.status).toBe('finished')
  expect((await preferenceOf(await party(2))).colorKey).toBe(group.colorKey)
})

it('uses proposed committed weights in later fit and leaves members unchecked when seats or instructors run out', async () => {
  const group = await party(5)
  const values = await Promise.all(group.members.map(async (member, index) => {
    const named = member.isPlaceholder ? await nameGuest(member, 'Fit ' + index) : member
    return checkIn(named, 120 + index * 25)
  }))
  const roster = workloadStore(db).workload(new Date().toISOString())
  const inputs = {
    group: await preferenceOf(group), load: { id: 'load', version: 1, sequence: 1 }, seatsLeft: 6,
    members: values.map((member, index) => ({ ...member, waitingAt: String(index) })),
    workload: roster, emptyInstructorSlots: new Map<string, string>(), overlapping: new Set<string>(), restricted: new Set<string>(),
    flyers: [], includeOptIn: false, warnings: () => [],
  }
  const plan = buildGroupPlan(inputs)
  const first = [...plan.rows].find(row => row.instructor?.id === plan.instructors[0].id)!
  expect(values.find(item => item.id === first.member.id)?.weightLb).toBe(170)
  const second = plan.rows.find(row => row.instructor?.id === plan.instructors[1].id)!
  expect(values.find(item => item.id === second.member.id)?.weightLb).toBeGreaterThan(170)
  expect(plan.rows.filter(row => row.reason === 'No available instructor')).toHaveLength(2)
  const limited = buildGroupPlan({ ...inputs, seatsLeft: 2 })
  expect(limited.rows.filter(row => row.checked)).toHaveLength(1)
  expect(limited.rows.some(row => row.reason === 'No seat left')).toBe(true)
})

it('suggests the least-used flyer by name and keeps proposals unchanged when warnings appear', async () => {
  const group = await party(3, { packageId: 'demo-ultimate' })
  const members = await Promise.all(group.members.map(async (member, index) =>
    checkIn(member.isPlaceholder ? await nameGuest(member, 'Flyer ' + index) : member, 150 + index * 20)))
  const inputs = {
    group: await preferenceOf(group), load: { id: 'load', version: 1, sequence: 1 }, seatsLeft: 12,
    members: members.map((member, index) => ({ ...member, waitingAt: String(index) })),
    workload: workloadStore(db).workload(new Date().toISOString()), emptyInstructorSlots: new Map<string, string>(),
    overlapping: new Set<string>(), restricted: new Set<string>(), includeOptIn: false,
    flyers: [
      { id: 'busy', name: 'Avery Busy', version: 1, assignmentsToday: 3 },
      { id: 'zed', name: 'Zed Free', version: 1, assignmentsToday: 0 },
      { id: 'amy', name: 'Amy Free', version: 1, assignmentsToday: 0 },
      { id: 'bea', name: 'Bea Free', version: 1, assignmentsToday: 1 },
    ],
  }
  const quiet = buildGroupPlan({ ...inputs, warnings: () => [] })
  const loud = buildGroupPlan({ ...inputs, warnings: () => ['Maximum passenger weight', 'Back-to-back'] })
  const proposal = (plan: GroupPlan) => plan.rows.map(row => [row.member.id, row.instructor?.id, row.flyer?.id, row.checked])
  expect(proposal(loud)).toEqual(proposal(quiet))
  expect(quiet.rows.map(row => row.flyer?.id).sort()).toEqual(['amy', 'bea', 'zed'])
  expect(loud.rows.find(row => row.instructor)?.warnings).toContain('Back-to-back')
})
