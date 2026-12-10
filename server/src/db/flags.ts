import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { AssignmentFlag, Restriction, WorkloadView } from '../../../shared/src/workload.js'
import { operatingDay } from '../domain/workload.js'
import { ManifestError } from '../domain/manifest.js'
import type { AuditEntry } from './changes.js'
import { requireVersion } from './changes.js'
import { workloadStore } from './workload.js'

interface ScheduledLoad { id: string; aircraftId: string; plannedAt: string | null; sequence: number }
interface Passenger { id: string; weightLb: number | null }
interface Condition {
  kind: 'restriction' | 'overweight'
  restrictionId: string | null
  reason: string
  fingerprint: string
  equivalentFingerprint?: string
}
interface ExistingFlag extends Condition, AssignmentFlag { status: 'open' | 'cleared' }

export function flagStore(db: DatabaseSync) {
  const workload = workloadStore(db)

  function evaluator() {
    const settings = workload.settings()
    const boundary = settings?.operatingDayStart ?? '00:00'
    const threshold = settings?.overweightLimitLb ?? 220
    const restrictions = workload.restrictions().filter(rule => rule.active)
    const schedules = db.prepare(`
      SELECT id, aircraft_id AS aircraftId, planned_at AS plannedAt, created_at AS createdAt, sequence FROM loads
      WHERE state <> 'canceled' ORDER BY sequence, id
    `).all() as unknown as (ScheduledLoad & { createdAt: string })[]
    const instructors = db.prepare(`
      SELECT staff_id AS staffId, load_id AS loadId FROM assignments
      WHERE block_type = 'instructor' AND state <> 'canceled'
    `).all() as unknown as { staffId: string; loadId: string }[]
    const scheduledDays = new Map(schedules.map(load => [load.id, operatingDay(load.plannedAt ?? load.createdAt, boundary).day]))

    function adjacent(load: ScheduledLoad, staffId: string) {
      const day = scheduledDays.get(load.id)
      if (!day) return []
      const ordered = schedules.filter(item => item.aircraftId === load.aircraftId && scheduledDays.get(item.id) === day)
      const index = ordered.findIndex(item => item.id === load.id)
      return [ordered[index - 1], ordered[index + 1]].filter(item =>
        item && instructors.some(instructor => instructor.staffId === staffId && instructor.loadId === item.id))
    }

    function restrictionCondition(rule: Restriction, load: ScheduledLoad, passenger: Passenger | null) {
      if (rule.kind === 'operational_note') return { reason: `Operational note: ${rule.note}`, trigger: [rule.note] }
      if (rule.kind === 'max_passenger_weight' && passenger?.weightLb != null && passenger.weightLb > rule.limitLb!) {
        return { reason: `Passenger exceeds the instructor’s ${rule.limitLb} lb limit`, trigger: [rule.limitLb, passenger.id, passenger.weightLb] }
      }
      if (rule.kind === 'no_back_to_back') {
        const neighbors = adjacent(load, rule.staffId)
        if (neighbors.length) return { reason: `Back-to-back with ${neighbors.map(item => `Load ${item.sequence}`).join(' and ')}`,
          trigger: neighbors.map(item => item.id).sort() }
      }
      return null
    }

    return (load: ScheduledLoad, staffId: string, passenger: Passenger | null): Condition[] => {
      const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
      const result: Condition[] = []
      for (const rule of restrictions) {
        if (rule.staffId !== staffId) continue
        const condition = restrictionCondition(rule, load, passenger)
        if (condition) result.push({ kind: 'restriction', restrictionId: rule.id, reason: condition.reason,
          fingerprint: hash([rule.kind, ...condition.trigger]),
          equivalentFingerprint: rule.kind === 'no_back_to_back' && condition.trigger.length === 2
            ? hash([rule.kind, ...[...condition.trigger].reverse()]) : undefined })
      }
      if (passenger?.weightLb != null && passenger.weightLb > threshold) {
        result.push({ kind: 'overweight', restrictionId: null, reason: `Passenger exceeds the ${threshold} lb overweight limit`,
          fingerprint: hash([threshold, passenger.id, passenger.weightLb]) })
      }
      return result
    }
  }

  function plan() {
    const evaluate = evaluator()
    const assigned = db.prepare(`
      SELECT i.id AS assignmentId, i.staff_id AS staffId, l.id, l.aircraft_id AS aircraftId, l.planned_at AS plannedAt,
        l.sequence, c.id AS customerId, c.weight_lb AS weightLb
      FROM assignments i JOIN loads l ON l.id = i.load_id
      LEFT JOIN assignments p ON p.parent_assignment_id = i.id AND p.state = 'active' AND p.block_type = 'tandem_passenger'
      LEFT JOIN customers c ON c.id = p.customer_id
      WHERE i.block_type = 'instructor' AND i.state = 'active' AND l.state NOT IN ('completed', 'canceled')
    `).all() as unknown as (ScheduledLoad & { assignmentId: string; staffId: string; customerId: string | null; weightLb: number | null })[]
    const existing = db.prepare(`
      SELECT f.id, f.assignment_id AS assignmentId, f.kind, f.restriction_id AS restrictionId,
        f.reason, f.fingerprint, f.status, f.version FROM flags f
      JOIN assignments a ON a.id = f.assignment_id WHERE f.retired_at IS NULL AND a.state <> 'completed'
    `).all() as unknown as ExistingFlag[]
    const key = (flag: { assignmentId: string; kind: string; restrictionId: string | null }) =>
      JSON.stringify([flag.assignmentId, flag.kind, flag.restrictionId])
    const desired = assigned.flatMap(assignment =>
      evaluate(assignment, assignment.staffId, assignment.customerId ? { id: assignment.customerId, weightLb: assignment.weightLb } : null)
        .map(flag => ({ ...flag, assignmentId: assignment.assignmentId })))
    const solo = db.prepare(`
      SELECT a.id AS assignmentId, c.id, c.weight_lb AS weightLb
      FROM assignments a JOIN customers c ON c.id = a.customer_id
      WHERE a.state = 'active' AND a.block_type IN ('fun_jumper', 'aff')
    `).all() as unknown as (Passenger & { assignmentId: string })[]
    for (const customer of solo) {
      desired.push(...evaluate({ id: '', aircraftId: '', plannedAt: null, sequence: 0 }, '', customer)
        .map(flag => ({ ...flag, assignmentId: customer.assignmentId })))
    }
    const old = new Map(existing.map(flag => [key(flag), flag]))
    const next = new Map(desired.map(flag => [key(flag), flag]))
    const same = (current: ExistingFlag | undefined, desired: Condition | undefined) =>
      current && desired && (current.fingerprint === desired.fingerprint || current.fingerprint === desired.equivalentFingerprint)
    return {
      retire: existing.filter(flag => !same(flag, next.get(key(flag)))),
      create: desired.filter(flag => !same(old.get(key(flag)), flag)),
      rename: desired.flatMap(flag => {
        const previous = old.get(key(flag))
        return previous && same(previous, flag) && previous.reason !== flag.reason
          ? [{ ...flag, id: previous.id }] : []
      }),
    }
  }

  return {
    evaluator,
    needsReconciliation() {
      const pending = plan()
      return Boolean(pending.create.length || pending.retire.length || pending.rename.length)
    },
    reconcile(now: string, restoreCleared: readonly string[] = []): AuditEntry[] {
      const pending = plan()
      const audits: AuditEntry[] = []
      const retire = db.prepare('UPDATE flags SET retired_at = ?, updated_at = ?, version = version + 1 WHERE id = ?')
      for (const flag of pending.retire) {
        retire.run(now, now, flag.id)
        audits.push({ action: 'flag_removed', topic: 'flags', entityId: flag.id,
          before: { assignmentId: flag.assignmentId, status: flag.status }, after: { retired: true } })
      }
      const insert = db.prepare(`
        INSERT INTO flags (id, assignment_id, kind, restriction_id, reason, fingerprint, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      const lookup = db.prepare(`SELECT id, assignment_id AS assignmentId, restriction_id AS restrictionId, fingerprint
        FROM flags WHERE id = ? AND status = 'cleared' AND retired_at IS NOT NULL`)
      const previousClears = restoreCleared.flatMap(id => {
        const row = lookup.get(id)
        return row ? [row] : []
      })
      for (const flag of pending.create) {
        const cleared = previousClears.find(row => row.assignmentId === flag.assignmentId && row.restrictionId === flag.restrictionId
          && (row.fingerprint === flag.fingerprint || row.fingerprint === flag.equivalentFingerprint))
        if (cleared) {
          const id = String(cleared.id)
          db.prepare('UPDATE flags SET retired_at = NULL, reason = ?, version = version + 1, updated_at = ? WHERE id = ?')
            .run(flag.reason, now, id)
          audits.push({ action: 'flag_restored', topic: 'flags', entityId: id,
            before: { retired: true }, after: { retired: false, status: 'cleared' } })
          continue
        }
        const flagId = randomUUID()
        insert.run(flagId, flag.assignmentId, flag.kind, flag.restrictionId, flag.reason, flag.fingerprint, now, now)
        audits.push({ action: 'flag_created', topic: 'flags', entityId: flagId, before: null,
          after: { assignmentId: flag.assignmentId, kind: flag.kind, restrictionId: flag.restrictionId } })
      }
      for (const flag of pending.rename) {
        db.prepare('UPDATE flags SET reason = ?, updated_at = ?, version = version + 1 WHERE id = ?').run(flag.reason, now, flag.id)
        audits.push({ action: 'flag_description_updated', topic: 'flags', entityId: flag.id,
          before: { assignmentId: flag.assignmentId }, after: { descriptionChanged: true } })
      }
      return audits
    },
    open() {
      return db.prepare(`
        SELECT f.id, f.assignment_id AS assignmentId, f.reason, f.version
        FROM flags f JOIN assignments a ON a.id = f.assignment_id
        WHERE f.status = 'open' AND f.retired_at IS NULL AND a.state = 'active'
        ORDER BY f.created_at, f.id
      `).all() as unknown as AssignmentFlag[]
    },
    openForInstructors() {
      return db.prepare(`
        SELECT f.id, f.reason,
          CASE WHEN a.block_type = 'instructor' THEN a.staff_id ELSE parent.staff_id END AS staffId
        FROM flags f JOIN assignments a ON a.id = f.assignment_id
        LEFT JOIN assignments parent ON parent.id = a.parent_assignment_id AND parent.block_type = 'instructor'
        WHERE f.status = 'open' AND f.retired_at IS NULL AND a.state = 'active'
          AND (a.block_type = 'instructor' OR parent.id IS NOT NULL)
        ORDER BY f.created_at, f.id
      `).all() as unknown as WorkloadView['openFlags']
    },
    guard(load: { id: string }, next: string) {
      if (next !== 'boarding') return
      if (db.prepare(`
        SELECT 1 FROM flags f JOIN assignments a ON a.id = f.assignment_id
        WHERE a.load_id = ? AND a.state = 'active' AND f.status = 'open' AND f.retired_at IS NULL
      `).get(load.id)) {
        throw new ManifestError(409, 'OPEN_FLAGS', 'Clear all open flags on this load before boarding.')
      }
    },
    clear(id: string, version: number, actor: string, now: string) {
      const row = db.prepare(`
        SELECT f.version, f.status, f.assignment_id AS assignmentId FROM flags f
        JOIN assignments a ON a.id = f.assignment_id
        WHERE f.id = ? AND f.retired_at IS NULL AND a.state = 'active'
      `).get(id) as { version: number; status: string; assignmentId: string } | undefined
      if (!row) throw new ManifestError(409, 'FLAG_REMOVED', 'This flag is no longer on the load. Refresh the manifest.')
      requireVersion(row, version)
      if (row.status !== 'open') throw new ManifestError(409, 'FLAG_CLEARED', 'This flag is already cleared.')
      db.prepare(`
        UPDATE flags SET status = 'cleared', cleared_by = ?, cleared_at = ?, updated_at = ?, version = version + 1 WHERE id = ?
      `).run(actor, now, now, id)
      return { action: 'flag_cleared', topic: 'flags' as const, entityId: id,
        before: { assignmentId: row.assignmentId, status: 'open' },
        after: { assignmentId: row.assignmentId, status: 'cleared' }, result: { id } }
    },
  }
}
