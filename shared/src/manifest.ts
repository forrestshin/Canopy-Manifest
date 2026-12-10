import type { AssignmentFlag } from './workload.js'
import type { Package, PackageChangeCustomer, TrayPerson } from './customers.js'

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
  completionCounted?: boolean
  packageChange?: PackageChangeCustomer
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

export interface LoadOrderEntry { id: string; version: number }

export interface LoadOrderResult {
  previous: LoadOrderEntry[]
  order: (LoadOrderEntry & { sequence: number })[]
  newBackToBackFlags: number
  nextLoadId: string | null
  undoId: string | null
}

export interface ManifestView {
  packages: Package[]
  aircraft: { id: string; name: string }[]
  loads: ManifestLoad[]
  flags: AssignmentFlag[]
  duration: { minutes: number; version: number } | null
}

export const durationBounds = { min: 1, max: 180 } as const

const progress: readonly LoadState[] = ['created', 'boarding', 'airborne', 'landed', 'completed']
export function backwardTransition(from: LoadState, to: LoadState) {
  if (from === 'canceled' || from === 'delayed') return to === 'created'
  return progress.includes(to) && progress.indexOf(to) < progress.indexOf(from)
}

export function followingLoads<T extends Pick<ManifestLoad, 'aircraftId' | 'sequence' | 'state'>>(
  current: T, loads: readonly T[],
) {
  return loads.filter(load => load.aircraftId === current.aircraftId && load.sequence > current.sequence &&
    progress.includes(load.state) && load.state !== 'created').sort((a, b) => a.sequence - b.sequence)
}

export function transitionUnavailable(from: LoadState, to: LoadState, weather: boolean, flags: boolean) {
  if (from === to) return 'Current state.'
  if (backwardTransition(from, to)) return undefined
  if (!transitions[from].includes(to)) return 'Advance one state at a time.'
  if (weather && (to === 'boarding' || to === 'airborne')) return 'Lift the weather hold before boarding or going airborne.'
  if (flags && to === 'boarding') return 'Clear all open flags on this load before boarding.'
  return undefined
}
