import { plural } from '../../../shared/src/plural.js'
import type { ReadinessBlocker, ReadinessEstimate, ReadinessKind, ReadinessStatus } from '../../../shared/src/readiness.js'

interface Schedule { id: string; sequence: number; state: string }
interface Step {
  manualAt: string | null
  startedAt: string | null
  startLabel: string
  durations: number[]
}
export interface Sample { startedAt: string | null; readyAt: string | null }

export function upcomingLoads<T extends Schedule>(loads: readonly T[]) {
  return loads.filter(load => ['created', 'delayed', 'boarding'].includes(load.state))
    .sort((a, b) => a.sequence - b.sequence || a.id.localeCompare(b.id))
}

export function sampleDurations(samples: readonly Sample[], dayStart: string, now: string) {
  const lower = Date.parse(dayStart)
  const upper = Date.parse(now)
  return samples.flatMap(sample => {
    if (!sample.startedAt || !sample.readyAt) return []
    const start = Date.parse(sample.startedAt)
    const end = Date.parse(sample.readyAt)
    return start >= lower && end <= upper && end >= start ? [end - start] : []
  })
}

export function estimateStep(step: Step, minimumSamples: number, now: string): ReadinessEstimate {
  const estimate = (at: string, source: 'manual' | 'average'): ReadinessEstimate => ({
    state: Date.parse(at) < Date.parse(now) ? 'overdue' : 'estimated', source, at, missing: [],
  })
  // An entered time remains the operator's estimate until the operator changes or clears it.
  if (step.manualAt) return estimate(step.manualAt, 'manual')

  const missing: string[] = []
  if (step.durations.length < minimumSamples) {
    const shortage = minimumSamples - step.durations.length
    missing.push(`needs ${shortage} more completed ${plural(shortage, 'sample')} today`)
  }
  if (!step.startedAt) missing.push(step.startLabel)
  if (missing.length) return { state: 'unknown', at: null, missing }

  const average = step.durations.reduce((sum, duration) => sum + duration, 0) / step.durations.length
  return estimate(new Date(Date.parse(step.startedAt!) + average).toISOString(), 'average')
}

export function readinessBlockers(input: {
  aircraft: { id: string; status: ReadinessStatus } & Step
  fueling: { finished: boolean } & Step
  instructors: ({ id: string; name: string; ready: boolean } & Step)[]
}, minimumSamples: number, now: string): ReadinessBlocker[] {
  const blockers: ReadinessBlocker[] = []
  const add = (kind: ReadinessKind, resourceId: string, label: string, step: Step) => {
    blockers.push({ kind, resourceId, label, estimate: estimateStep(step, minimumSamples, now) })
  }
  if (input.aircraft.status !== 'ready') add('aircraft', input.aircraft.id,
    input.aircraft.status === 'out_of_service' ? 'Aircraft out of service'
      : input.aircraft.status === 'fueling' ? 'Aircraft status: Fueling' : 'Aircraft not ready', input.aircraft)
  if (input.aircraft.status === 'fueling' && !input.fueling.finished) add('fueling', input.aircraft.id, 'Fueling unfinished', input.fueling)
  for (const instructor of input.instructors) {
    if (!instructor.ready) add('instructor', instructor.id, `${instructor.name} not ready`, instructor)
  }
  return blockers
}

export function overallReadiness(blockers: readonly ReadinessBlocker[]): ReadinessEstimate {
  if (!blockers.length) return { state: 'ready', at: null, missing: [] }
  const missing = blockers.flatMap(blocker => blocker.estimate.missing.map(input => `${blocker.label}: ${input}`))
  if (blockers.some(blocker => blocker.estimate.state === 'unknown')) return { state: 'unknown', at: null, missing }
  return blockers.map(blocker => blocker.estimate).reduce((latest, item) =>
    Date.parse(item.at!) > Date.parse(latest.at!) ? item : latest)
}
