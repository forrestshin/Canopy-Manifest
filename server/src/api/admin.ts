import { jumpTypes } from '../../../shared/src/customers.js'
import type { JumpType } from '../../../shared/src/customers.js'
import { groupSize } from '../../../shared/src/groups.js'
import { mediaAttributes } from '../../../shared/src/media.js'
import type { MediaAttributes } from '../../../shared/src/media.js'
import { maximumPriceCents } from '../../../shared/src/money.js'
import { plural } from '../../../shared/src/plural.js'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'
import { durationBounds } from '../../../shared/src/manifest.js'
import { availabilityValues, restrictionKinds } from '../../../shared/src/workload.js'
import type { AdminSettings, AdminView, Restriction, RosterMember } from '../../../shared/src/workload.js'
import { requireVersion } from '../db/changes.js'
import type { createChangeWriter } from '../db/changes.js'
import { flagStore } from '../db/flags.js'
import { workloadStore } from '../db/workload.js'
import { ManifestError } from '../domain/manifest.js'
import { operationalText } from '../domain/operational-text.js'
import { identifier, integer, objectSchema, revision, text } from './validation.js'

type Params = { id: string }
type StaffBody = Omit<RosterMember, 'id' | 'version'>
type RestrictionBody = Omit<Restriction, 'id' | 'staffId' | 'version'>
type PackageBody = { name: string; priceCents: number; jumpType?: JumpType | null } & Partial<MediaAttributes>
const bool = { type: 'boolean' }
const params = objectSchema({ id: identifier })
const staffFields = {
  name: text(100), instructor: bool, media: bool, availability: { enum: availabilityValues }, tier: { enum: [1, 2, 3, null] },
}
const restrictionFields = {
  kind: { enum: restrictionKinds }, limitLb: { ...integer(40, 500), type: ['integer', 'null'] },
  note: { type: ['string', 'null'], maxLength: 140 }, active: bool,
}
const boolean = { type: 'boolean' }
const packageFields = { name: text(100), jumpType: { enum: [...jumpTypes, null] }, priceCents: integer(0, maximumPriceCents), photos: boolean, video: boolean, flyer: boolean }

