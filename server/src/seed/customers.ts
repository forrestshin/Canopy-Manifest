import type { DatabaseSync } from 'node:sqlite'
import { denverDay, fromDenverLocal } from '../../../shared/src/denver-time.js'

export function seedCustomers(db: DatabaseSync, now: Date, fresh: boolean) {
  db.exec(`
    INSERT INTO packages (id, name, price_cents, jump_type) VALUES
      ('demo-tandem', 'Tandem Jump', 23500, 'tandem'),
      ('demo-sport', 'Sport Jump', 3500, 'fun_jumper'),
      ('demo-aff', 'AFF Student Jump', 19500, 'aff')
    ON CONFLICT(id) DO NOTHING
  `)
  db.exec(`
    INSERT INTO packages (id, name, price_cents, photos, video, flyer, jump_type) VALUES
      ('demo-standard', 'Standard', 24900, 0, 0, 0, 'tandem'),
      ('demo-photos', 'Photos', 28900, 1, 0, 0, 'tandem'),
      ('demo-video', 'Video', 30900, 0, 1, 0, 'tandem'),
      ('demo-both', 'Photos and video', 34900, 1, 1, 0, 'tandem'),
      ('demo-ultimate', 'Ultimate', 39900, 1, 1, 1, 'tandem')
    ON CONFLICT(id) DO NOTHING
  `)
  const mediaPackages: Record<number, string> = { 0: 'demo-photos', 1: 'demo-ultimate', 2: 'demo-ultimate', 5: 'demo-video', 9: 'demo-both', 12: 'demo-ultimate' }
  if (fresh) mediaPackages[11] = 'demo-standard'
  const insert = db.prepare(`
    INSERT INTO customers (id, name, phone, jump_type, booking_type, scheduled_at, package_id,
      weight_lb, weighed_at, arrival_status, waiver_signed, payment_status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING
  `)
  const demoDay = denverDay(now)
  const measuredAt = now.toISOString()
  const bookings = [
    ['Maya Brooks', 'tandem', 'reservation', '08:30', null, 'expected', 0, 'owes'],
    ['Theo Park', 'tandem', 'reservation', '09:00', 184, 'arrived', 1, 'paid'],
    ['Nina Wells', 'tandem', 'walk_in', '09:30', 232, 'arrived', 1, 'paid'],
    ['Jamie Solis', 'fun_jumper', 'walk_in', '10:00', 157, 'arrived', 1, 'paid'],
    ['Rory Kent', 'aff', 'reservation', '10:15', 143, 'arrived', 1, 'paid'],
    ['Skyler Fox', 'tandem', 'reservation', '10:30', null, 'expected', 0, 'paid'],
    ['Parker Dean', 'aff', 'reservation', '11:00', null, 'expected', 0, 'owes'],
    ['Riley Stone', 'fun_jumper', 'walk_in', '11:15', 172, 'arrived', 0, 'paid'],
    ['Casey Lane', 'tandem', 'walk_in', '11:30', null, 'arrived', 1, 'owes'],
    ['Tatum Gray', 'tandem', 'reservation', '12:15', null, 'expected', 0, 'owes'],
    ['Ari Reed', 'aff', 'reservation', '13:00', 190, 'arrived', 1, 'owes'],
    ['Devon Lake', 'tandem', 'reservation', '14:00', null, 'expected', 0, 'owes'],
    ['Finley Reed', 'tandem', 'walk_in', '10:45', 168, 'arrived', 1, 'paid'],
  ] as const
  const packageIds = { tandem: 'demo-tandem', fun_jumper: 'demo-sport', aff: 'demo-aff' }
  for (const [index, [name, jump, type, time, weight, arrival, waiver, payment]] of bookings.entries()) {
    const scheduledAt = fromDenverLocal(`${demoDay}T${time}`)!
    insert.run(`demo-customer-${index + 1}`, name, `303-555-01${String(index + 1).padStart(2, '0')}`,
      jump, type, scheduledAt, mediaPackages[index] ?? packageIds[jump], weight, weight === null ? null : measuredAt, arrival, waiver, payment)
  }
}
