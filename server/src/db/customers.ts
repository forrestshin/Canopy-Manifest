import { mediaAttributes } from '../../../shared/src/media.js'
import type { DatabaseSync } from 'node:sqlite'
import { defaultOverweightLimit } from '../../../shared/src/customers.js'
import type { BookingInput, Customer, CustomerDetail, Package, ScheduleSummary, TrayPerson } from '../../../shared/src/customers.js'
import { assessCheckIn } from '../domain/check-in.js'

type CustomerRow = Omit<Customer, 'media' | 'packagePolicy' | 'waiverSigned' | 'hasActiveAssignment' | 'eligible' | 'missingPrerequisites' | 'overweight' | 'overweightLimitLb'> & {
  flyerAttached: number
  hasDeparted: number
  photos: number | null
  video: number | null
  flyer: number | null
  waiverSigned: number
  hasActiveAssignment: number
}

const selectCustomer = `
  SELECT c.id, c.name, c.phone, c.jump_type AS jumpType, c.booking_type AS bookingType,
    c.scheduled_at AS scheduledAt, c.package_id AS packageId, p.name AS packageName, p.price_cents AS priceCents,
    c.arrival_status AS arrivalStatus, c.weight_lb AS weightLb, c.weighed_at AS weighedAt,
    p.photos, p.video, p.flyer, c.waiver_signed AS waiverSigned, c.payment_status AS paymentStatus, c.version,
    EXISTS (SELECT 1 FROM assignments a WHERE a.person_id = c.id AND a.state = 'active') AS hasActiveAssignment,
    EXISTS (SELECT 1 FROM assignments a JOIN assignments f ON f.media_parent_id = a.id
      WHERE a.customer_id = c.id AND a.state <> 'canceled' AND f.state <> 'canceled') AS flyerAttached,
    EXISTS (SELECT 1 FROM assignments a JOIN loads l ON l.id = a.load_id
      WHERE a.customer_id = c.id AND a.state <> 'canceled'
        AND (l.state IN ('airborne', 'landed', 'completed') OR a.state = 'completed' OR EXISTS (
          SELECT 1 FROM jump_completions j WHERE j.assignment_id = a.id AND j.voided_at IS NULL
        ))) AS hasDeparted
  FROM customers c LEFT JOIN packages p ON p.id = c.package_id
`

function describe({ photos, video, flyer, flyerAttached, hasDeparted, ...row }: CustomerRow, overweightLimitLb: number): Customer {
  const checklist = { ...row, waiverSigned: row.waiverSigned === 1, hasActiveAssignment: row.hasActiveAssignment === 1 }
  return { ...checklist, media: mediaAttributes({ photos, video, flyer }), ...assessCheckIn(checklist, overweightLimitLb), overweightLimitLb,
    packagePolicy: { flyerAttached: Boolean(flyerAttached), hasDeparted: Boolean(hasDeparted) } }
}

export function customerSummary(customer: Customer): ScheduleSummary {
  return {
    scheduledAt: customer.scheduledAt,
    arrivalStatus: customer.arrivalStatus,
    weightRecorded: customer.weightLb !== null,
    waiverSigned: customer.waiverSigned,
    paymentStatus: customer.paymentStatus,
    packageId: customer.packageId,
  }
}

