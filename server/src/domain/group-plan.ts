import type { Customer } from '../../../shared/src/customers.js'
import type { GroupPlan, GroupPlanRow, PlanInstructor, PlanStaff } from '../../../shared/src/groups.js'
import type { Workload } from '../../../shared/src/workload.js'
import { passengerFit } from './passenger-fit.js'
import { rankInstructors } from './workload.js'

export interface GroupPlanInput {
  group: GroupPlan['group']
  load: GroupPlan['load']
  seatsLeft: number
  members: (Customer & { waitingAt: string })[]
  workload: Workload[]
  emptyInstructorSlots: ReadonlyMap<string, string>
  overlapping: ReadonlySet<string>
  restricted: ReadonlySet<string>
  flyers: (PlanStaff & { assignmentsToday: number })[]
  includeOptIn: boolean
  warnings: (member: Customer, instructorId: string | null) => string[]
}

export function buildGroupPlan(input: GroupPlanInput): GroupPlan {
  const { group, load, emptyInstructorSlots, seatsLeft } = input
  let roster = input.workload.map(person => emptyInstructorSlots.has(person.id) && person.availability === 'available'
    ? { ...person, status: 'available' as const } : person)
  const rank = () => rankInstructors(roster, input.includeOptIn, input.overlapping, input.restricted)
  const describe = (person: Workload): PlanInstructor => ({
    id: person.id, name: person.name, version: person.version, tier: person.tier,
    completedLb: person.completedLb, committedLb: person.committedLb, completedCount: person.completedCount,
    committedCount: person.committedCount, waitingSince: person.waitingSince, assignmentId: emptyInstructorSlots.get(person.id),
  })
  const instructors = rank().map(describe)
  const flyers = [...input.flyers].sort((first, second) => first.assignmentsToday - second.assignmentsToday
    || first.name.localeCompare(second.name, 'en-US') || first.id.localeCompare(second.id))
  let availableFlyers = [...flyers]
  let remaining = seatsLeft
  const rows = new Map<string, GroupPlanRow>()
  type Member = GroupPlanInput['members'][number]

  function row(customer: Member, values: Partial<GroupPlanRow>) {
    const { id, name, version, jumpType } = customer
    rows.set(id, { member: { id, name, version, jumpType }, instructor: null, flyer: null, needsFlyer: customer.media.flyer,
      checked: false, selectable: false, reason: null, warnings: [], instructorWarnings: {}, fit: null, ...values })
  }
  const eligible = input.members.filter(customer => {
    if (customer.hasActiveAssignment || !customer.eligible) {
      row(customer, { reason: customer.hasActiveAssignment ? 'Already on a load' : customer.missingPrerequisites.join(', ') })
      return false
    }
    return true
  })
  const tandem = eligible.filter(customer => customer.jumpType === 'tandem' && customer.weightLb !== null)
    .map(customer => ({ ...customer, weightLb: customer.weightLb! }))
  const used = new Set<string>()
  const warningsFor = (member: Customer) =>
    Object.fromEntries(instructors.map(person => [person.id, input.warnings(member, person.id)]))
  while (tandem.length) {
    const instructor = rank().find(person => !used.has(person.id))
    if (!instructor) {
      for (const customer of tandem) row(customer, { reason: 'No available instructor', selectable: instructors.length > 0,
        instructorWarnings: warningsFor(customer) })
      break
    }
    const best = passengerFit(instructor, roster, tandem)[0]
    tandem.splice(tandem.findIndex(customer => customer.id === best.id), 1)
    const suggestion = describe(instructor)
    const flyer = best.media.flyer ? availableFlyers[0] ?? null : null
    const seats = (suggestion.assignmentId ? 1 : 2) + Number(Boolean(flyer))
    const checked = seats <= remaining
    if (checked) {
      remaining -= seats
      used.add(suggestion.id)
      if (flyer) availableFlyers = availableFlyers.slice(1)
      roster = roster.map(person => person.id !== instructor.id ? person : {
        ...person, committedLb: person.committedLb + best.weightLb, committedCount: person.committedCount + 1,
      })
    }
    const instructorWarnings = warningsFor(best)
    const warnings = [...(instructorWarnings[instructor.id] ?? [])]
    if (best.media.flyer && !flyer) warnings.push('Media flyer needed')
    row(best, { instructor: suggestion, flyer, checked, selectable: true, reason: checked ? null : 'No seat left',
      warnings, instructorWarnings, fit: best.reason })
  }

  for (const customer of eligible.filter(member => member.jumpType !== 'tandem')) {
    const checked = remaining > 0
    if (checked) remaining--
    row(customer, { checked, selectable: true, reason: checked ? null : 'No seat left', warnings: input.warnings(customer, null) })
  }
  return { group, load, seatsLeft, instructors, flyers, rows: input.members.map(customer => rows.get(customer.id)!) }
}
