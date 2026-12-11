import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'
import { bookingTypes, customerStatuses, jumpTypes, mediaChangeRestriction, paymentStatuses, weightBounds } from '../../../shared/src/customers.js'
import type { BookingInput, BookingType, CheckInInput, Customer, CustomerAction, CustomerFilters, PaymentStatus } from '../../../shared/src/customers.js'
import { denverDay, denverDayRange, denverLocal, fromDenverLocal } from '../../../shared/src/denver-time.js'
import { customerMediaLetter, mediaLabels } from '../../../shared/src/media.js'
import { requireVersion } from '../db/changes.js'
import type { createChangeWriter } from '../db/changes.js'
import { flagStore } from '../db/flags.js'
import { blankPartyName, groupStore } from '../db/groups.js'
import { customerStore, customerSummary } from '../db/customers.js'
import { assessCheckIn } from '../domain/check-in.js'

export class CustomerRequestError extends Error {
  constructor(readonly statusCode: 400 | 404 | 409, readonly code: string, message: string) {
    super(message)
  }
}

const id = { type: 'string', minLength: 1, maxLength: 100 } as const
const version = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER } as const
const booking = {
  name: { type: 'string', minLength: 1, maxLength: 120, pattern: '\\S' },
  phone: { type: 'string', minLength: 7, maxLength: 32, pattern: '^\\+?[0-9(). -]+$' },
  jumpType: { enum: jumpTypes },
  scheduledLocal: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$' },
  packageId: id,
  paymentStatus: { enum: paymentStatuses },
} as const

function object(properties: object, required = Object.keys(properties)) {
  return { type: 'object', properties, required, additionalProperties: false }
}

