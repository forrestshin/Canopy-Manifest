import { denverDay, fromDenverLocal } from '../../../shared/src/denver-time.js'
import type { RosterMember, Restriction, Workload } from '../../../shared/src/workload.js'

export interface Completion {
  instructorId: string
  blockType: string
  weightLb: number
  completedAt: string
}

export interface Commitment {
  instructorId: string
  weightLb: number
}

function startOn(day: string, time: string) {
  const local = `${day}T${time}`
  const direct = fromDenverLocal(local)
  if (direct) return direct
  // On spring-forward day, pick the first real minute after a skipped wall time.
  const start = Date.parse(`${local}Z`)
  for (let offset = 1; offset <= 120; offset++) {
    const later = new Date(start + offset * 60000).toISOString().slice(0, 16)
    const converted = fromDenverLocal(later)
    if (converted) return converted
  }
  throw new Error('Could not resolve operating day start')
}

export function operatingDay(now: string, time: string) {
  const today = denverDay(now)
  const start = startOn(today, time)
  if (now >= start) return { day: today, start }
  const yesterday = new Date(Date.parse(`${today}T00:00Z`) - 86400000).toISOString().slice(0, 10)
  return { day: yesterday, start: startOn(yesterday, time) }
}

export function calculateWorkloads(input: {
  roster: RosterMember[]; completions: Completion[]; committed: Commitment[]
  restrictions: Restriction[]; assigned: ReadonlySet<string>; now: string; operatingDayStart: string
}): Workload[] {
  const { roster, completions, committed, restrictions, assigned, now, operatingDayStart } = input
  const { start } = operatingDay(now, operatingDayStart)
  return roster.filter(person => person.instructor).map(person => {
    const recorded = completions.filter(event => event.instructorId === person.id
      && event.blockType === 'tandem_passenger' && event.completedAt <= now)
      .sort((a, b) => b.completedAt.localeCompare(a.completedAt))
    const today = recorded.filter(event => event.completedAt >= start)
    const next = committed.filter(event => event.instructorId === person.id)
    const completedLb = today.reduce((sum, event) => sum + event.weightLb, 0)
    return {
      id: person.id, name: person.name, tier: person.tier ?? 3, availability: person.availability, version: person.version,
      status: assigned.has(person.id) ? 'assigned' : person.availability,
      completedCount: today.length, completedLb, averageLb: today.length ? completedLb / today.length : 0,
      recentWeights: today.slice(0, 5).map(event => event.weightLb),
      lastCompletedAt: recorded[0]?.completedAt ?? null, waitingSince: today[0]?.completedAt ?? start,
      committedCount: next.length, committedLb: next.reduce((sum, event) => sum + event.weightLb, 0),
      restrictions: restrictions.filter(restriction => restriction.active && restriction.staffId === person.id),
    }
  })
}

export function rankInstructors(
  instructors: Workload[], includeOptIn: boolean, overlapping: ReadonlySet<string>, restricted: ReadonlySet<string>,
) {
  return instructors.filter(instructor => instructor.status === 'available'
    && (includeOptIn || instructor.tier !== 3) && !overlapping.has(instructor.id) && !restricted.has(instructor.id))
    .sort((a, b) => a.tier - b.tier
      || (a.completedLb + a.committedLb) - (b.completedLb + b.committedLb)
      || (a.completedCount + a.committedCount) - (b.completedCount + b.committedCount)
      || Date.parse(a.waitingSince) - Date.parse(b.waitingSince)
      || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}
