import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { TrayPerson } from '../../../shared/src/customers.js'
import { editableLoad, loadStates } from '../../../shared/src/manifest.js'
import type { BlockType, ManifestAssignment, ManifestLoad, ManifestView, LoadState } from '../../../shared/src/manifest.js'
import { customerStore } from './customers.js'

interface AssignmentRow {
  id: string
  loadId: string
  personId: string
  customerId: string | null
  staffId: string | null
  parentId: string | null
  blockType: BlockType
  state: ManifestAssignment['state']
  version: number
  name: string
  recordedWeight: number | null
  completionCounted: number
}

type LoadRow = Omit<ManifestLoad, 'assignments'>
const editableStates = loadStates.filter(editableLoad)

const selectLoads = `
  SELECT l.id, l.aircraft_id AS aircraftId, l.sequence, l.state, l.planned_at AS plannedAt,
    l.delay_reason AS delayReason, l.version, a.seat_capacity AS capacity
  FROM loads l JOIN aircraft a ON a.id = l.aircraft_id
`
const selectAssignments = `
  SELECT b.id, b.load_id AS loadId, b.person_id AS personId, b.staff_id AS staffId,
    b.customer_id AS customerId, COALESCE(b.parent_assignment_id,b.media_parent_id) AS parentId, b.block_type AS blockType,
    b.state, b.version, COALESCE(s.name, c.name) AS name, j.passenger_weight_lb AS recordedWeight, (j.id IS NOT NULL AND j.voided_at IS NULL) AS completionCounted
  FROM assignments b LEFT JOIN staff s ON s.id = b.staff_id LEFT JOIN customers c ON c.id = b.customer_id
  LEFT JOIN jump_completions j ON j.assignment_id = b.id
`

export type AssignmentInput = Pick<AssignmentRow, 'customerId' | 'staffId' | 'parentId' | 'blockType'>

const transitionStamp = {
  created: null, boarding: 'boarding_at', airborne: 'airborne_at', landed: 'landed_at', completed: 'completed_at',
  delayed: 'delayed_at', canceled: 'canceled_at',
} satisfies Record<LoadState, string | null>

