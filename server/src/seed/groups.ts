import type { DatabaseSync } from 'node:sqlite'
import { denverDay, fromDenverLocal } from '../../../shared/src/denver-time.js'
import type { JumpType } from '../../../shared/src/customers.js'
import { customerStore } from '../db/customers.js'
import { groupStore } from '../db/groups.js'

type DemoGuest = {
  name: string
  weight?: number
  jump?: JumpType
  packageId?: string
  owes?: boolean
}

export function nameDemoGuest(db: DatabaseSync, id: string, guest: DemoGuest, now: string) {
  db.prepare(`UPDATE customers SET name=?, is_placeholder=0, jump_type=COALESCE(?,jump_type),
    package_id=COALESCE(?,package_id), arrival_status=?, waiver_signed=?, payment_status=?, weight_lb=?, weighed_at=?,
    updated_at=?, version=version+1 WHERE id=?`).run(guest.name, guest.jump ?? null, guest.packageId ?? null,
    guest.weight === undefined ? 'expected' : 'arrived', Number(guest.weight !== undefined), guest.owes ? 'owes' : 'paid',
    guest.weight ?? null, guest.weight === undefined ? null : now, now, id)
}

export function seedGroups(db: DatabaseSync, clock: Date) {
  const groups = groupStore(db)
  const customers = customerStore(db)
  const day = denverDay(clock)
  const now = clock.toISOString()

  function sample(id: string, name: string, time: string, size: number, caller: DemoGuest, guests: DemoGuest[]) {
    const customerId = 'demo-party-' + id
    if (customers.get(customerId) || size > groups.limit()) return null
    const scheduledAt = fromDenverLocal(`${day}T${time}`)!
    db.prepare(`INSERT INTO customers(id,name,phone,jump_type,booking_type,scheduled_at,package_id,created_at,updated_at)
      VALUES(?,?,'303-555-0186','tandem','reservation',?,'demo-tandem',?,?)`)
      .run(customerId, caller.name, scheduledAt, now, now)
    nameDemoGuest(db, customerId, caller, now)
    const party = groups.create(customers.get(customerId)!, size, name, now)
    const placeholders = party.members.filter(member => member.isPlaceholder)
    for (const [index, guest] of guests.entries()) nameDemoGuest(db, placeholders[index].id, guest, now)
    return groups.booking(party.id)
  }

  sample('glen', 'Glen party', '11:00', 5, { name: 'Mica Glen', owes: true }, [
    { name: 'August Finch', weight: 173, packageId: 'demo-ultimate' },
    { name: 'Aspen Glen', packageId: 'demo-photos', owes: true },
  ])
  sample('ember', 'Ember party', '11:30', 3, { name: 'Wren Ember', weight: 166 }, [
    { name: 'Hollis Rowan', weight: 185, packageId: 'demo-ultimate' },
    { name: 'Cameron Vale', weight: 158, jump: 'aff', packageId: 'demo-aff' },
  ])
  const split = sample('mesa', 'Mesa party', '13:45', 4, { name: 'Arden Mesa' }, [
    { name: 'Perry Vale' }, { name: 'Kit Mesa' }, { name: 'Raven Mesa' },
  ])
  if (split) {
    const id = `${split.id}-late`
    groups.openPreference(id, split.id, day, 'Mesa later', now)
    for (const member of split.members.filter(member => member.id !== split.callerId).slice(0, 2)) {
      groups.setPreference(member, id, now)
    }
  }
}
