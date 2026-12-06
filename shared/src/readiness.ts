export const aircraftStatuses = ['ready', 'fueling', 'pending', 'out_of_service'] as const
export type AircraftStatus = typeof aircraftStatuses[number]
export type ReadinessKind = 'aircraft' | 'fueling' | 'instructor'
export type ReadinessStatus = AircraftStatus | 'in_progress'
export const aircraftStatusLabels: Record<AircraftStatus, string> = {
  ready: 'Ready', fueling: 'Fueling', pending: 'Not ready', out_of_service: 'Out of service',
}

export interface ReadinessEntry {
  id: string
  version: number
  status: ReadinessStatus
  estimatedAt: string | null
  startedAt: string | null
  readyAt: string | null
  updatedAt: string
  statusAt: string
  actorName: string | null
}

export interface ReadinessEstimate {
  state: 'ready' | 'estimated' | 'overdue' | 'unknown'
  at: string | null
  missing: string[]
  source?: 'manual' | 'average'
}

export interface ReadinessBlocker {
  kind: ReadinessKind
  resourceId: string
  label: string
  estimate: ReadinessEstimate
}

export interface ReadinessView {
  asOf: string
  nextLoadId: string | null
  returningInstructors: { id: string; name: string; readiness: ReadinessEntry }[]
  loads: {
    id: string
    sequence: number
    aircraftId: string
    plannedAt: string | null
    blockers: ReadinessBlocker[]
    estimate: ReadinessEstimate
    instructors: { id: string; name: string; readiness: ReadinessEntry | null }[]
  }[]
  aircraft: { id: string; name: string; readiness: ReadinessEntry | null; fueling: ReadinessEntry | null }[]
}