export function manifestStore(db: DatabaseSync) {
  const customers = customerStore(db)

  function load(id: string) {
    return db.prepare(`${selectLoads} WHERE l.id = ?`).get(id) as LoadRow | undefined
  }
  function assignments(loadId: string) {
    return db.prepare(`${selectAssignments} WHERE b.load_id = ? AND b.state <> 'canceled' ORDER BY b.rowid`)
      .all(loadId) as unknown as AssignmentRow[]
  }
  function versionLoad(id: string, now: string) {
    db.prepare('UPDATE loads SET version = version + 1, updated_at = ? WHERE id = ?').run(now, id)
  }

  return {
    load,
    assignments,
    customers,
    aircraft() {
      return db.prepare('SELECT id, name FROM aircraft ORDER BY name, id').all() as unknown as ManifestView['aircraft']
    },
    duration() {
      return db.prepare("SELECT load_duration_minutes AS minutes, version FROM settings WHERE id = 'default'")
        .get() as ManifestView['duration'] | undefined
    },
    nextForSuggestions() {
      return db.prepare(`
        ${selectLoads}
        WHERE l.state IN (${editableStates.map(() => '?').join(', ')})
          AND (SELECT count(*) FROM assignments b WHERE b.load_id = l.id AND b.state = 'active') < a.seat_capacity
        ORDER BY l.sequence, l.id LIMIT 1
      `).get(...editableStates) as LoadRow | undefined
    },
    candidates(blockType: BlockType): TrayPerson[] {
      if (blockType !== 'instructor' && blockType !== 'media_flyer') {
        return customers.tray().filter(person => person.blockType === blockType)
      }
      const rows = db.prepare(`
        SELECT s.id, s.name FROM staff s
        WHERE s.availability = 'available'
          AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.person_id = s.id AND a.state = 'active')
          AND CASE WHEN ? = 'instructor'
            THEN EXISTS (SELECT 1 FROM staff_roles r WHERE r.staff_id = s.id AND r.role = 'instructor')
            ELSE s.is_media_flyer END
      `).all(blockType) as unknown as { id: string; name: string }[]
      return rows.map(row => ({ ...row, blockType, source: 'staff', weightLb: null, overweight: false }))
    },
    view(): ManifestLoad[] {
      const loads = db.prepare(`${selectLoads} ORDER BY l.sequence, l.id`).all() as unknown as LoadRow[]
      return loads.map(row => ({
        ...row,
        assignments: assignments(row.id).map(block => {
          const customer = block.customerId ? customers.get(block.customerId) : null
          return {
            id: block.id, personId: block.personId, parentId: block.parentId, version: block.version,
            name: block.name, state: block.state, blockType: block.blockType, source: block.staffId ? 'staff' : 'customer',
            weightLb: block.state === 'completed' && customer ? block.recordedWeight : customer?.weightLb ?? null,
            overweight: block.state === 'completed' && customer
              ? block.recordedWeight !== null && block.recordedWeight > customer.overweightLimitLb
              : customer?.overweight ?? false,
            media: customer?.media, groupMark: customer?.groupMark,
            packageChange: customer?.jumpType === 'tandem' ? {
              id: customer.id, version: customer.version, packageId: customer.packageId, packageName: customer.packageName,
              priceCents: customer.priceCents, paymentStatus: customer.paymentStatus, packagePolicy: customer.packagePolicy,
              media: customer.media,
            } : undefined,
            completionCounted: Boolean(block.completionCounted),
            missingPrerequisites: block.state === 'active' ? customer?.missingPrerequisites ?? [] : [],
          }
        }),
      }))
    },
    create(aircraftId: string, plannedAt: string | null, now: string) {
      const id = randomUUID()
      db.prepare(`
        INSERT INTO loads (id, aircraft_id, sequence, planned_at, created_at, updated_at)
        SELECT ?, ?, COALESCE(MAX(sequence), 0) + 1, ?, ?, ? FROM loads WHERE aircraft_id = ?
      `).run(id, aircraftId, plannedAt, now, now, aircraftId)
      return load(id)!
    },
    plan(id: string, plannedAt: string | null, now: string) {
      db.prepare('UPDATE loads SET planned_at = ?, version = version + 1, updated_at = ? WHERE id = ?').run(plannedAt, now, id)
    },
    loadOrder(aircraftId: string) {
      return db.prepare(`SELECT id, sequence, state, version FROM loads WHERE aircraft_id = ?
        ORDER BY sequence, id`).all(aircraftId) as unknown as Pick<LoadRow, 'id' | 'sequence' | 'state' | 'version'>[]
    },
    reorder(changes: { id: string; sequence: number }[], occupied: ReadonlySet<number>, now: string) {
      // Stage in unused positive slots so even a unique index permits a rotation.
      const stage = db.prepare('UPDATE loads SET sequence = ? WHERE id = ?')
      const finish = db.prepare('UPDATE loads SET sequence = ?, version = version + 1, updated_at = ? WHERE id = ?')
      let temporary = 1
      for (const change of changes) {
        while (occupied.has(temporary)) temporary++
        stage.run(temporary++, change.id)
      }
      for (const change of changes) finish.run(change.sequence, now, change.id)
    },
    setDuration(minutes: number, now: string) {
      db.prepare("UPDATE settings SET load_duration_minutes = ?, version = version + 1, updated_at = ? WHERE id = 'default'").run(minutes, now)
    },
    transition(id: string, state: LoadState, reason: string | null, now: string) {
      const stamp = transitionStamp[state]
      db.prepare(`
        UPDATE loads SET state = ?, delay_reason = ?, updated_at = ?, version = version + 1
        ${stamp ? `, ${stamp} = ?` : ''} WHERE id = ?
      `).run(state, reason, now, ...(stamp ? [now] : []), id)
    },
    rewind(id: string, state: LoadState, now: string) {
      const row = db.prepare('SELECT boarding_at, airborne_at, landed_at, completed_at, delayed_at, canceled_at FROM loads WHERE id = ?').get(id)!
      const milestones = ['boarding_at', 'airborne_at', 'landed_at', 'completed_at'] as const
      const keep = ['created', 'boarding', 'airborne', 'landed'].indexOf(state)
      const cleared = [...milestones.slice(Math.max(0, keep)), 'delayed_at', 'canceled_at']
      db.prepare(`UPDATE loads SET state=?, delay_reason=NULL, updated_at=?, version=version+1, ${cleared.map(field => `${field}=NULL`).join(', ')} WHERE id=?`).run(state, now, id)
      return Object.fromEntries(cleared.map(field => [field, row[field] as string | null]))
    },
    voidCompletion(id: string, actor: string, reason: string, now: string) {
      return db.prepare(`UPDATE jump_completions SET voided_at=?, voided_by=?, void_reason=?, updated_at=?, version=version+1
        WHERE assignment_id=? AND voided_at IS NULL`).run(now, actor, reason, now, id).changes === 1
    },
    assignment(id: string) {
      return db.prepare(`${selectAssignments} WHERE b.id = ?`).get(id) as AssignmentRow | undefined
    },
    activeFor(personId: string) {
      return db.prepare("SELECT id FROM assignments WHERE person_id = ? AND state = 'active'").get(personId)
    },
    staff(id: string) {
      return db.prepare(`
        SELECT availability, is_media_flyer AS media,
          EXISTS (SELECT 1 FROM staff_roles WHERE staff_id = staff.id AND role = 'instructor') AS instructor
        FROM staff WHERE id = ?
      `).get(id)
    },
    instructorSchedules(id: string, exceptLoad: string, movingFrom: string | null) {
      return db.prepare(`
        SELECT l.sequence, l.state, l.planned_at AS plannedAt FROM assignments b JOIN loads l ON l.id = b.load_id
        WHERE b.person_id = ? AND b.block_type IN ('instructor','media_flyer') AND b.state <> 'canceled'
          AND l.id <> ? AND l.id IS NOT ? AND l.state <> 'canceled'
      `).all(id, exceptLoad, movingFrom) as unknown as Pick<LoadRow, 'sequence' | 'plannedAt' | 'state'>[]
    },
    add(loadId: string, input: AssignmentInput, now: string) {
      const id = randomUUID()
      db.prepare(`
        INSERT INTO assignments (id, load_id, staff_id, customer_id, block_type, parent_assignment_id, media_parent_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, loadId, input.staffId, input.customerId, input.blockType, input.blockType === 'media_flyer' ? null : input.parentId,
        input.blockType === 'media_flyer' ? input.parentId : null, now, now)
      return id
    },
    closeAssignment(id: string, state: 'active' | 'canceled' | 'completed', now: string) {
      db.prepare('UPDATE assignments SET state = ?, version = version + 1, updated_at = ? WHERE id = ?').run(state, now, id)
    },
    versionLoad,
    complete(loadId: string, now: string) {
      const members = assignments(loadId).filter(block => block.state === 'active')
      const insert = db.prepare(`
        INSERT INTO jump_completions (id, assignment_id, load_id, customer_id, block_type, instructor_id,
          passenger_weight_lb, completed_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(assignment_id) DO UPDATE SET assignment_id=excluded.assignment_id, instructor_id=excluded.instructor_id,
          passenger_weight_lb=excluded.passenger_weight_lb, completed_at=excluded.completed_at, updated_at=excluded.updated_at,
          voided_at=NULL, voided_by=NULL, void_reason=NULL, version=jump_completions.version+1
        WHERE jump_completions.voided_at IS NOT NULL
        ON CONFLICT(load_id, customer_id) DO UPDATE SET assignment_id=excluded.assignment_id, instructor_id=excluded.instructor_id,
          passenger_weight_lb=excluded.passenger_weight_lb, completed_at=excluded.completed_at, updated_at=excluded.updated_at,
          voided_at=NULL, voided_by=NULL, void_reason=NULL, version=jump_completions.version+1
        WHERE jump_completions.voided_at IS NOT NULL
      `)
      for (const member of members) {
        const parent = members.find(candidate => candidate.id === member.parentId)
        const passenger = members.find(candidate => candidate.parentId === member.id)
        const instructor = member.blockType === 'media_flyer' ? members.find(candidate => candidate.id === parent?.parentId) : parent
        const customerId = member.customerId ?? passenger?.customerId
        const weight = customerId ? customers.get(customerId)?.weightLb ?? null : null
        insert.run(randomUUID(), member.id, loadId, member.customerId, member.blockType,
          instructor?.staffId ?? (member.blockType === 'instructor' ? member.staffId : null), weight, now, now, now)
        db.prepare("UPDATE assignments SET state = 'completed', version = version + 1, updated_at = ? WHERE id = ?").run(now, member.id)
      }
      return members
    },
  }
}
