import type { GroupCluster, GroupMark } from './groups.js'
import type { MediaAttributes, MediaLetter } from './media.js'

export const jumpTypes = ['tandem', 'fun_jumper', 'aff'] as const
export type JumpType = typeof jumpTypes[number]
export const jumpLabels: Record<JumpType, string> = { tandem: 'Tandem', fun_jumper: 'Fun jumper', aff: 'AFF' }

export const bookingTypes = ['reservation', 'walk_in'] as const
export type BookingType = typeof bookingTypes[number]
export const paymentStatuses = ['paid', 'owes'] as const
export type PaymentStatus = typeof paymentStatuses[number]
export type ArrivalStatus = 'expected' | 'arrived' | 'canceled'

export const customerStatuses = {
  expected: 'Not arrived', arrived: 'Arrived', missing: 'Missing steps',
  ready: 'Ready for a load', assigned: 'On a load', canceled: 'Canceled',
} as const

export interface CustomerFilters {
  name?: string
  date?: string
  status?: keyof typeof customerStatuses
  jump?: JumpType
  media?: 'none' | MediaLetter
  paid?: PaymentStatus
  group?: string
}

export const weightBounds = { min: 40, max: 500 } as const
export const defaultOverweightLimit = 220

export interface BookingInput {
  name: string
  phone: string
  jumpType: JumpType
  scheduledLocal: string
  packageId: string
  paymentStatus: PaymentStatus
}

export interface CheckInInput {
  arrived: boolean
  weightLb: number | null
  waiverSigned: boolean
  paymentStatus: PaymentStatus
}

export interface ScheduleSummary {
  scheduledAt: string
  arrivalStatus: ArrivalStatus
  weightRecorded: boolean
  waiverSigned: boolean
  paymentStatus: PaymentStatus
  packageId?: string | null
}

export interface Customer {
  id: string
  name: string
  phone: string
  jumpType: JumpType
  bookingType: BookingType
  scheduledAt: string
  packageId: string | null
  packageName: string | null
  media: MediaAttributes
  priceCents: number | null
  arrivalStatus: ArrivalStatus
  weightLb: number | null
  weighedAt: string | null
  waiverSigned: boolean
  paymentStatus: PaymentStatus
  eligible: boolean
  missingPrerequisites: string[]
  overweight: boolean
  overweightLimitLb: number
  packagePolicy: { flyerAttached: boolean; hasDeparted: boolean }
  hasActiveAssignment: boolean
  groupBookingId: string | null
  preferenceGroupId: string | null
  groupMark: GroupMark | null
  isPlaceholder: boolean
  usesGroupContact: boolean
  version: number
}

export interface Package extends MediaAttributes {
  jumpType?: JumpType | null
  id: string
  name: string
  priceCents: number
}

export type PackageChangeCustomer = Pick<Customer, 'id' | 'version' | 'packageId' | 'packageName' | 'priceCents' |
  'paymentStatus' | 'packagePolicy' | 'media'>

export function mediaChangeRestriction(policy: Customer['packagePolicy'], includesFlyer: boolean) {
  if (!includesFlyer && policy.flyerAttached) return 'Remove the assigned media flyer before changing to this package.'
  if (includesFlyer && policy.hasDeparted) return 'A package with a media flyer must be selected before the load is airborne.'
}

export type CustomerAction = 'media_package_updated' | 'created' | 'booking_updated' | 'rescheduled' | 'check_in_updated' | 'canceled' | 'guest_named' | 'group_membership_updated'

export interface CustomerDetail {
  customer: Customer
  history: {
    id: string
    action: CustomerAction
    occurredAt: string
    actorName: string
    before: ScheduleSummary | null
    after: ScheduleSummary
  }[]
}

export interface TodayView {
  groups?: GroupCluster[]
  date: string
  customers: Customer[]
}

export const blockLabels = {
  instructor: 'Instructor',
  tandem_passenger: 'Tandem passenger',
  media_flyer: 'Media flyer',
  fun_jumper: 'Fun jumper',
  aff: 'AFF',
} as const

export interface TrayPerson {
  id: string
  name: string
  blockType: keyof typeof blockLabels
  source: 'customer' | 'staff'
  groupMark?: GroupMark | null
  scheduledAt?: string
  media?: MediaAttributes
  weightLb: number | null
  overweight: boolean
}
