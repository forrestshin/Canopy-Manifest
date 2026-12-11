import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'
import { denverDay, fromDenverLocal } from '../../../shared/src/denver-time.js'
import type { Customer } from '../../../shared/src/customers.js'
import { mediaChangeRestriction, paymentStatuses } from '../../../shared/src/customers.js'
import type { GroupBookingChange, PreferenceChange, Revision } from '../../../shared/src/groups.js'
import { ManifestError } from '../domain/manifest.js'
import type { AuditEntry, createChangeWriter } from '../db/changes.js'
import { requireVersion } from '../db/changes.js'
import { customerStore, customerSummary } from '../db/customers.js'
import { groupStore } from '../db/groups.js'
import { identifier, objectSchema, revision, text } from './validation.js'

const params = objectSchema({ id: identifier })
const reference = objectSchema({ id: identifier, version: revision })
const references = { type: 'array', maxItems: 100, items: reference }
const action = (value: string, fields: object = {}, required = Object.keys(fields)) => ({ value, fields, required })
function actionBody(...actions: ReturnType<typeof action>[]) {
  return {
    ...objectSchema({ action: { enum: actions.map(item => item.value) }, version: revision,
      ...Object.assign({}, ...actions.map(item => item.fields)) }, ['action', 'version']),
    allOf: actions.map(item => ({
      if: { properties: { action: { const: item.value } } },
      then: { required: item.required },
    })),
  }
}
const local = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$' }
const phone = { type: 'string', maxLength: 32, pattern: '^(?:\\+?[0-9(). -]+)?$' }
type Params = { id: string }

