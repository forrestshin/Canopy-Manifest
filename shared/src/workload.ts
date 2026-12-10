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

export interface Suggestion extends Workload {
  rank: number
  warnings: string[]
}

export interface AssignmentFlag {
  id: string
  assignmentId: string
  reason: string
  version: number
}

export interface AdminSettings {
  version: number
  overweightLimitLb: number
  durationMinutes: number
  operatingDayStart: string
  minimumSamples: number
}

export interface AdminView {
  settings: AdminSettings
  aircraft: { id: string; name: string; capacity: number; version: number }[]
  packages: (Package & { version: number })[]
  staff: RosterMember[]
  restrictions: Restriction[]
}