export function customerStore(db: DatabaseSync) {
  const fetchCustomer = db.prepare(`${selectCustomer} WHERE c.id = ?`)
  const limit = db.prepare("SELECT overweight_limit_lb AS pounds FROM settings WHERE id = 'default'")
  const packageQuery = db.prepare('SELECT id, name, price_cents AS priceCents, photos, video, flyer FROM packages ORDER BY price_cents, name, id')
  const packageExists = db.prepare('SELECT 1 FROM packages WHERE id = ?')
  const staffTray = db.prepare(`
    SELECT s.id, s.name, CASE WHEN r.id IS NOT NULL THEN 'instructor' ELSE 'media_flyer' END AS blockType
    FROM staff s LEFT JOIN staff_roles r ON r.staff_id = s.id AND r.role = 'instructor'
    WHERE s.availability = 'available' AND (r.id IS NOT NULL OR s.is_media_flyer = 1)
      AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.person_id = s.id AND a.state = 'active')
    ORDER BY blockType, s.name COLLATE NOCASE, s.id
  `)
  const trayCustomers = db.prepare(`
    ${selectCustomer} WHERE c.arrival_status = 'arrived'
    ORDER BY c.scheduled_at, c.name COLLATE NOCASE, c.id
  `)
  const history = db.prepare(`
    SELECT e.id, e.occurred_at AS occurredAt, e.action, s.name AS actorName,
      e.before_summary AS before, e.after_summary AS after
    FROM audit_events e JOIN staff s ON s.id = e.actor_id
    WHERE e.entity = 'customers' AND e.entity_id = ?
    ORDER BY e.occurred_at DESC, e.rowid DESC
  `)
  const insert = db.prepare(`
    INSERT INTO customers (id, name, phone, jump_type, booking_type, scheduled_at, package_id, payment_status,
      arrival_status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const updateBooking = db.prepare(`
    UPDATE customers SET name = ?, phone = ?, jump_type = ?, scheduled_at = ?, package_id = ?,
      payment_status = ?, updated_at = ?, version = version + 1 WHERE id = ?
  `)
  const updateChecklist = db.prepare(`
    UPDATE customers SET arrival_status = ?, weight_lb = ?, weighed_at = ?, waiver_signed = ?,
      payment_status = ?, updated_at = ?, version = version + 1 WHERE id = ?
  `)
  const cancel = db.prepare(`
    UPDATE customers SET arrival_status = 'canceled', updated_at = ?, version = version + 1 WHERE id = ?
  `)

  function overweightLimit() {
    return Number(limit.get()?.pounds ?? defaultOverweightLimit)
  }

  return {
    get(id: string) {
      const row = fetchCustomer.get(id) as CustomerRow | undefined
      return row ? describe(row, overweightLimit()) : null
    },
    list(name: string, range?: { start: string; end: string }) {
      const threshold = overweightLimit()
      const names = name.split(/\s+/u).filter(Boolean).map(part => part.toLocaleLowerCase('en-US'))
      const order = 'ORDER BY c.scheduled_at, c.name COLLATE NOCASE, c.id'
      const rows = (range
        ? db.prepare(`${selectCustomer} WHERE c.scheduled_at >= ? AND c.scheduled_at < ? ${order}`).all(range.start, range.end)
        : db.prepare(`${selectCustomer} ${order}`).all()) as CustomerRow[]
      return rows.filter(row => names.every(part => row.name.toLocaleLowerCase('en-US').includes(part)))
        .map(row => describe(row, threshold))
    },
    packages() {
      return packageQuery.all().map(row => ({ ...(row as unknown as Package), ...mediaAttributes(row) }))
    },
    hasPackage(id: string) {
      return Boolean(packageExists.get(id))
    },
    history(id: string): CustomerDetail['history'] {
      type EventRow = Omit<CustomerDetail['history'][number], 'before' | 'after'> & { before: string | null; after: string }
      return (history.all(id) as unknown as EventRow[]).map(event => ({
        ...event,
        before: event.before ? JSON.parse(event.before) : null,
        after: JSON.parse(event.after),
      }))
    },
    tray(): TrayPerson[] {
      const threshold = overweightLimit()
      const customers: TrayPerson[] = (trayCustomers.all() as CustomerRow[])
        .map(row => describe(row, threshold))
        .filter(customer => customer.eligible && !customer.hasActiveAssignment)
        .map(customer => ({
          id: customer.id, name: customer.name, source: 'customer', weightLb: customer.weightLb,
          blockType: customer.jumpType === 'tandem' ? 'tandem_passenger' : customer.jumpType,
          overweight: customer.overweight, media: customer.media,
        }))
      const customerIds = new Set(customers.map(customer => customer.id))
      const staff = staffTray.all() as unknown as Pick<TrayPerson, 'id' | 'name' | 'blockType'>[]
      return [
        ...staff.filter(person => !customerIds.has(person.id))
          .map((person): TrayPerson => ({ ...person, source: 'staff', weightLb: null, overweight: false })),
        ...customers,
      ]
    },
    insert(id: string, input: BookingInput, bookingType: Customer['bookingType'], scheduledAt: string, now: string) {
      insert.run(id, input.name.trim(), input.phone.trim(), input.jumpType, bookingType, scheduledAt, input.packageId,
        input.paymentStatus, bookingType === 'walk_in' ? 'arrived' : 'expected', now, now)
    },
    updateBooking(id: string, input: BookingInput, scheduledAt: string, now: string) {
      updateBooking.run(input.name.trim(), input.phone.trim(), input.jumpType, scheduledAt, input.packageId, input.paymentStatus, now, id)
    },
    updateChecklist(id: string, check: Pick<Customer, 'arrivalStatus' | 'weightLb' | 'weighedAt' | 'waiverSigned' | 'paymentStatus'>, now: string) {
      updateChecklist.run(check.arrivalStatus, check.weightLb, check.weighedAt, Number(check.waiverSigned), check.paymentStatus, now, id)
    },
    cancel(id: string, now: string) {
      cancel.run(now, id)
    },
  }
}
