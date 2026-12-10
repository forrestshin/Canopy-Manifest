import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ReadinessEntry, ReadinessKind, ReadinessStatus, ReadinessView } from '../../../shared/src/readiness.js'
import { overallReadiness, readinessBlockers, sampleDurations, upcomingLoads } from '../domain/readiness.js'
import type { Sample } from '../domain/readiness.js'
import { operatingDay } from '../domain/workload.js'
import { ManifestError } from '../domain/manifest.js'
import type { AuditEntry } from './changes.js'
import { VersionConflict } from './changes.js'

type Row = ReadinessEntry & { loadId: string | null }
type Resource = { kind: ReadinessKind; id: string }
type Values = Pick<Row, 'status' | 'estimatedAt' | 'startedAt' | 'readyAt' | 'loadId'>
const select = `
  SELECT r.id,r.version,r.status,r.estimated_ready_at AS estimatedAt,r.started_at AS startedAt,
    r.ready_at AS readyAt,r.status_at AS statusAt,r.load_id AS loadId,r.updated_at AS updatedAt,s.name AS actorName
  FROM readiness_entries r LEFT JOIN staff s ON s.id = r.status_actor_id
`

export function readinessStore(db: DatabaseSync) {
  const aircraft = () => db.prepare('SELECT id,name FROM aircraft ORDER BY name,id').all() as unknown as { id: string; name: string }[]
  const settings = db.prepare("SELECT operating_day_start AS start, turnaround_min_samples AS minimum FROM settings WHERE id = 'default'")
  const owner = (kind: ReadinessKind) => kind === 'instructor' ? 'instructor_id' : 'aircraft_id'
  function latest(resource: Resource) {
    return db.prepare(`${select} WHERE r.kind = ? AND r.${owner(resource.kind)} = ? ORDER BY r.rowid DESC LIMIT 1`)
      .get(resource.kind, resource.id) as unknown as Row | undefined
  }
  function recentLanding(aircraftId: string) {
    return db.prepare('SELECT id, landed_at AS at FROM loads WHERE aircraft_id = ? AND landed_at IS NOT NULL ORDER BY landed_at DESC,id LIMIT 1')
      .get(aircraftId) as { id: string; at: string } | undefined
  }
  function crew(loadId: string) {
    return db.prepare(`
      SELECT s.id,s.name FROM assignments a JOIN staff s ON s.id = a.staff_id
      WHERE a.load_id = ? AND a.block_type = 'instructor' AND a.state = 'active' ORDER BY s.name,s.id
    `).all(loadId) as unknown as { id: string; name: string }[]
  }

  function audit(action: string, before: Row | undefined, after: Row): AuditEntry {
    const summary = (row: Row) => ({
      status: row.status, loadId: row.loadId, estimatedAt: row.estimatedAt, startedAt: row.startedAt, readyAt: row.readyAt,
    })
    return { topic: 'readiness', action, entityId: after.id, before: before ? summary(before) : null, after: summary(after) }
  }

  function write(resource: Resource, values: Values, actor: string, now: string, existing?: Row, recordsStatus = true) {
    const id = existing?.id ?? randomUUID()
    if (existing) {
      db.prepare(`
        UPDATE readiness_entries SET status=?, estimated_ready_at=?, started_at=?, ready_at=?, load_id=?,
          actor_id=?, updated_at=?, version=version+1,
          status_actor_id=CASE WHEN status <> ? THEN ? ELSE status_actor_id END,
          status_at=CASE WHEN status <> ? THEN ? ELSE status_at END WHERE id=?
      `).run(values.status, values.estimatedAt, values.startedAt, values.readyAt, values.loadId, actor, now, values.status, actor, values.status, now, id)
    } else {
      db.prepare(`
        INSERT INTO readiness_entries(id,kind,${owner(resource.kind)}, status,estimated_ready_at,started_at,ready_at,load_id,actor_id,created_at,updated_at,status_actor_id,status_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
      `).run(id, resource.kind, resource.id, values.status, values.estimatedAt, values.startedAt, values.readyAt,
        values.loadId, actor, now, now, recordsStatus ? actor : null, now)
    }
    return latest(resource)!
  }

  function expected(resource: Resource, token: { entryId: string | null; version: number }) {
    const before = latest(resource)
    if ((before?.id ?? null) !== token.entryId || (before?.version ?? 0) !== token.version) throw new VersionConflict(before?.version ?? 0)
    return before
  }

  return {
    landed(loadId: string, actor: string, now: string) {
      return crew(loadId).map(instructor => {
        const resource: Resource = { kind: 'instructor', id: instructor.id }
        const before = latest(resource)
        const after = write(resource, { status: 'pending', loadId, startedAt: now, readyAt: null, estimatedAt: null }, actor, now)
        return audit('instructor_landed', before, after)
      })
    },
    update(resource: Resource, token: { entryId: string | null; version: number }, change: {
      status?: ReadinessStatus; estimatedAt?: string | null; fuel?: 'start' | 'finish'
    }, actor: string, now: string) {
      const isInstructor = resource.kind === 'instructor'
      const exists = isInstructor ? db.prepare(`
        SELECT 1 FROM staff_roles WHERE staff_id = ? AND role = 'instructor'
      `).get(resource.id) : db.prepare('SELECT 1 FROM aircraft WHERE id = ?').get(resource.id)
      if (!exists) throw new ManifestError(404, 'READINESS_RESOURCE_MISSING',
        isInstructor ? 'This instructor is no longer on the roster.' : 'This aircraft could not be found.')
      const before = expected(resource, token)
      let existing = before
      const values: Values = {
        status: before?.status ?? 'pending', estimatedAt: before?.estimatedAt ?? null,
        startedAt: before?.startedAt ?? null, readyAt: before?.readyAt ?? null, loadId: before?.loadId ?? null,
      }
      let action = 'readiness_estimate_updated'

      if (change.fuel === 'start') {
        if (before?.status === 'in_progress') throw new ManifestError(409, 'FUELING_ALREADY_STARTED', 'Fueling is already recorded as started.')
        if (before?.readyAt) existing = undefined
        Object.assign(values, { status: 'in_progress', startedAt: now, readyAt: null, estimatedAt: before?.readyAt ? null : values.estimatedAt })
        action = 'fueling_started'
      } else if (change.fuel === 'finish') {
        if (before?.status !== 'in_progress' || !before.startedAt) {
          throw new ManifestError(409, 'FUELING_NOT_STARTED', 'Record fueling started before recording it finished.')
        }
        Object.assign(values, { status: 'ready', readyAt: now, estimatedAt: null })
        action = 'fueling_finished'
      } else if (change.status) {
        const landing = resource.kind === 'aircraft' ? recentLanding(resource.id) : undefined
        if (before?.readyAt && (change.status !== 'ready' || (landing && (landing.id !== before.loadId || landing.at !== before.startedAt)))) {
          existing = undefined
          values.startedAt = isInstructor ? null : landing?.at ?? null
          values.loadId = isInstructor ? null : landing?.id ?? null
          values.estimatedAt = null
          values.readyAt = null
        }
        if (resource.kind === 'aircraft' && landing) {
          values.startedAt = landing.at
          values.loadId = landing.id
        }
        if (change.status === 'ready') {
          const recorded = resource.kind === 'aircraft' && values.loadId && db.prepare(`
            SELECT 1 FROM readiness_entries
            WHERE kind = 'aircraft' AND aircraft_id = ? AND load_id = ? AND started_at = ? AND ready_at IS NOT NULL
          `).get(resource.id, values.loadId, values.startedAt)
          if (recorded && !existing?.readyAt) {
            values.loadId = null
            values.startedAt = null
          }
          values.readyAt ??= now
          values.estimatedAt = null
        }
        values.status = change.status
        action = isInstructor ? 'instructor_ready' : 'aircraft_status_set'
      }
      if (change.estimatedAt !== undefined) {
        if (before?.readyAt && values.status === 'ready') {
          const plane = resource.kind === 'fueling' ? latest({ kind: 'aircraft', id: resource.id }) : undefined
          if (plane?.status !== 'fueling' || before.readyAt >= plane.statusAt || change.estimatedAt === null) {
            throw new ManifestError(409, 'ALREADY_READY', 'This item is already marked ready.')
          }
          existing = undefined
          Object.assign(values, { status: 'pending', startedAt: null, readyAt: null })
        }
        values.estimatedAt = change.estimatedAt
      }
      const result = write(resource, values, actor, now, existing, change.estimatedAt === undefined)
      return { ...audit(action, before, result), result }
    },
    view(now: string): ReadinessView {
      const prefs = settings.get()
      const { start } = operatingDay(now, String(prefs?.start ?? '00:00'))
      const minimum = Number(prefs?.minimum ?? 3)
      const rows = db.prepare(`
        SELECT kind, aircraft_id AS aircraftId, instructor_id AS instructorId, started_at AS startedAt, ready_at AS readyAt
        FROM readiness_entries r WHERE ready_at >= ? AND ready_at <= ?
          AND (r.load_id IS NULL OR EXISTS (SELECT 1 FROM loads l WHERE l.id=r.load_id AND l.landed_at=r.started_at))
      `).all(start, now) as unknown as (Sample & { kind: ReadinessKind; aircraftId: string | null; instructorId: string | null })[]
      const history = (kind: ReadinessKind, id: string) => sampleDurations(rows.filter(row => row.kind === kind
        && (kind === 'instructor' ? row.instructorId : row.aircraftId) === id), start, now)
      const aircraftList = aircraft().map(item => ({
        ...item, readiness: latest({ kind: 'aircraft', id: item.id }) ?? null, fueling: latest({ kind: 'fueling', id: item.id }) ?? null,
      }))
      const source = upcomingLoads(db.prepare(`
        SELECT id,sequence,aircraft_id AS aircraftId,planned_at AS plannedAt,state FROM loads
      `).all() as unknown as { id: string; sequence: number; aircraftId: string; plannedAt: string | null; state: string }[])
      const loads = source.map(load => {
        const { readiness, fueling } = aircraftList.find(item => item.id === load.aircraftId)!
        const instructors = crew(load.id).map(person => ({
          ...person, readiness: latest({ kind: 'instructor', id: person.id }) ?? null,
        }))
        const startMilestone = recentLanding(load.aircraftId)
        // A finished fueling entry from an earlier cycle does not clear a newly logged fueling status.
        const finished = !!fueling?.readyAt && (readiness?.status !== 'fueling' || fueling.readyAt >= readiness.statusAt)
        const fuelCurrent = !finished && fueling?.readyAt ? null : fueling
        const blockers = readinessBlockers({
          aircraft: { id: load.aircraftId, status: readiness?.status ?? 'pending',
            manualAt: readiness?.estimatedAt ?? null, startedAt: startMilestone?.at ?? null,
            startLabel: 'no aircraft landing recorded', durations: history('aircraft', load.aircraftId) },
          fueling: { finished, manualAt: fuelCurrent?.estimatedAt ?? null, startedAt: fuelCurrent?.startedAt ?? null,
            startLabel: 'fueling start not recorded', durations: history('fueling', load.aircraftId) },
          instructors: instructors.map(person => ({
            id: person.id, name: person.name, ready: person.readiness?.status === 'ready',
            manualAt: person.readiness?.estimatedAt ?? null, startedAt: person.readiness?.loadId && !db.prepare('SELECT 1 FROM loads WHERE id=? AND landed_at=?')
              .get(person.readiness.loadId, person.readiness.startedAt) ? null : person.readiness?.startedAt ?? null,
            startLabel: 'no instructor landing recorded', durations: history('instructor', person.id),
          })),
        }, minimum, now)
        return { ...load, instructors, blockers, estimate: overallReadiness(blockers) }
      })
      const upcomingInstructorIds = new Set(loads.flatMap(load => load.instructors.map(person => person.id)))
      const returningInstructors = (db.prepare(`
        SELECT DISTINCT s.id,s.name FROM readiness_entries r JOIN staff s ON s.id=r.instructor_id
        JOIN staff_roles role ON role.staff_id=s.id AND role.role='instructor'
        WHERE r.kind='instructor' ORDER BY s.name,s.id
      `).all() as unknown as { id: string; name: string }[]).flatMap(person => {
        const readiness = latest({ kind: 'instructor', id: person.id })
        return readiness?.status === 'pending' && readiness.loadId && !upcomingInstructorIds.has(person.id)
          ? [{ ...person, readiness }] : []
      })
      return { asOf: now, returningInstructors, nextLoadId: loads[0]?.id ?? null, aircraft: aircraftList, loads }
    },
  }
}
