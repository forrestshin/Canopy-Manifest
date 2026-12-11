import type { ArrivalStatus, PaymentStatus } from '../../../shared/src/customers.js'

interface Checklist {
  isPlaceholder?: boolean
  arrivalStatus: ArrivalStatus
  weightLb: number | null
  weighedAt: string | null
  waiverSigned: boolean
  paymentStatus: PaymentStatus
}

export function assessCheckIn(checklist: Checklist, overweightLimitLb: number) {
  const missingPrerequisites: string[] = []
  if (checklist.isPlaceholder) missingPrerequisites.push('Guest name')
  if (checklist.arrivalStatus !== 'arrived') missingPrerequisites.push('Arrival')
  if (checklist.weightLb === null || checklist.weighedAt === null) missingPrerequisites.push('Measured weight')
  if (!checklist.waiverSigned) missingPrerequisites.push('Signed waiver')
  if (checklist.paymentStatus !== 'paid') missingPrerequisites.push('Paid status')
  return {
    missingPrerequisites,
    eligible: missingPrerequisites.length === 0,
    overweight: checklist.weightLb !== null && checklist.weightLb > overweightLimitLb,
  }
}