export function registerCustomers(app: FastifyInstance, db: DatabaseSync, commit: ReturnType<typeof createChangeWriter>) {
  const store = customerStore(db)
  const groups = groupStore(db)
  const flags = flagStore(db)
  const params = object({ id })

  function find(customerId: string) {
    const customer = store.get(customerId)
    if (!customer) throw new CustomerRequestError(404, 'CUSTOMER_NOT_FOUND', 'This booking could not be found.')
    return customer
  }

  function editable(customerId: string, expected: number) {
    const customer = find(customerId)
    requireVersion(customer, expected)
    if (customer.arrivalStatus === 'canceled') {
      throw new CustomerRequestError(409, 'BOOKING_CANCELED', 'This booking has been canceled.')
    }
    return customer
  }

  function validateBooking(input: BookingInput, current?: Customer) {
    const phoneDigits = input.phone.replace(/\D/g, '').length
    if (phoneDigits < 7 || phoneDigits > 15) {
      throw new CustomerRequestError(400, 'INVALID_PHONE', 'Enter a phone number with 7 to 15 digits.')
    }
    if (!store.hasPackage(input.packageId, input.jumpType) && !(current?.packageId === input.packageId && current.jumpType === input.jumpType)) {
      throw new CustomerRequestError(400, 'INVALID_PACKAGE', 'Choose a package for this jump type.')
    }
    // Keep the original instant when an existing repeated-hour booking keeps its wall time.
    if (current && denverLocal(current.scheduledAt) === input.scheduledLocal) return current.scheduledAt
    const scheduledAt = fromDenverLocal(input.scheduledLocal)
    if (!scheduledAt) {
      throw new CustomerRequestError(400, 'INVALID_SCHEDULE', 'Choose a valid date and arrival time in Denver.')
    }
    return scheduledAt
  }

  function rejectAssigned() {
    throw new CustomerRequestError(409, 'ACTIVE_ASSIGNMENT', 'Remove the active load assignment before making this change.')
  }

  function audit(action: CustomerAction, before: Customer | null, result: Customer) {
    return { action, topic: 'customers' as const, entityId: result.id,
      before: before && { ...customerSummary(before) }, after: { ...customerSummary(result) }, result }
  }

  app.get<{ Querystring: CustomerFilters }>('/api/customers', {
    schema: { querystring: object({
      name: { type: 'string', maxLength: 120 },
      date: { type: 'string', pattern: '^(?:today|tomorrow|yesterday|[0-9]{4}-[0-9]{2}-[0-9]{2})$' },
      status: { enum: Object.keys(customerStatuses) },
      jump: { enum: jumpTypes },
      media: { enum: ['none', ...Object.keys(mediaLabels)] },
      paid: { enum: paymentStatuses },
      group: id,
    }, []) },
  }, request => {
    const { name, date, status, jump, media, paid, group } = request.query
    const offsets = { yesterday: -1, today: 0, tomorrow: 1 }
    const offset = offsets[date as keyof typeof offsets]
    const today = denverDay(new Date())
    const day = offset === undefined ? date : new Date(Date.parse(today + 'T00:00Z') + offset * 86_400_000).toISOString().slice(0, 10)
    const range = day ? denverDayRange(day) : undefined
    if (range === null) throw new CustomerRequestError(400, 'INVALID_DATE', 'Choose a valid Denver date.')
    return { customers: store.list(name ?? '', range).filter(customer => {
      const matches = {
        expected: customer.arrivalStatus === 'expected',
        arrived: customer.arrivalStatus === 'arrived',
        missing: customer.arrivalStatus === 'arrived' && !customer.eligible,
        ready: customer.eligible && !customer.hasActiveAssignment,
        assigned: customer.hasActiveAssignment,
        canceled: customer.arrivalStatus === 'canceled',
      }
      const preferenceId = customer.arrivalStatus === 'canceled' ? null : customer.preferenceGroupId
      return (!status || matches[status]) && (!jump || customer.jumpType === jump)
        && (!media || customerMediaLetter(customer.jumpType, customer.media) === (media === 'none' ? 'N' : media))
        && (!paid || customer.paymentStatus === paid)
        && (!group || (group === 'in' ? Boolean(preferenceId) : group === 'not-in' ? !preferenceId : preferenceId === group))
    }) }
  })

  app.get<{ Params: { id: string } }>('/api/customers/:id', { schema: { params } }, request => ({
    customer: find(request.params.id),
    history: store.history(request.params.id),
  }))

  app.get('/api/packages', () => ({ packages: store.packages() }))
  app.get('/api/tray', () => {
    const people = store.tray()
    const todaysGroups = groups.onDay(denverDay(new Date()))
    const grouped = new Map(todaysGroups.map(group => [group.id, group]))
    for (const { groupMark } of people) {
      if (groupMark && !grouped.has(groupMark.id)) grouped.set(groupMark.id, groups.preference(groupMark.id))
    }
    const clusters = [...grouped.values()].map(group => groups.summary(group)).filter(group => group && (group.readyIds.length || group.notReady))
    return { people, clusters }
  })
  app.get('/api/today', () => {
    const date = denverDay(new Date())
    return { date, customers: store.list('', denverDayRange(date)!),
      groups: groups.onDay(date).flatMap(group => { const summary = groups.summary(group, true); return summary ? [summary] : [] }) }
  })

  app.post<{ Body: BookingInput & { bookingType: BookingType; groupSize?: number; groupName?: string } }>('/api/customers', {
    schema: { body: object({ ...booking, bookingType: { enum: bookingTypes },
      groupSize: { type: 'integer', minimum: 2, maximum: 100 }, groupName: { type: 'string', maxLength: 100 },
    }, [...Object.keys(booking), 'bookingType']) },
  }, (request, reply) => {
    const customerId = randomUUID()
    const customer = commit(request.session!.staffId, now => {
      const scheduledAt = validateBooking(request.body)
      store.insert(customerId, request.body, request.body.bookingType, scheduledAt, now)
      const caller = find(customerId)
      if (!request.body.groupSize) return audit('created', null, caller)
      const group = groups.create(caller, request.body.groupSize, request.body.groupName?.trim() || blankPartyName(caller.name), now)
      const guests = group.members.filter(member => member.id !== customerId)
      return { ...audit('created', null, find(customerId)), related: [
        { action: 'group_booking_created', topic: 'customers' as const, entityId: group.id, before: null, after: { size: group.members.length } },
        ...guests.map(guest => audit('created', null, guest)),
      ] }
    })
    return reply.code(201).header('Location', `/api/customers/${customer.id}`).send(customer)
  })

  app.put<{ Params: { id: string }; Body: BookingInput & { version: number } }>('/api/customers/:id', {
    schema: { params, body: object({ ...booking, version }) },
  }, request => commit(request.session!.staffId, now => {
    const current = editable(request.params.id, request.body.version)
    const scheduledAt = validateBooking(request.body, current)
    const rescheduled = scheduledAt !== current.scheduledAt
    if (current.hasActiveAssignment && (rescheduled || request.body.jumpType !== current.jumpType || request.body.paymentStatus === 'owes')) {
      rejectAssigned()
    }
    if (request.body.packageId !== current.packageId) validatePackageChange(current, request.body.packageId, request.body.jumpType)
    if (current.preferenceGroupId && denverDay(scheduledAt) !== denverDay(current.scheduledAt)) {
      groups.setPreference(current, null, now)
    }
    if (current.isPlaceholder) {
      store.updateBooking(current.id, { ...request.body, name: current.name.split(' · ')[0], phone: current.phone }, scheduledAt, now)
    } else {
      store.updateBooking(current.id, request.body, scheduledAt, now)
      if (current.usesGroupContact && request.body.phone.trim() !== current.phone) {
        db.prepare('UPDATE customers SET uses_group_contact=0 WHERE id=?').run(current.id)
      }
    }
    return audit(rescheduled ? 'rescheduled' : 'booking_updated', current, find(current.id))
  }))

  function validatePackageChange(current: Customer, packageId: string, jumpType = current.jumpType) {
    if (!store.hasPackage(packageId, jumpType)) {
      throw new CustomerRequestError(400, 'INVALID_PACKAGE', 'Choose a package for this jump type.')
    }
    const target = db.prepare('SELECT flyer FROM packages WHERE id = ?').get(packageId)
    if (!target) throw new CustomerRequestError(400, 'INVALID_PACKAGE', 'Choose a package from the price list.')
    const includesFlyer = Boolean(target.flyer)
    const reason = mediaChangeRestriction(current.packagePolicy, includesFlyer)
    if (reason) throw new CustomerRequestError(409, includesFlyer ? 'LOAD_ALREADY_AIRBORNE' : 'MEDIA_FLYER_ATTACHED', reason)
  }

  app.patch<{ Params: { id: string }; Body: { packageId: string; paymentStatus: PaymentStatus; version: number } }>(
    '/api/customers/:id/media-package', {
      schema: { params, body: object({ packageId: id, paymentStatus: { enum: paymentStatuses }, version }) },
    }, request => commit(request.session!.staffId, now => {
      const current = editable(request.params.id, request.body.version)
      const { packageId, paymentStatus } = request.body
      if (current.jumpType !== 'tandem') {
        throw new CustomerRequestError(400, 'MEDIA_PACKAGE_TANDEM_ONLY', 'Only tandem bookings can change media packages here.')
      }
      if (packageId === current.packageId) {
        throw new CustomerRequestError(409, 'PACKAGE_UNCHANGED', 'Choose a different package.')
      }
      validatePackageChange(current, packageId)
      db.prepare(`UPDATE customers SET package_id = ?, payment_status = ?, updated_at = ?, version = version + 1
        WHERE id = ?`).run(packageId, paymentStatus, now, current.id)
      return audit('media_package_updated', current, find(current.id))
    }))

  app.patch<{ Params: { id: string }; Body: CheckInInput & { version: number } }>('/api/customers/:id/check-in', {
    schema: { params, body: object({
      version,
      arrived: { type: 'boolean' },
      weightLb: { type: ['integer', 'null'], minimum: weightBounds.min, maximum: weightBounds.max },
      waiverSigned: { type: 'boolean' },
      paymentStatus: { enum: paymentStatuses },
    }) },
  }, request => commit(request.session!.staffId, now => {
    const current = editable(request.params.id, request.body.version)
    const { arrived, weightLb, waiverSigned, paymentStatus } = request.body
    const arrivalStatus = arrived ? 'arrived' : 'expected'
    const weighedAt = weightLb === null ? null : weightLb === current.weightLb ? current.weighedAt : now
    const check = { isPlaceholder: current.isPlaceholder, arrivalStatus, weightLb, weighedAt, waiverSigned, paymentStatus } as const
    if (current.hasActiveAssignment && !assessCheckIn(check, current.overweightLimitLb).eligible) rejectAssigned()
    store.updateChecklist(current.id, check, now)
    return { ...audit('check_in_updated', current, find(current.id)),
      related: current.hasActiveAssignment && weightLb !== current.weightLb ? flags.reconcile(now) : [] }
  }))

  app.post<{ Params: { id: string }; Body: { version: number } }>('/api/customers/:id/cancel', {
    schema: { params, body: object({ version }) },
  }, request => commit(request.session!.staffId, now => {
    const current = editable(request.params.id, request.body.version)
    if (current.hasActiveAssignment) rejectAssigned()
    store.cancel(current.id, now)
    if (current.preferenceGroupId) groups.retireEmpty(current.preferenceGroupId, now)
    return audit('canceled', current, find(current.id))
  }))
}
