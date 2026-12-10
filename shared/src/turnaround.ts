export const turnaroundStates = ['unchecked', 'checked', 'not_needed'] as const
export type TurnaroundState = typeof turnaroundStates[number]

export interface TurnaroundItem {
  id: string
  label: string
  position: number
  enabled: boolean
  state: TurnaroundState
  version: number
}
export interface TurnaroundView {
  version: number
  resetAt: string | null
  resetLoadId: string | null
  items: TurnaroundItem[]
}
