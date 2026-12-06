import type { AssignmentFlag } from './workload.js'
import type { TrayPerson } from './customers.js'

export const loadStates = ['created', 'boarding', 'airborne', 'landed', 'completed', 'delayed', 'canceled'] as const
export type LoadState = typeof loadStates[number]
export type BlockType = TrayPerson['blockType']
export const blockTypes = ['instructor', 'tandem_passenger', 'media_flyer', 'fun_jumper', 'aff'] as const satisfies readonly BlockType[]

export const transitions: Record<LoadState, readonly LoadState[]> = {
  created: ['boarding', 'delayed', 'canceled'],
  boarding: ['airborne', 'delayed', 'canceled'],
  airborne: ['landed'],
  landed: ['completed'],
  completed: [],
  delayed: ['created', 'boarding', 'canceled'],
  canceled: [],
}

export const stateLabels: Record<LoadState, string> = {
  created: 'Created', boarding: 'Boarding', airborne: 'Airborne', landed: 'Landed',
  completed: 'Completed', delayed: 'Delayed', canceled: 'Canceled',
}

export function editableLoad(state: LoadState) {
  return state === 'created' || state === 'delayed' || state === 'boarding'
}

export interface ManifestAssignment extends Omit<TrayPerson, 'id'> {
  id: string
  personId: string
  parentId: string | null
  state: 'active' | 'completed' | 'canceled'
  version: number
  missingPrerequisites: string[]
}

export interface ManifestLoad {
  id: string
  aircraftId: string
  sequence: number
  plannedAt: string | null
  state: LoadState
  delayReason: string | null
  version: number
  capacity: number
  assignments: ManifestAssignment[]
}

export interface ManifestView {
  aircraft: { id: string; name: string }[]
  loads: ManifestLoad[]
  flags: AssignmentFlag[]
  duration: { minutes: number; version: number } | null
}

export const durationBounds = { min: 1, max: 180 } as const
