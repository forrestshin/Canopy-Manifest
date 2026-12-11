import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { denverDay, denverDayRange } from '../../../shared/src/denver-time.js'
import { groupSize } from '../../../shared/src/groups.js'
import type { GroupBooking, GroupCluster, PreferenceGroup, Revision } from '../../../shared/src/groups.js'
import type { Customer } from '../../../shared/src/customers.js'
import { ManifestError } from '../domain/manifest.js'
import type { AuditEntry } from './changes.js'
import { requireVersion } from './changes.js'
import { customerStore } from './customers.js'

type StoredPreference = Omit<PreferenceGroup, 'members'> & { status: 'active' | 'finished' | 'canceled' }
const bookingFields = 'id, name, caller_id AS callerId, status, version'
const preferenceFields = 'id, group_booking_id AS bookingId, name, scheduled_day AS day, color_key AS colorKey, short_label AS shortLabel, version, status'

export function blankPartyName(name: string) {
  return `${name.trim().split(/\s+/u).at(-1)} party`.slice(0, 100)
}

export function groupStore(db: DatabaseSync) {
  const customers = customerStore(db)
  const bookingRow = db.prepare(`SELECT ${bookingFields} FROM group_bookings WHERE id = ?`)
  const preferenceRow = db.prepare(`SELECT ${preferenceFields} FROM preference_groups WHERE id = ?`)
  const dayRows = db.prepare(`SELECT ${preferenceFields} FROM preference_groups WHERE scheduled_day = ? AND status = 'active' ORDER BY created_at, id`)
  const changeMember = db.prepare('UPDATE customers SET preference_group_id = ?, version = version + 1, updated_at = ? WHERE id = ?')
  const touchGroup = db.prepare('UPDATE preference_groups SET version = version + 1, updated_at = ? WHERE id = ?')
  const touchBooking = db.prepare('UPDATE group_bookings SET version = version + 1, updated_at = ? WHERE id = ?')

  function booking(id: string): GroupBooking {
    const row = bookingRow.get(id) as Omit<GroupBooking, 'members'> | undefined
    if (!row) throw new ManifestError(404, 'GROUP_BOOKING_NOT_FOUND', 'This group booking could not be found.')
    return { ...row, members: customers.members('group_booking_id', id) }
  }

  function preference(id: string, version?: number): PreferenceGroup {
    const row = preferenceRow.get(id) as StoredPreference | undefined
    if (!row || row.status !== 'active') throw new ManifestError(404, 'PREFERENCE_GROUP_NOT_FOUND', 'This preference group is no longer active.')
    if (version !== undefined) requireVersion(row, version)
    const { status: _, ...fields } = row
    return { ...fields, members: customers.members('preference_group_id', id).filter(active) }
  }

  function onDay(day: string): PreferenceGroup[] {
    return (dayRows.all(day) as StoredPreference[]).map(row => preference(row.id))
  }

  function summary(group: PreferenceGroup, includeSingleton = false): GroupCluster | null {
    const first = group.members[0]
    if (!first || (!includeSingleton && group.members.length < 2)) return null
    return {
      id: group.id, name: group.name, shortLabel: group.shortLabel, colorKey: group.colorKey,
      earliest: first.scheduledAt, total: group.members.length,
      readyIds: group.members.filter(member => member.eligible && !member.hasActiveAssignment).map(member => member.id),
      notReady: group.members.filter(member => !member.eligible && !member.hasActiveAssignment).length,
      unnamed: group.members.filter(member => member.isPlaceholder).length,
      detailId: group.members.find(member => member.id === (group.bookingId && bookingRow.get(group.bookingId)?.callerId))?.id ?? first.id,
    }
  }

  function active(customer: Customer) {
    return customer.arrivalStatus !== 'canceled'
  }

  function availability(day: string, name: string, except?: string) {
    const current = (dayRows.all(day) as StoredPreference[]).filter(group => group.id !== except)
    const stem = Array.from(name.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '')).slice(0, 3).join('').toUpperCase() || 'GRP'
    const labels = new Set(current.map(group => group.shortLabel))
    let shortLabel = stem
    for (let number = 2; labels.has(shortLabel); number++) shortLabel = stem + number
    const used = new Set(current.map(group => group.colorKey))
    const color = Array.from({ length: 10 }, (_, index) => index).find(key => !used.has(key))
    return { shortLabel, color: color ?? current.length % 10 }
  }

  function openPreference(id: string, bookingId: string | null, day: string, name: string, now: string) {
    const { color, shortLabel } = availability(day, name)
    db.prepare(`INSERT INTO preference_groups(id,group_booking_id,scheduled_day,name,color_key,short_label,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?)`).run(id, bookingId, day, name, color, shortLabel, now, now)
  }

  function releaseCompleted(loadId: string, now: string): AuditEntry[] {
    const affected = db.prepare(`SELECT DISTINCT c.preference_group_id AS id FROM customers c
      JOIN assignments a ON a.customer_id=c.id WHERE a.load_id=? AND c.preference_group_id IS NOT NULL`).all(loadId)
    const counted = db.prepare('SELECT 1 FROM jump_completions WHERE customer_id=? AND voided_at IS NULL AND completed_at>=?')
    const events: AuditEntry[] = []
    for (const { id } of affected) {
      const stored = preferenceRow.get(String(id)) as StoredPreference | undefined
      if (!stored || stored.status === 'canceled') continue
      const members = customers.members('preference_group_id', stored.id).filter(active)
      if (!members.length) continue
      const firstInstant = denverDayRange(stored.day)!.start
      const finished = members.every(person => !person.hasActiveAssignment && Boolean(counted.get(person.id, firstInstant)))
      const status = finished ? 'finished' : 'active'
      if (stored.status === status) continue
      const { color, shortLabel } = status === 'active' ? availability(stored.day, stored.name)
        : { color: stored.colorKey, shortLabel: stored.shortLabel }
      db.prepare(`UPDATE preference_groups SET status=?, color_key=?, short_label=?, version=version+1,
        updated_at=? WHERE id=?`).run(status, color, shortLabel, now, stored.id)
      events.push({ topic: 'customers', action: 'preference_group_' + status, entityId: stored.id,
        before: { status: stored.status }, after: { status } })
    }
    return events
  }

  function changeDay(group: PreferenceGroup, day: string, now: string) {
    const next = availability(day, group.name)
    const used = (dayRows.all(day) as StoredPreference[]).some(person => person.colorKey === group.colorKey)
    const color = used ? next.color : group.colorKey
    const { shortLabel } = next
    db.prepare('UPDATE preference_groups SET scheduled_day=?, color_key=?, short_label=?, version=version+1, updated_at=? WHERE id=?')
      .run(day, color, shortLabel, now, group.id)
  }

  function rename(id: string, name: string, now: string) {
    const current = preference(id)
    const { shortLabel } = availability(current.day, name, id)
    db.prepare('UPDATE preference_groups SET name=?, short_label=?, version=version+1, updated_at=? WHERE id=?')
      .run(name, shortLabel, now, id)
  }

  function member(entry: Revision) {
    const customer = customers.get(entry.id)
    if (!customer) throw new ManifestError(404, 'GROUP_MEMBER_NOT_FOUND', 'A group member could not be found.')
    requireVersion(customer, entry.version)
    return customer
  }

  function setPreference(customer: Customer, target: string | null, now: string) {
    const source = customer.preferenceGroupId
    if (source === target) return
    if (target && (!active(customer) || denverDay(customer.scheduledAt) !== preference(target).day)) {
      throw new ManifestError(409, 'GROUP_DAY_MISMATCH', 'Choose a non-canceled customer scheduled on the same Denver day.')
    }
    changeMember.run(target, now, customer.id)
    if (target) touchGroup.run(now, target)
    if (source) retireEmpty(source, now)
  }

  function retireEmpty(id: string, now: string) {
    db.prepare(`UPDATE preference_groups SET status = CASE WHEN EXISTS (
        SELECT 1 FROM customers WHERE preference_group_id = ? AND arrival_status <> 'canceled'
      ) THEN status ELSE 'finished' END, version = version + 1, updated_at = ? WHERE id = ? AND status = 'active'`)
      .run(id, now, id)
  }

  function placeGuest(party: GroupBooking, caller: Customer, ordinal: number, preferenceId: string | null, now: string) {
    const id = randomUUID()
    db.prepare(`INSERT INTO customers
      (id,name,phone,jump_type,booking_type,scheduled_at,package_id,payment_status,arrival_status,
       group_booking_id,preference_group_id,is_placeholder,uses_group_contact,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,'expected',?,?,1,1,?,?)`)
      .run(id, `Guest ${ordinal}`, caller.phone, caller.jumpType, caller.bookingType, caller.scheduledAt, caller.packageId,
        caller.paymentStatus, party.id, preferenceId, now, now)
    if (preferenceId) touchGroup.run(now, preferenceId)
    return customers.get(id)!
  }

  function limit() {
    return Number(db.prepare("SELECT group_size_limit AS size FROM settings WHERE id = 'default'").get()?.size ?? groupSize.default)
  }

  function validateSize(size: number) {
    if (size < groupSize.min || size > limit()) {
      throw new ManifestError(400, 'GROUP_SIZE_LIMIT', `Choose a group size between ${groupSize.min} and ${limit()}.`)
    }
  }

  function create(caller: Customer, size: number, name: string, now: string) {
    validateSize(size)
    const id = randomUUID()
    const preferenceId = randomUUID()
    db.prepare('INSERT INTO group_bookings(id,name,caller_id,next_guest,created_at,updated_at) VALUES(?,?,?,?,?,?)')
      .run(id, name, caller.id, size + 1, now, now)
    openPreference(preferenceId, id, denverDay(caller.scheduledAt), name, now)
    db.prepare('UPDATE customers SET group_booking_id=?, preference_group_id=? WHERE id=?').run(id, preferenceId, caller.id)
    const party = booking(id)
    for (let index = 2; index <= size; index++) placeGuest(party, caller, index, preferenceId, now)
    return booking(id)
  }

  function add(party: GroupBooking, target: Revision | undefined, now: string) {
    validateSize(party.members.filter(active).length + 1)
    const caller = party.members.find(customer => customer.id === party.callerId)!
    const preferenceId = target ? preference(target.id, target.version).id : caller.preferenceGroupId
    if (preferenceId) {
      const selected = preference(preferenceId)
      if (selected.day !== denverDay(caller.scheduledAt)) {
        throw new ManifestError(409, 'GROUP_DAY_MISMATCH', 'Choose a preference group on the booking day.')
      }
    }
    const ordinal = Number(db.prepare('SELECT next_guest FROM group_bookings WHERE id=?').get(party.id)!.next_guest)
    const guest = placeGuest(party, caller, ordinal, preferenceId, now)
    db.prepare('UPDATE group_bookings SET next_guest=next_guest+1 WHERE id=?').run(party.id)
    return guest
  }

  function bookingStatus(id: string, status: GroupBooking['status'], now: string) {
    db.prepare('UPDATE group_bookings SET status=?, version=version+1, updated_at=? WHERE id=?').run(status, now, id)
  }

  return { booking, preference, onDay, summary, openPreference, changeDay, rename, member, setPreference, retireEmpty, releaseCompleted,
    create, add, limit, validateSize, touchBooking: (id: string, now: string) => touchBooking.run(now, id), bookingStatus }
}
