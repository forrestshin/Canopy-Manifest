import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'
import { denverLocal, fromDenverLocal } from '../../../shared/src/denver-time.js'
import { blockTypes, durationBounds, editableLoad, loadStates, stateLabels, transitions } from '../../../shared/src/manifest.js'
import type { BlockType, LoadState } from '../../../shared/src/manifest.js'
import type { createChangeWriter } from '../db/changes.js'
import { requireVersion } from '../db/changes.js'
import { manifestStore } from '../db/manifest.js'
import type { AssignmentInput } from '../db/manifest.js'
import { ManifestError, overlaps } from '../domain/manifest.js'
import type { TransitionGuard } from '../domain/manifest.js'

const id = { type: 'string', minLength: 1, maxLength: 100 }
const version = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
const local = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$' }
const parent = { ...id, type: ['string', 'null'] }
const blockType = { enum: blockTypes }
const object = (properties: object, required = Object.keys(properties)) => ({
  type: 'object', properties, required, additionalProperties: false,
})
const params = object({ id })

type Params = { id: string }
type Person = { personId: string; blockType: BlockType; parentId: string | null }
type Load = NonNullable<ReturnType<ReturnType<typeof manifestStore>['load']>>
type Assignment = NonNullable<ReturnType<ReturnType<typeof manifestStore>['assignment']>>

