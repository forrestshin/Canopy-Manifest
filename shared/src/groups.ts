import type { Customer, PaymentStatus } from './customers.js'

export const groupSize = { min: 2, max: 100, default: 20 } as const
export type Revision = { id: string; version: number }
export interface GroupMark {
  id: string
  name: string
  shortLabel: string
  colorKey: number
}
export interface PreferenceGroup extends GroupMark {
  bookingId: string | null
  day: string
  version: number
  members: Customer[]
}
export interface GroupBooking {
  id: string
  name: string
  callerId: string
  status: 'active' | 'canceled' | 'dissolved'
  version: number
  members: Customer[]
}
export type GroupBookingChange =
  | { action: 'add'; preference?: Revision }
  | { action: 'remove'; member: Revision }
  | { action: 'reschedule'; scheduledLocal: string; members: Revision[] }
  | { action: 'cancel' | 'dissolve'; members: Revision[] }
  | { action: 'defaults'; members: Revision[]; paymentStatus?: PaymentStatus; packageId?: string }
export type PreferenceChange =
  | { action: 'rename'; name: string }
  | { action: 'move'; member: Revision; from?: Revision }
  | { action: 'leave'; member: Revision }
  | { action: 'merge'; source: Revision; members: Revision[] }

export const groupColors = ['#090909', '#1671f3', '#3d094a', '#987109', '#7164a5',
  '#09097e', '#092309', '#0930f3', '#097e64', '#d93071'] as const

export interface GroupCluster extends GroupMark {
  earliest: string
  readyIds: string[]
  total: number
  notReady: number
  unnamed: number
  detailId: string
}

export interface PlanStaff extends Revision {
  name: string
}
export interface PlanInstructor extends PlanStaff {
  tier: 1 | 2 | 3
  completedLb: number
  committedLb: number
  completedCount: number
  committedCount: number
  waitingSince: string
  assignmentId?: string
}
export interface GroupPlanRow {
  member: Pick<Customer, 'id' | 'name' | 'version' | 'jumpType'>
  instructor: PlanInstructor | null
  flyer: PlanStaff | null
  needsFlyer: boolean
  checked: boolean
  selectable: boolean
  reason: string | null
  warnings: string[]
  instructorWarnings: Record<string, string[]>
  fit: string | null
}
export interface GroupPlan {
  group: Revision & { name: string }
  load: Revision & { sequence: number }
  seatsLeft: number
  instructors: PlanInstructor[]
  flyers: PlanStaff[]
  rows: GroupPlanRow[]
}
export interface PlacementChoice {
  member: Revision
  instructor?: Revision
  flyer?: Revision
  overrideReason?: string
}
export interface PlacementReceipt {
  undoId: string
  loadVersion: number
  count: number
}