export function registerGroups(app: FastifyInstance, db: DatabaseSync, commit: ReturnType<typeof createChangeWriter>) {
  const groups = groupStore(db)
  const customers = customerStore(db)
  const active = (customer: Customer) => customer.arrivalStatus !== 'canceled'

  function checkMembers(members: Customer[], expected: Revision[]) {
    const versions = new Map(expected.map(entry => [entry.id, entry.version]))
    if (expected.length !== members.length || versions.size !== members.length) {
      throw new ManifestError(409, 'GROUP_MEMBERS_CHANGED', 'Group members changed. Reload the group and try again.')
    }
    for (const member of members) requireVersion(member, versions.get(member.id) ?? 0)
  }

  function unassigned(member: Customer) {
    if (member.hasActiveAssignment) throw new ManifestError(409, 'ACTIVE_ASSIGNMENT',
      `Remove the active load assignment for ${member.name} before making this change.`)
  }

  function memberAudit(before: Customer, action: string): AuditEntry {
    return { topic: 'customers', action, entityId: before.id, before: { ...customerSummary(before) },
      after: { ...customerSummary(customers.get(before.id)!) } }
  }

  function groupAudit(entityId: string, action: string, count: number, related: AuditEntry[] = []) {
    return { topic: 'customers' as const, action, entityId, before: null, after: { count }, related, result: null }
  }

  app.get<{ Querystring: { day?: string } }>('/api/groups', {
    schema: { querystring: objectSchema({ day: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } }, []) },
  }, request => ({ preferences: groups.onDay(request.query.day ?? denverDay(new Date())), limit: groups.limit() }))
  app.get<{ Params: Params }>('/api/groups/bookings/:id', { schema: { params } }, request => groups.booking(request.params.id))
  app.get<{ Params: Params }>('/api/groups/preferences/:id', { schema: { params } }, request => groups.preference(request.params.id))

  app.patch<{ Params: Params; Body: { version: number; name: string; phone?: string } }>('/api/groups/guests/:id', {
    schema: { params, body: objectSchema({ version: revision, name: text(120), phone }, ['version', 'name']) },
  }, request => commit(request.session!.staffId, now => {
    const before = groups.member({ id: request.params.id, version: request.body.version })
    if (!before.isPlaceholder || !active(before)) throw new ManifestError(409, 'GUEST_ALREADY_NAMED', 'This guest no longer needs a name.')
    const ownPhone = request.body.phone?.trim() || null
    const digits = ownPhone?.replace(/\D/g, '').length ?? 0
    if (ownPhone && (digits < 7 || digits > 15)) throw new ManifestError(400, 'INVALID_PHONE', 'Enter 7 to 15 phone digits, or leave it blank.')
    const name = request.body.name.trim()
    if (/^guest\s*\d+$/i.test(name)) throw new ManifestError(400, 'GUEST_NAME_REQUIRED', 'Enter the guest’s actual name.')
    db.prepare(`UPDATE customers SET name=?, phone=?, uses_group_contact=?, is_placeholder=0, version=version+1,
      updated_at=? WHERE id=?`).run(name, ownPhone ?? before.phone, Number(!ownPhone && !!before.groupBookingId), now, before.id)
    return { ...memberAudit(before, 'guest_named'), result: customers.get(before.id)! }
  }))

  app.patch<{ Params: Params; Body: GroupBookingChange & { version: number } }>('/api/groups/bookings/:id', {
    schema: { params, body: actionBody(
      action('add', { preference: reference }, []),
      action('remove', { member: reference }),
      action('reschedule', { scheduledLocal: local, members: references }),
      action('cancel', { members: references }), action('dissolve', { members: references }),
      action('defaults', { members: references, packageId: identifier, paymentStatus: { enum: paymentStatuses } }, ['members']),
    ) },
  }, request => commit(request.session!.staffId, now => {
    const body = request.body
    const party = groups.booking(request.params.id)
    requireVersion(party, body.version)
    if (party.status !== 'active') throw new ManifestError(409, 'GROUP_BOOKING_CLOSED', 'This group booking is closed.')
    const members = party.members.filter(active)
    const related: AuditEntry[] = []
    if ('members' in body) checkMembers(members, body.members)
    switch (body.action) {
      case 'add': {
        const guest = groups.add(party, body.preference, now)
        related.push({ topic: 'customers', action: 'created', entityId: guest.id, before: null, after: { ...customerSummary(guest) } })
        break
      }
      case 'remove': {
        const guest = groups.member(body.member)
        if (guest.groupBookingId !== party.id || guest.id === party.callerId || !active(guest)) {
          throw new ManifestError(409, 'INVALID_GROUP_GUEST', 'Choose an active guest from this booking.')
        }
        unassigned(guest)
        customers.cancel(guest.id, now)
        if (guest.preferenceGroupId) groups.retireEmpty(guest.preferenceGroupId, now)
        related.push(memberAudit(guest, 'canceled'))
        break
      }
      case 'reschedule': {
        const instant = fromDenverLocal(body.scheduledLocal)
        if (!instant) throw new ManifestError(400, 'INVALID_SCHEDULE', 'Choose a valid Denver arrival time.')
        const day = denverDay(instant)
        const moved = new Set(members.map(member => member.id))
        const preferences = new Set(members.flatMap(member => member.preferenceGroupId ? [member.preferenceGroupId] : []))
        for (const member of members) unassigned(member)
        for (const id of preferences) {
          const preference = groups.preference(id)
          if (preference.day === day) continue
          if (preference.members.every(member => moved.has(member.id))) groups.changeDay(preference, day, now)
          else for (const member of preference.members.filter(member => moved.has(member.id))) groups.setPreference(member, null, now)
        }
        const update = db.prepare('UPDATE customers SET scheduled_at=?, updated_at=?, version=version+1 WHERE id=?')
        for (const member of members) {
          update.run(instant, now, member.id)
          related.push(memberAudit(member, 'rescheduled'))
        }
        break
      }
      case 'cancel': {
        for (const member of members) unassigned(member)
        for (const member of members) {
          customers.cancel(member.id, now)
          if (member.preferenceGroupId) groups.retireEmpty(member.preferenceGroupId, now)
          related.push(memberAudit(member, 'canceled'))
        }
        groups.bookingStatus(party.id, 'canceled', now)
        break
      }
      case 'dissolve': {
        for (const member of members) {
          if (member.preferenceGroupId) groups.setPreference(member, null, now)
          db.prepare('UPDATE customers SET phone=?, uses_group_contact=0, updated_at=?, version=version+1 WHERE id=?')
            .run(member.phone, now, member.id)
          related.push(memberAudit(member, 'group_membership_updated'))
        }
        groups.bookingStatus(party.id, 'dissolved', now)
        break
      }
      case 'defaults': {
        if (!body.packageId && !body.paymentStatus) throw new ManifestError(400, 'GROUP_DEFAULTS_REQUIRED', 'Choose a package or paid status.')
        const update = db.prepare('UPDATE customers SET package_id=?, payment_status=?, updated_at=?, version=version+1 WHERE id=?')
        for (const member of members) {
          const packageId = body.packageId ?? member.packageId
          if (body.packageId && !customers.hasPackage(body.packageId, member.jumpType)) {
            throw new ManifestError(400, 'INVALID_PACKAGE', `Choose a package compatible with ${member.name}’s jump type.`)
          }
          if (body.packageId && body.packageId !== member.packageId) {
            const includesFlyer = customers.packages().find(item => item.id === body.packageId)!.flyer
            const reason = mediaChangeRestriction(member.packagePolicy, includesFlyer)
            if (reason) throw new ManifestError(409, 'PACKAGE_CHANGE_BLOCKED', `${member.name}. ${reason}`)
          }
          if (body.paymentStatus === 'owes' && member.paymentStatus !== 'owes' && !body.packageId) unassigned(member)
          update.run(packageId, body.paymentStatus ?? member.paymentStatus, now, member.id)
          related.push(memberAudit(member, 'booking_updated'))
        }
        break
      }
    }
    if (body.action !== 'cancel' && body.action !== 'dissolve') groups.touchBooking(party.id, now)
    return groupAudit(party.id, `group_booking_${body.action}`, related.length, related)
  }))

  app.post<{ Body: { name: string; member: Revision; from?: Revision } }>('/api/groups/preferences', {
    schema: { body: objectSchema({ name: text(100), member: reference, from: reference }, ['name', 'member']) },
  }, request => commit(request.session!.staffId, now => {
    const body = request.body
    const member = groups.member(body.member)
    checkSource(member, body.from)
    const id = randomUUID()
    groups.openPreference(id, member.groupBookingId, denverDay(member.scheduledAt), body.name.trim(), now)
    groups.setPreference(member, id, now)
    return { ...groupAudit(id, 'preference_group_created', 1, [memberAudit(member, 'group_membership_updated')]), result: groups.preference(id) }
  }))

  function checkSource(member: Customer, source?: Revision) {
    if (member.preferenceGroupId !== (source?.id ?? null)) throw new ManifestError(409, 'GROUP_MEMBERS_CHANGED',
      'This customer’s preference group changed. Reload and try again.')
    if (source) groups.preference(source.id, source.version)
  }

  app.patch<{ Params: Params; Body: PreferenceChange & { version: number } }>('/api/groups/preferences/:id', {
    schema: { params, body: actionBody(
      action('rename', { name: text(100) }),
      action('move', { member: reference, from: reference }, ['member']),
      action('leave', { member: reference }),
      action('merge', { source: reference, members: references }),
    ) },
  }, request => commit(request.session!.staffId, now => {
    const body = request.body
    const group = groups.preference(request.params.id, body.version)
    const updated: Customer[] = []
    switch (body.action) {
      case 'rename':
        groups.rename(group.id, body.name.trim(), now)
        break
      case 'move': {
        const member = groups.member(body.member)
        checkSource(member, body.from)
        groups.setPreference(member, group.id, now)
        updated.push(member)
        break
      }
      case 'leave': {
        const member = groups.member(body.member)
        if (member.preferenceGroupId !== group.id) throw new ManifestError(409, 'GROUP_MEMBERS_CHANGED', 'This customer no longer belongs to the group.')
        groups.setPreference(member, null, now)
        updated.push(member)
        break
      }
      case 'merge': {
        const source = groups.preference(body.source.id, body.source.version)
        if (source.id === group.id || source.day !== group.day) throw new ManifestError(400, 'INVALID_GROUP_MERGE', 'Choose a different group on the same day.')
        checkMembers(source.members, body.members)
        for (const member of source.members) groups.setPreference(member, group.id, now)
        updated.push(...source.members)
        break
      }
    }
    return groupAudit(group.id, `preference_group_${body.action}`, updated.length,
      updated.map(member => memberAudit(member, 'group_membership_updated')))
  }))
}