export function registerManifest(
  app: FastifyInstance, db: DatabaseSync, commit: ReturnType<typeof createChangeWriter>, guards: readonly TransitionGuard[] = [],
) {
  const store = manifestStore(db)

  function findLoad(loadId: string) {
    const load = store.load(loadId)
    if (!load) throw new ManifestError(404, 'LOAD_NOT_FOUND', 'This load could not be found.')
    return load
  }
  function requireEditable(load: Load, expected?: number) {
    if (expected !== undefined) requireVersion(load, expected)
    if (!editableLoad(load.state)) throw new ManifestError(409, 'LOAD_LOCKED', `Load ${load.sequence} is ${stateLabels[load.state].toLowerCase()} and its assignments are locked.`)
  }
  function planned(value: string, current?: string | null) {
    if (current && denverLocal(current) === value) return current
    const instant = fromDenverLocal(value)
    if (!instant) throw new ManifestError(400, 'INVALID_SCHEDULE', 'Choose a valid Denver date and planned time.')
    return instant
  }
  function duration() {
    return store.duration()?.minutes ?? 30
  }
  function checkOverlap(personId: string, target: Load, minutes: number, movingFrom: string | null = null) {
    if (!target.plannedAt) throw new ManifestError(409, 'PLANNED_TIME_REQUIRED', 'Set the planned time before assigning an instructor.')
    const instant = target.plannedAt
    const conflict = store.instructorSchedules(personId, target.id, movingFrom).find(other =>
      other.plannedAt && overlaps(instant, other.plannedAt, minutes),
    )
    if (conflict) throw new ManifestError(409, 'INSTRUCTOR_OVERLAP', `This instructor overlaps Load ${conflict.sequence} within the ${minutes}-minute window.`)
  }
  function checkPlan(load: Load, minutes: number) {
    for (const block of store.assignments(load.id)) {
      if (block.state === 'active' && block.blockType === 'instructor') checkOverlap(block.personId, load, minutes)
    }
  }
  function checkPerson(person: Person) {
    if (person.blockType === 'instructor' || person.blockType === 'media_flyer') {
      const staff = store.staff(person.personId)
      const qualified = person.blockType === 'instructor' ? staff?.instructor : staff?.media
      if (!qualified) throw new ManifestError(409, 'WRONG_BLOCK_TYPE', 'This staff member is not qualified for this slot.')
      if (staff?.availability !== 'available') throw new ManifestError(409, 'STAFF_UNAVAILABLE', 'This staff member is no longer available.')
      return { staffId: person.personId, customerId: null }
    }
    const customer = store.customers.get(person.personId)
    const expectedType = person.blockType === 'tandem_passenger' ? 'tandem' : person.blockType
    if (!customer || customer.jumpType !== expectedType) {
      throw new ManifestError(409, 'WRONG_BLOCK_TYPE', 'The customer’s jump type does not match this slot.')
    }
    if (!customer.eligible) {
      throw new ManifestError(409, 'CUSTOMER_NOT_READY', `Customer is not ready. Missing: ${customer.missingPrerequisites.join(', ')}.`)
    }
    return { staffId: null, customerId: customer.id }
  }
  function checkParent(person: Person, target: Load, movingId?: string) {
    if (person.blockType !== 'tandem_passenger') {
      if (person.parentId) throw new ManifestError(409, 'INVALID_NESTING', 'Only tandem passengers can go inside an instructor block.')
      return
    }
    const instructor = person.parentId && store.assignment(person.parentId)
    if (!instructor || instructor.loadId !== target.id || instructor.blockType !== 'instructor' || instructor.state !== 'active') {
      throw new ManifestError(409, 'INVALID_NESTING', 'Choose an active instructor on this load for the tandem passenger.')
    }
    if (store.assignments(target.id).some(block => block.parentId === instructor.id && block.id !== movingId)) {
      throw new ManifestError(409, 'TANDEM_SLOT_TAKEN', 'This instructor already has a tandem passenger.')
    }
  }
  function checkCapacity(load: Load, seats: number) {
    if (store.assignments(load.id).length + seats > load.capacity) {
      throw new ManifestError(409, 'LOAD_FULL', `Load ${load.sequence} exceeds its ${load.capacity}-seat scheduling capacity.`)
    }
  }
  function checkOccupants(load: Load, except: string[] = []) {
    const minutes = duration()
    for (const member of store.assignments(load.id)) {
      if (member.state !== 'active' || except.includes(member.id)) continue
      checkPerson(member)
      checkParent(member, load, member.id)
      if (member.blockType === 'instructor') checkOverlap(member.personId, load, minutes)
    }
  }
  function auditAssignment(action: string, id: string, from: string | null, to: string | null, replacement?: string) {
    return {
      topic: 'assignments' as const, entityId: id, action,
      before: from ? { loadId: from } : null,
      after: { loadId: to, assignmentId: replacement ?? id },
    }
  }
  function auditLoad(action: string, before: Load | null, after: Load) {
    const summary = (load: Load) => ({
      state: load.state, sequence: load.sequence, plannedAt: load.plannedAt, hasDelayReason: Boolean(load.delayReason),
    })
    return { topic: 'loads' as const, entityId: after.id, action, before: before && summary(before), after: summary(after) }
  }
  function group(assignment: Assignment) {
    return [assignment, ...store.assignments(assignment.loadId).filter(block => block.parentId === assignment.id)]
  }
  function currentAssignment(id: string, expected: number) {
    const assignment = store.assignment(id)
    if (!assignment) throw new ManifestError(404, 'ASSIGNMENT_NOT_FOUND', 'This assignment could not be found.')
    requireVersion(assignment, expected)
    if (assignment.state !== 'active') throw new ManifestError(409, 'ASSIGNMENT_CLOSED', 'This block has already moved or been removed.')
    return assignment
  }

  app.get('/api/manifest', () => ({ loads: store.view(), aircraft: store.aircraft(), duration: store.duration() ?? null }))

  app.post<{ Body: { aircraftId: string; plannedLocal: string } }>('/api/manifest/loads', {
    schema: { body: object({ aircraftId: id, plannedLocal: local }) },
  }, (request, reply) => {
    const load = commit(request.session!.staffId, now => {
      if (!store.aircraft().some(aircraft => aircraft.id === request.body.aircraftId)) {
        throw new ManifestError(400, 'UNKNOWN_AIRCRAFT', 'Choose an aircraft from the hub.')
      }
      const result = store.create(request.body.aircraftId, planned(request.body.plannedLocal), now)
      return { ...auditLoad('load_created', null, result), result }
    })
    return reply.code(201).send(load)
  })

  app.patch<{ Params: Params; Body: { plannedLocal: string; version: number } }>('/api/manifest/loads/:id/plan', {
    schema: { params, body: object({ plannedLocal: local, version }) },
  }, request => commit(request.session!.staffId, now => {
    const before = findLoad(request.params.id)
    requireEditable(before, request.body.version)
    const plannedAt = planned(request.body.plannedLocal, before.plannedAt)
    checkPlan({ ...before, plannedAt }, duration())
    store.plan(before.id, plannedAt, now)
    const result = findLoad(before.id)
    return { ...auditLoad('load_rescheduled', before, result), result }
  }))

  app.post<{ Params: Params; Body: { version: number; otherId: string; otherVersion: number } }>('/api/manifest/loads/:id/reorder', {
    schema: { params, body: object({ version, otherId: id, otherVersion: version }) },
  }, request => commit(request.session!.staffId, now => {
    const before = findLoad(request.params.id)
    const other = findLoad(request.body.otherId)
    requireEditable(before, request.body.version)
    requireEditable(other, request.body.otherVersion)
    if (before.id === other.id || before.aircraftId !== other.aircraftId) {
      throw new ManifestError(400, 'INVALID_ORDER', 'Choose two different loads on the same aircraft.')
    }
    store.sequence(before.id, other.sequence, now)
    store.sequence(other.id, before.sequence, now)
    const result = findLoad(before.id)
    return { ...auditLoad('load_reordered', before, result), related: [auditLoad('load_reordered', other, findLoad(other.id))], result }
  }))

  app.patch<{ Body: { minutes: number; version: number } }>('/api/manifest/duration', {
    schema: { body: object({ version, minutes: { type: 'integer', minimum: durationBounds.min, maximum: durationBounds.max } }) },
  }, request => commit(request.session!.staffId, now => {
    const before = store.duration()
    if (!before) throw new ManifestError(409, 'MISSING_SETTINGS', 'Seed the hub settings before changing the load window.')
    requireVersion(before, request.body.version)
    for (const load of store.view()) checkPlan(load, request.body.minutes)
    store.setDuration(request.body.minutes, now)
    const result = store.duration()!
    return { topic: 'settings', entityId: 'default', action: 'load_duration_changed',
      before: { minutes: before.minutes }, after: { minutes: result.minutes }, result }
  }))

  app.post<{ Params: Params; Body: { version: number; state: LoadState; reason?: string } }>('/api/manifest/loads/:id/transition', {
    schema: { params, body: object({ version, state: { enum: loadStates }, reason: { type: 'string', maxLength: 250 } }, ['version', 'state']) },
  }, request => {
    const { state, version, reason } = request.body
    // A retry after a successful completion returns the existing result without another audit event.
    const existing = findLoad(request.params.id)
    if (existing.state === 'completed' && state === 'completed' && version === existing.version - 1) return existing
    return commit(request.session!.staffId, now => {
      const before = findLoad(request.params.id)
      requireVersion(before, version)
      if (!transitions[before.state].includes(state)) {
        throw new ManifestError(409, 'INVALID_TRANSITION', `Load ${before.sequence} cannot move from ${stateLabels[before.state]} to ${stateLabels[state]}.`)
      }
      const delayReason = state === 'delayed' ? reason?.trim() || null : null
      if (state === 'delayed' && !delayReason) throw new ManifestError(400, 'DELAY_REASON_REQUIRED', 'Enter a reason for the delay.')
      for (const guard of guards) guard(before, state)
      const related = []
      if (state === 'completed') {
        for (const block of store.complete(before.id, now)) related.push(auditAssignment('assignment_completed', block.id, before.id, before.id))
      } else if (state === 'canceled') {
        for (const block of store.assignments(before.id)) {
          store.closeAssignment(block.id, 'canceled', now)
          related.push(auditAssignment('assignment_removed', block.id, before.id, null))
        }
      }
      store.transition(before.id, state, delayReason, now)
      const result = findLoad(before.id)
      return { ...auditLoad('load_transitioned', before, result), related, result }
    })
  })

  app.get<{ Params: Params; Querystring: { blockType: BlockType; parentId?: string } }>('/api/manifest/loads/:id/candidates', {
    schema: { params, querystring: object({ blockType, parentId: id }, ['blockType']) },
  }, request => {
    const load = findLoad(request.params.id)
    requireEditable(load)
    const type = request.query.blockType
    checkParent({ personId: '', blockType: type, parentId: request.query.parentId ?? null }, load)
    if (store.assignments(load.id).length >= load.capacity) return { people: [] }
    const minutes = duration()
    return { people: store.candidates(type).filter(person => {
      if (type !== 'instructor') return true
      try {
        checkOverlap(person.id, load, minutes)
        return true
      } catch (error) {
        if (error instanceof ManifestError) return false
        throw error
      }
    }).sort((a, b) => a.name.localeCompare(b.name, 'en-US')) }
  })

  app.post<{ Params: Params; Body: Person & { version: number } }>('/api/manifest/loads/:id/assignments', {
    schema: { params, body: object({ version, personId: id, blockType, parentId: parent }) },
  }, (request, reply) => {
    const result = commit(request.session!.staffId, now => {
      const target = findLoad(request.params.id)
      requireEditable(target, request.body.version)
      const person = request.body
      if (store.activeFor(person.personId)) throw new ManifestError(409, 'PERSON_ALREADY_ASSIGNED', 'This person already has an active assignment.')
      const references = checkPerson(person)
      checkParent(person, target)
      if (person.blockType === 'instructor') checkOverlap(person.personId, target, duration())
      checkCapacity(target, 1)
      checkOccupants(target)
      const assignmentId = store.add(target.id, { ...references, blockType: person.blockType, parentId: person.parentId }, now)
      store.versionLoad(target.id, now)
      return { ...auditAssignment('assignment_added', assignmentId, null, target.id), result: { id: assignmentId } }
    })
    return reply.code(201).send(result)
  })

  app.post<{ Params: Params; Body: {
    assignmentVersion: number; fromVersion: number; targetVersion: number; targetId: string; parentId: string | null; targetType?: BlockType
  } }>('/api/manifest/assignments/:id/move', {
    schema: { params, body: object({ assignmentVersion: version, fromVersion: version, targetVersion: version, targetId: id, parentId: parent, targetType: blockType }, ['assignmentVersion', 'fromVersion', 'targetVersion', 'targetId', 'parentId']) },
  }, request => commit(request.session!.staffId, now => {
    const { assignmentVersion, fromVersion, targetVersion, targetId, parentId } = request.body
    const assignment = currentAssignment(request.params.id, assignmentVersion)
    const source = findLoad(assignment.loadId)
    const target = findLoad(targetId)
    if (request.body.targetType && assignment.blockType !== request.body.targetType) {
      throw new ManifestError(409, 'WRONG_BLOCK_TYPE', 'This assignment does not match the destination slot.')
    }
    requireEditable(source, fromVersion)
    requireEditable(target, targetVersion)
    if (target.id === source.id && assignment.parentId === parentId) {
      throw new ManifestError(409, 'ALREADY_IN_SLOT', 'This block is already in that slot.')
    }
    const members = group(assignment)
    const validated = members.map(member => ({ ...checkPerson(member), blockType: member.blockType }))
    checkParent({ ...assignment, parentId }, target, assignment.id)
    if (assignment.blockType === 'instructor') {
      // The source active assignment is removed by this same transaction.
      checkOverlap(assignment.personId, target, duration(), source.id)
    }
    checkCapacity(target, source.id === target.id ? 0 : members.length)
    checkOccupants(target, members.map(member => member.id))
    for (const member of members) store.closeAssignment(member.id, 'canceled', now)
    const rootId = store.add(target.id, { ...validated[0], parentId }, now)
    const related = members.slice(1).map((child, index) => {
      const replacement = store.add(target.id, { ...validated[index + 1], parentId: rootId } satisfies AssignmentInput, now)
      return auditAssignment('assignment_moved', child.id, source.id, target.id, replacement)
    })
    store.versionLoad(source.id, now)
    if (source.id !== target.id) store.versionLoad(target.id, now)
    return { ...auditAssignment('assignment_moved', assignment.id, source.id, target.id, rootId), related, result: { id: rootId } }
  }))

  app.post<{ Params: Params; Body: { assignmentVersion: number; loadVersion: number } }>('/api/manifest/assignments/:id/remove', {
    schema: { params, body: object({ assignmentVersion: version, loadVersion: version }) },
  }, request => commit(request.session!.staffId, now => {
    const assignment = currentAssignment(request.params.id, request.body.assignmentVersion)
    const load = findLoad(assignment.loadId)
    requireEditable(load, request.body.loadVersion)
    const entries = group(assignment).map(member => {
      store.closeAssignment(member.id, 'canceled', now)
      return auditAssignment('assignment_removed', member.id, load.id, null)
    })
    store.versionLoad(load.id, now)
    return { ...entries[0], related: entries.slice(1), result: { id: assignment.id } }
  }))
}
