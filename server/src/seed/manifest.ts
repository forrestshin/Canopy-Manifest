import type { DatabaseSync } from 'node:sqlite'
import { denverDay, fromDenverLocal } from '../../../shared/src/denver-time.js'
import { manifestStore } from '../db/manifest.js'

export function seedManifest(db: DatabaseSync, clock: Date) {
  const store = manifestStore(db)
  const day = denverDay(clock)
  const rows = [
    { id: 'demo-load-1', time: '08:00', instructor: 'demo-instructor-1', passenger: 'demo-customer-2', media: null },
    { id: 'demo-load-2', time: '08:35', instructor: 'demo-instructor-2', passenger: 'demo-customer-3', media: 'demo-media-1' },
    { id: 'demo-load-3', time: '10:00', instructor: null, passenger: null, media: null },
    { id: 'demo-load-4', time: '10:35', instructor: 'demo-instructor-4', passenger: 'demo-customer-13', media: null },
  ]
  const insert = db.prepare(`
    INSERT INTO loads (id, aircraft_id, sequence, planned_at)
    SELECT ?, 'demo-aircraft', COALESCE(MAX(sequence), 0) + 1, ? FROM loads WHERE aircraft_id = 'demo-aircraft'
    ON CONFLICT(id) DO NOTHING
  `)
  for (const row of rows) {
    const scheduled = fromDenverLocal(`${day}T${row.time}`)!
    const startOfDay = Date.parse(fromDenverLocal(`${day}T00:00`)!)
    const historical = Math.max(startOfDay, clock.getTime() - (row.id === 'demo-load-1' ? 57 : 22) * 60000)
    const historicalLoad = row.id === 'demo-load-1' || row.id === 'demo-load-2'
    const at = historicalLoad ? new Date(Math.min(Date.parse(scheduled), historical)).toISOString() : scheduled
    if (insert.run(row.id, at).changes === 0) continue

    let passengerId: string | null = null
    const instructor = row.instructor && store.staff(row.instructor)
    if (row.instructor && instructor && Number(instructor.instructor) === 1
      && instructor.availability === 'available' && !store.activeFor(row.instructor)) {
      const parentId = store.add(row.id, { staffId: row.instructor, customerId: null, blockType: 'instructor', parentId: null }, at)
      const customer = row.passenger && store.customers.get(row.passenger)
      if (row.passenger && customer && customer.eligible && customer.jumpType === 'tandem' && !customer.hasActiveAssignment) {
        passengerId = store.add(row.id, { staffId: null, customerId: row.passenger, blockType: 'tandem_passenger', parentId }, at)
      }
    }
    const media = row.media && store.staff(row.media)
    if (row.media && passengerId && row.passenger && store.customers.get(row.passenger)?.media.flyer && media && Number(media.media) === 1 && media.availability === 'available' && !store.activeFor(row.media)) {
      store.add(row.id, { staffId: row.media, customerId: null, blockType: 'media_flyer', parentId: passengerId }, at)
    }
    if (historicalLoad) {
      const base = Date.parse(at)
      for (const [state, offset] of [['boarding', 0], ['airborne', 5], ['landed', 20]] as const) {
        store.transition(row.id, state, null, new Date(Math.min(clock.getTime(), base + offset * 60_000)).toISOString())
      }
      const completedAt = new Date(Math.min(clock.getTime(), base + 22 * 60_000)).toISOString()
      store.complete(row.id, completedAt)
      store.transition(row.id, 'completed', null, completedAt)
    }
    if (row.id === 'demo-load-4') store.transition(row.id, 'boarding', null, at)
  }
}
