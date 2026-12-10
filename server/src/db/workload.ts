import type { DatabaseSync } from 'node:sqlite'
import type { AdminSettings, Restriction, RosterMember } from '../../../shared/src/workload.js'
import { calculateWorkloads, rankInstructors } from '../domain/workload.js'
import type { Commitment, Completion } from '../domain/workload.js'
import type { ManifestLoad } from '../../../shared/src/manifest.js'
import { schedulingConflict } from '../domain/manifest.js'

const settingsSql = `
  SELECT version, overweight_limit_lb AS overweightLimitLb, load_duration_minutes AS durationMinutes,
    operating_day_start AS operatingDayStart, turnaround_min_samples AS minimumSamples
  FROM settings WHERE id = 'default'
`
const staffSql = `
  SELECT s.id, s.name, s.availability, s.priority_tier AS tier, s.is_media_flyer AS media, s.version,
    EXISTS (SELECT 1 FROM staff_roles r WHERE r.staff_id = s.id AND r.role = 'instructor') AS instructor
  FROM staff s
`
function staffRow(row: unknown): RosterMember {
  const person = row as RosterMember
  return { ...person, instructor: Boolean(person.instructor), media: Boolean(person.media) }
}

export function workloadStore(db: DatabaseSync) {
  const settings = () => db.prepare(settingsSql).get() as unknown as AdminSettings | undefined
  const roster = () => db.prepare(`${staffSql} ORDER BY s.name COLLATE NOCASE, s.id`).all().map(staffRow)
  const restrictions = () => (db.prepare(`
      SELECT id, staff_id AS staffId, kind, weight_limit_lb AS limitLb, note, active, version
      FROM restrictions ORDER BY created_at, id
    `).all() as unknown as Restriction[]).map(row => ({ ...row, active: Boolean(row.active) }))

  function workload(now: string) {
    const completions = db.prepare(`
      SELECT instructor_id AS instructorId, block_type AS blockType, passenger_weight_lb AS weightLb, completed_at AS completedAt
      FROM jump_completions WHERE block_type = 'tandem_passenger' AND voided_at IS NULL AND completed_at <= ?
    `).all(now) as unknown as Completion[]
    const committed = db.prepare(`
      SELECT i.staff_id AS instructorId, COALESCE(c.weight_lb, 0) AS weightLb
      FROM assignments p JOIN assignments i ON i.id = p.parent_assignment_id
      JOIN loads l ON l.id = i.load_id JOIN customers c ON c.id = p.customer_id
      WHERE i.state = 'active' AND p.state = 'active' AND p.block_type = 'tandem_passenger'
        AND l.state NOT IN ('completed', 'canceled')
        AND NOT EXISTS (SELECT 1 FROM jump_completions j WHERE j.assignment_id = p.id AND j.voided_at IS NULL)
    `).all() as unknown as Commitment[]
    const assigned = new Set(db.prepare("SELECT person_id FROM assignments WHERE state = 'active'").all().map(row => String(row.person_id)))
    return calculateWorkloads({
      roster: roster(), completions, committed, restrictions: restrictions(), assigned, now,
      operatingDayStart: settings()?.operatingDayStart ?? '00:00',
    })
  }

  type Schedule = Pick<ManifestLoad, 'id' | 'plannedAt' | 'state'>
  function overlapping(load: Schedule, minutes: number) {
    const schedules = db.prepare(`
      SELECT a.staff_id AS staffId, l.planned_at AS plannedAt, l.state, l.sequence
      FROM assignments a JOIN loads l ON l.id = a.load_id
      WHERE a.block_type IN ('instructor','media_flyer') AND a.state <> 'canceled'
        AND l.state <> 'canceled' AND l.id <> ?
    `).all(load.id) as unknown as (Pick<Schedule, 'plannedAt' | 'state'> & { staffId: string; sequence: number })[]
    return schedules.filter(other => schedulingConflict(load, other, minutes))
  }

  return {
    roster, restrictions, settings, workload, overlapping,
    staff(id: string) {
      const row = db.prepare(`${staffSql} WHERE s.id = ?`).get(id)
      return row && staffRow(row)
    },
    rank(load: Schedule, now: string, includeOptIn: boolean) {
      const conflicts = overlapping(load, settings()?.durationMinutes ?? 30)
      const restricted = new Set(db.prepare(`
        SELECT a.staff_id FROM flags f JOIN assignments a ON a.id = f.assignment_id
        WHERE f.kind = 'restriction' AND f.status = 'open' AND f.retired_at IS NULL AND a.state = 'active'
      `).all().map(row => String(row.staff_id)))
      return rankInstructors(workload(now), includeOptIn, new Set(conflicts.map(other => other.staffId)), restricted)
    },
    assertDuration(minutes: number) {
      const active = db.prepare(`
        SELECT a.staff_id AS staffId, l.id, l.state, l.planned_at AS plannedAt
        FROM assignments a JOIN loads l ON l.id = a.load_id
        WHERE a.block_type IN ('instructor','media_flyer') AND a.state = 'active'
      `).all() as unknown as (Schedule & { staffId: string })[]
      for (const load of active) {
        const other = overlapping(load, minutes).find(item => item.staffId === load.staffId)
        if (other) return other.sequence
      }
      return null
    },
  }
}