export function registerAdmin(app: FastifyInstance, db: DatabaseSync, commit: ReturnType<typeof createChangeWriter>, demoTools: () => boolean) {
  const workload = workloadStore(db)
  const flags = flagStore(db)
  const aircraft = () => db.prepare('SELECT id, name, seat_capacity AS capacity, version FROM aircraft ORDER BY name, id')
    .all() as unknown as AdminView['aircraft']
  const packages = () => db.prepare('SELECT id, name, price_cents AS priceCents, jump_type AS jumpType, version, photos, video, flyer FROM packages ORDER BY name, id')
    .all().map(row => ({ ...(row as unknown as AdminView['packages'][number]), ...mediaAttributes(row) }))
  const settings = () => {
    const settings = workload.settings()
    if (!settings) throw new ManifestError(409, 'SETTINGS_MISSING', 'Seed the hub settings before using Admin.')
    return settings
  }
  const find = <T,>(record: T | undefined, label: string) => {
    if (!record) throw new ManifestError(404, 'ADMIN_RECORD_MISSING', `${label} was not found.`)
    return record
  }

  app.get('/api/admin', () => ({
    demoTools: demoTools(),
    settings: settings(), aircraft: aircraft(), packages: packages(),
    staff: workload.roster(), restrictions: workload.restrictions(),
  } satisfies AdminView))

  app.patch<{ Body: Omit<AdminSettings, 'groupSizeLimit'> & Partial<Pick<AdminSettings, 'groupSizeLimit'>> }>('/api/admin/settings', { schema: { body: objectSchema({
    version: revision, overweightLimitLb: integer(40, 500), minimumSamples: integer(1, 100),
    durationMinutes: integer(durationBounds.min, durationBounds.max),
    groupSizeLimit: integer(groupSize.min, groupSize.max),
    operatingDayStart: { type: 'string', pattern: '^(?:[01]\\d|2[0-3]):[0-5]\\d$' },
  }, ['version', 'overweightLimitLb', 'minimumSamples', 'durationMinutes', 'operatingDayStart']) } }, request => commit(request.session!.staffId, now => {
    const before = settings()
    const values = request.body
    requireVersion(before, values.version)
    if (values.durationMinutes !== before.durationMinutes && workload.assertDuration(values.durationMinutes) !== null) {
      throw new ManifestError(409, 'INSTRUCTOR_OVERLAP', 'That duration would give an instructor overlapping loads.')
    }
    db.prepare(`
      UPDATE settings SET overweight_limit_lb = ?, load_duration_minutes = ?, operating_day_start = ?,
        turnaround_min_samples = ?, group_size_limit = ?, version = version + 1, updated_at = ? WHERE id = 'default'
    `).run(values.overweightLimitLb, values.durationMinutes, values.operatingDayStart, values.minimumSamples, values.groupSizeLimit ?? before.groupSizeLimit, now)
    const result = settings()
    return { action: 'settings_updated', topic: 'settings', entityId: 'default', before: { ...before }, after: { ...result },
      related: flags.reconcile(now), result }
  }))

  app.patch<{ Params: Params; Body: { version: number; capacity: number } }>('/api/admin/aircraft/:id',
    { schema: { params, body: objectSchema({ version: revision, capacity: integer(1, 100) }) } }, request =>
      commit(request.session!.staffId, now => {
        const before = find(aircraft().find(item => item.id === request.params.id), 'Aircraft')
        requireVersion(before, request.body.version)
        const assigned = db.prepare(`
          SELECT l.sequence, count(*) AS seats FROM loads l JOIN assignments a ON a.load_id = l.id
          WHERE l.aircraft_id = ? AND l.state NOT IN ('completed', 'canceled') AND a.state = 'active'
          GROUP BY l.id HAVING count(*) > ? ORDER BY seats DESC, l.sequence LIMIT 1
        `).get(before.id, request.body.capacity)
        if (assigned) throw new ManifestError(409, 'CAPACITY_BELOW_ASSIGNED',
          `Load ${assigned.sequence} already has ${assigned.seats} assigned ${plural(Number(assigned.seats), 'seat')}. Choose at least ${assigned.seats}.`)
        db.prepare('UPDATE aircraft SET seat_capacity = ?, version = version + 1, updated_at = ? WHERE id = ?')
          .run(request.body.capacity, now, before.id)
        return { action: 'aircraft_capacity_updated', topic: 'aircraft', entityId: before.id,
          before: { capacity: before.capacity }, after: { capacity: request.body.capacity }, result: { id: before.id } }
      }))

  function savePackage(actor: string, input: PackageBody, existing?: { id: string; version: number }) {
    return commit(actor, now => {
      const id = existing?.id ?? randomUUID()
      const name = input.name.trim()
      const before = existing ? find(packages().find(item => item.id === id), 'Package') : null
      const media = mediaAttributes({ ...before, ...input })
      if (media.flyer && !media.video) throw new ManifestError(400, 'FLYER_REQUIRES_VIDEO', 'A package with a media flyer must include video.')
      const jumpType = input.jumpType === undefined ? before?.jumpType ?? null : input.jumpType
      const mediaIncluded = media.photos || media.video || media.flyer
      if (mediaIncluded && jumpType && jumpType !== 'tandem') {
        throw new ManifestError(400, 'MEDIA_PACKAGE_TANDEM_ONLY', 'Choose Tandem for a media package.')
      }
      const effectiveType = mediaIncluded ? 'tandem' : jumpType
      const previousType = before && (before.photos || before.video || before.flyer ? 'tandem' : before.jumpType)
      const values = [name, input.priceCents, Number(media.photos), Number(media.video), Number(media.flyer), jumpType] as const
      if (existing && before) {
        requireVersion(before, existing.version)
        if (effectiveType && effectiveType !== previousType && db.prepare(`
          SELECT 1 FROM customers WHERE package_id=? AND jump_type<>? AND arrival_status<>'canceled'
        `).get(id, effectiveType)) {
          throw new ManifestError(409, 'PACKAGE_IN_USE', 'Move bookings with other jump types to compatible packages first.')
        }
        if (before.flyer && !media.flyer && db.prepare(`
          SELECT 1 FROM customers c JOIN assignments p ON p.customer_id = c.id
          JOIN assignments f ON f.media_parent_id = p.id
          WHERE c.package_id = ? AND p.state = 'active' AND f.state = 'active'
        `).get(id)) throw new ManifestError(409, 'MEDIA_FLYER_ATTACHED', 'Remove active media flyers before disabling flyer inclusion on this package.')
        db.prepare('UPDATE packages SET name = ?, price_cents = ?, photos = ?, video = ?, flyer = ?, jump_type = ?, version = version + 1, updated_at = ? WHERE id = ?')
          .run(...values, now, id)
      } else {
        db.prepare('INSERT INTO packages (id, name, price_cents, photos, video, flyer, jump_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(id, ...values, now, now)
      }
      return { action: existing ? 'package_updated' : 'package_created', topic: 'packages', entityId: id,
        before: before && { priceCents: before.priceCents },
        after: { ...media, jumpType, priceCents: input.priceCents, nameChanged: name !== before?.name }, result: { id } }
    })
  }
  app.post<{ Body: PackageBody }>('/api/admin/packages', { schema: { body: objectSchema(packageFields, ['name', 'priceCents']) } },
    request => savePackage(request.session!.staffId, request.body))
  app.patch<{ Params: Params; Body: PackageBody & { version: number } }>('/api/admin/packages/:id',
    { schema: { params, body: objectSchema({ ...packageFields, version: revision }, ['name', 'priceCents', 'version']) } },
    request => savePackage(request.session!.staffId, request.body, { id: request.params.id, version: request.body.version }))

  function saveStaff(actor: string, input: StaffBody, existing?: { id: string; version: number }) {
    return commit(actor, now => {
      const id = existing?.id ?? randomUUID()
      if (input.instructor !== (input.tier !== null)) {
        throw new ManifestError(400, 'INVALID_TIER', 'Set a priority tier from 1 to 3 for instructors only.')
      }
      const before = existing ? find(workload.staff(id), 'Staff member') : null
      if (existing && before) {
        requireVersion(before, existing.version)
        const assigned = db.prepare("SELECT block_type FROM assignments WHERE staff_id = ? AND state = 'active'").get(id)
        if ((assigned?.block_type === 'instructor' && !input.instructor) || (assigned?.block_type === 'media_flyer' && !input.media)) {
          throw new ManifestError(409, 'STAFF_ASSIGNED', 'Remove the active assignment before removing this qualification.')
        }
        if (before.instructor && !input.instructor && workload.restrictions().some(rule => rule.staffId === id && rule.active)) {
          throw new ManifestError(409, 'ACTIVE_RESTRICTIONS', 'Deactivate the instructor’s restrictions before removing the qualification.')
        }
        db.prepare(`
          UPDATE staff SET name = ?, priority_tier = ?, is_media_flyer = ?, availability = ?, updated_at = ?, version = version + 1 WHERE id = ?
        `).run(input.name.trim(), input.tier, Number(input.media), input.availability, now, id)
      } else {
        db.prepare(`
          INSERT INTO staff(id,name,priority_tier,is_media_flyer,availability,created_at,updated_at) VALUES (?,?,?,?,?,?,?)
        `).run(id, input.name.trim(), input.tier, Number(input.media), input.availability, now, now)
      }
      if (input.instructor && !before?.instructor) {
        db.prepare("INSERT INTO staff_roles (id, staff_id, role, created_at, updated_at) VALUES (?, ?, 'instructor', ?, ?)")
          .run(randomUUID(), id, now, now)
      } else if (!input.instructor && before?.instructor) {
        if (db.prepare("SELECT 1 FROM accounts WHERE staff_id = ? AND role = 'instructor'").get(id)) {
          throw new ManifestError(409, 'STAFF_ACCOUNT_LINKED', 'This qualification is linked to a hub account.')
        }
        db.prepare("DELETE FROM staff_roles WHERE staff_id = ? AND role = 'instructor'").run(id)
      }
      const summary = (member: StaffBody) => ({
        instructor: member.instructor, media: member.media, tier: member.tier, availability: member.availability,
      })
      return { action: existing ? 'staff_updated' : 'staff_added', topic: 'staff', entityId: id,
        before: before && summary(before), after: { ...summary(input), nameChanged: before?.name !== input.name.trim() }, result: { id } }
    })
  }
  app.post<{ Body: StaffBody }>('/api/admin/staff', { schema: { body: objectSchema(staffFields) } },
    request => saveStaff(request.session!.staffId, request.body))
  app.patch<{ Params: Params; Body: StaffBody & { version: number } }>('/api/admin/staff/:id',
    { schema: { params, body: objectSchema({ ...staffFields, version: revision }) } },
    request => saveStaff(request.session!.staffId, request.body, { id: request.params.id, version: request.body.version }))

  app.patch<{ Params: Params; Body: { version: number; availability: StaffBody['availability'] } }>('/api/admin/staff/:id/availability',
    { schema: { params, body: objectSchema({ version: revision, availability: { enum: availabilityValues } }) } },
    request => commit(request.session!.staffId, now => {
      const before = find(workload.staff(request.params.id), 'Staff member')
      requireVersion(before, request.body.version)
      db.prepare('UPDATE staff SET availability = ?, updated_at = ?, version = version + 1 WHERE id = ?')
        .run(request.body.availability, now, before.id)
      return { action: 'staff_availability_updated', topic: 'staff', entityId: before.id,
        before: { availability: before.availability }, after: { availability: request.body.availability }, result: { id: before.id } }
    }))

  function saveRestriction(actor: string, staffId: string, input: RestrictionBody, existing?: { id: string; version: number }) {
    return commit(actor, now => {
      if (!workload.staff(staffId)?.instructor) throw new ManifestError(400, 'INSTRUCTOR_REQUIRED', 'Choose an instructor for this restriction.')
      const id = existing?.id ?? randomUUID()
      const before = existing ? find(workload.restrictions().find(rule => rule.id === id && rule.staffId === staffId), 'Restriction') : null
      if (before && existing) requireVersion(before, existing.version)
      const note = operationalText(db, input.note ?? undefined, 140)
      if ((input.kind === 'max_passenger_weight') !== (input.limitLb !== null)
        || (input.kind === 'operational_note') !== (note !== null)) {
        throw new ManifestError(400, 'INVALID_RESTRICTION', 'Enter a weight for a weight restriction or short text for an operational note.')
      }
      if (before) {
        db.prepare(`
          UPDATE restrictions SET kind = ?, weight_limit_lb = ?, note = ?, active = ?, updated_at = ?, version = version + 1 WHERE id = ?
        `).run(input.kind, input.limitLb, note, Number(input.active), now, id)
      } else {
        db.prepare(`
          INSERT INTO restrictions (id, staff_id, kind, weight_limit_lb, note, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(id, staffId, input.kind, input.limitLb, note, Number(input.active), now, now)
      }
      return { action: existing ? 'restriction_updated' : 'restriction_added', topic: 'restrictions', entityId: id,
        before: before && { kind: before.kind, limitLb: before.limitLb, active: before.active },
        after: { staffId, kind: input.kind, limitLb: input.limitLb, active: input.active, noteChanged: note !== before?.note },
        related: flags.reconcile(now), result: { id } }
    })
  }
  app.post<{ Params: Params; Body: RestrictionBody }>('/api/admin/staff/:id/restrictions',
    { schema: { params, body: objectSchema(restrictionFields) } },
    request => saveRestriction(request.session!.staffId, request.params.id, request.body))
  app.patch<{ Params: Params; Body: RestrictionBody & { staffId: string; version: number } }>('/api/admin/restrictions/:id',
    { schema: { params, body: objectSchema({ ...restrictionFields, staffId: identifier, version: revision }) } },
    request => saveRestriction(request.session!.staffId, request.body.staffId, request.body, { id: request.params.id, version: request.body.version }))
}
