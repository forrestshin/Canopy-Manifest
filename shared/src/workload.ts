import type { Package } from './customers.js'

export const availabilityValues = ['available', 'on_break', 'unavailable'] as const
export type Availability = typeof availabilityValues[number]
export const restrictionKinds = ['max_passenger_weight', 'no_back_to_back', 'operational_note'] as const
export type RestrictionKind = typeof restrictionKinds[number]

export interface Restriction {
  id: string
  staffId: string
  kind: RestrictionKind
  limitLb: number | null
  note: string | null
  active: boolean
  version: number
}

export interface RosterMember {
  id: string
  name: string
  instructor: boolean
  media: boolean
  tier: 1 | 2 | 3 | null
  availability: Availability
  version: number
}

export interface Workload {
  id: string
  name: string
  tier: 1 | 2 | 3
  status: Availability | 'assigned'
  availability: Availability
  version: number
  completedCount: number
  completedLb: number
  averageLb: number
  recentWeights: number[]
  lastCompletedAt: string | null
  waitingSince: string
  committedCount: number
  committedLb: number
  restrictions: Restriction[]
}

export interface RankExplanation {
  id: string
  rank: number | null
  reason: string
  warnings: string[]
}

export interface Suggestion extends Workload {
  rank: number
  reason: string
  warnings: string[]
}

export interface AssignmentFlag {
  id: string
  assignmentId: string
  reason: string
  version: number
}

export interface WorkloadView {
  asOf: string
  instructors: Workload[]
  suggestion: { loadSequence: number; instructors: { id: string; rank: number; warnings: string[] }[] } | null
  rankDetails: RankExplanation[]
  openFlags: { id: string; staffId: string; reason: string }[]
}

export type WorkloadMetric = 'jumps' | 'weight'
export type WorkloadPeriod = 'completed' | 'committed'

export function workloadSummary(instructors: readonly Workload[]) {
  const jumps = instructors.reduce((total, person) => total + person.completedCount, 0)
  const weight = instructors.reduce((total, person) => total + person.completedLb, 0)
  return {
    jumps, weight, average: jumps ? weight / jumps : 0,
    working: instructors.filter(person => person.status === 'assigned').length,
    available: instructors.filter(person => person.status === 'available').length,
  }
}

export function workloadShares(instructors: readonly Workload[], period: WorkloadPeriod, metric: WorkloadMetric) {
  const field = period === 'completed'
    ? metric === 'jumps' ? 'completedCount' : 'completedLb'
    : metric === 'jumps' ? 'committedCount' : 'committedLb'
  const total = instructors.reduce((sum, person) => sum + person[field], 0)
  return {
    total,
    rows: instructors.map(person => ({
      id: person.id, name: person.name, value: person[field], share: total ? person[field] / total : 0,
    })),
  }
}

export interface AdminSettings {
  version: number
  overweightLimitLb: number
  durationMinutes: number
  operatingDayStart: string
  minimumSamples: number
  groupSizeLimit: number
}

export interface AdminView {
  demoTools: boolean
  settings: AdminSettings
  aircraft: { id: string; name: string; capacity: number; version: number }[]
  packages: (Package & { version: number })[]
  staff: RosterMember[]
  restrictions: Restriction[]
}
