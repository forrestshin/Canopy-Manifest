import type { ManifestLoad, LoadState } from '../../../shared/src/manifest.js'

export class ManifestError extends Error {
  constructor(readonly statusCode: 400 | 404 | 409, readonly code: string, message: string) {
    super(message)
  }
}

export type TransitionGuard = (load: Omit<ManifestLoad, 'assignments'>, next: LoadState) => void

export function overlaps(first: string, second: string, minutes: number) {
  return Math.abs(Date.parse(first) - Date.parse(second)) < minutes * 60_000
}

export function schedulingConflict(
  first: Pick<ManifestLoad, 'plannedAt' | 'state'>,
  second: Pick<ManifestLoad, 'plannedAt' | 'state'>,
  minutes: number,
) {
  if (first.plannedAt && second.plannedAt) return overlaps(first.plannedAt, second.plannedAt, minutes)
  const underway = (state: LoadState) => state === 'boarding' || state === 'airborne'
  return underway(first.state) && underway(second.state)
}
