import type { AppearanceSettings } from './theme-palette.js'

export const roles = ['dzm', 'front_desk', 'instructor', 'pilot'] as const
export type Role = typeof roles[number]

export const hubTimeZone = 'America/Denver'

export type ChangeTopic =
  | 'staff' | 'restrictions' | 'customers' | 'packages' | 'aircraft' | 'loads'
  | 'turnaround' | 'assignments' | 'flags' | 'readiness' | 'weather' | 'settings' | 'completions'

export interface HubStatus {
  asOf: string
  appearance: AppearanceSettings
  weatherHold: {
    version: number
    active: boolean
    reason: string | null
    setBy: string | null
    setAt: string | null
  }
}
