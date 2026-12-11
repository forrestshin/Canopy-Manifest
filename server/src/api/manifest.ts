import { buildGroupPlan } from '../domain/group-plan.js'
import { operatingDay } from '../domain/workload.js'
import { groupStore } from '../db/groups.js'
import type { GroupPlan, PlacementChoice, PlacementReceipt, Revision } from '../../../shared/src/groups.js'
import { passengerFit } from '../domain/passenger-fit.js'
import { turnaroundStore } from '../db/turnaround.js'
import type { WorkloadView } from '../../../shared/src/workload.js'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'
import { denverLocal, fromDenverLocal } from '../../../shared/src/denver-time.js'
import { backwardTransition, followingLoads, blockTypes, durationBounds, editableLoad, loadStates, stateLabels, transitions } from '../../../shared/src/manifest.js'
import type { BlockType, LoadOrderEntry, LoadOrderResult, LoadState } from '../../../shared/src/manifest.js'
import type { AuditEntry, createChangeWriter } from '../db/changes.js'
import { requireVersion } from '../db/changes.js'
import { manifestStore } from '../db/manifest.js'
import type { AssignmentInput } from '../db/manifest.js'
import { ManifestError, schedulingConflict } from '../domain/manifest.js'
import { readinessStore } from '../db/readiness.js'
import { flagStore } from '../db/flags.js'
import { workloadStore } from '../db/workload.js'
import { operationalText } from '../domain/operational-text.js'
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
  const flags = flagStore(db)
  const readiness = readinessStore(db)
  const turnaroundChecklist = turnaroundStore(db)
  const workload = workloadStore(db)
  const groups = groupStore(db)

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
    const conflict = store.instructorSchedules(personId, target.id, movingFrom).find(other => schedulingConflict(target, other, minutes))
    if (conflict) throw new ManifestError(409, 'INSTRUCTOR_OVERLAP', target.plannedAt && conflict.plannedAt
      ? `This staff member overlaps Load ${conflict.sequence} within the ${minutes}-minute window.`
      : `This staff member is already boarding or airborne on Load ${conflict.sequence}.`)
  }
  function checkPlan(load: Load, minutes: number) {
    for (const block of store.assignments(load.id)) {
      if (block.state === 'active' && block.staffId) checkOverlap(block.personId, load, minutes)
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
    if (person.blockType === 'media_flyer') {
      const passenger = person.parentId && store.assignment(person.parentId)
      if (!passenger || passenger.loadId !== target.id || passenger.blockType !== 'tandem_passenger'
        || passenger.state !== 'active' || !passenger.customerId) {
        throw new ManifestError(409, 'INVALID_NESTING', 'Choose a media flyer slot under a tandem passenger on this load.')
      }
      if (!store.customers.get(passenger.customerId)?.media.flyer) {
        throw new ManifestError(409, 'PACKAGE_EXCLUDES_FLYER', 'This tandem passenger’s package does not include a media flyer.')
      }
      if (store.assignments(target.id).some(block => block.parentId === passenger.id && block.id !== movingId)) {
        throw new ManifestError(409, 'MEDIA_SLOT_TAKEN', 'This tandem passenger already has a media flyer.')
      }
      return
    }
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
      if (member.staffId) checkOverlap(member.personId, load, minutes)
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
  function group(assignment: Assignment, assignments = store.assignments(assignment.loadId)) {
    const descendants = (parent: Assignment): Assignment[] =>
      [parent, ...assignments.filter(block => block.parentId === parent.id).flatMap(descendants)]
    return descendants(assignment)
  }
  function currentAssignment(id: string, expected: number) {
    const assignment = store.assignment(id)
    if (!assignment) throw new ManifestError(404, 'ASSIGNMENT_NOT_FOUND', 'This assignment could not be found.')
    requireVersion(assignment, expected)
    if (assignment.state !== 'active') throw new ManifestError(409, 'ASSIGNMENT_CLOSED', 'This block has already moved or been removed.')
    return assignment
  }

  app.get('/api/manifest', () => ({
    loads: store.view(), aircraft: store.aircraft(), duration: store.duration() ?? null,
    flags: flags.open(), packages: store.customers.packages(),
  }))
  app.get('/api/workload', (): WorkloadView => {
    const asOf = new Date().toISOString()
    const instructors = workload.workload(asOf)
    const openFlags = flags.openForInstructors()
    const next = store.nextForSuggestions()
    const { people, unranked } = workload.explain(next, asOf, false, instructors)
    const evaluate = flags.evaluator()
    const rankDetails = [...people, ...unranked].map(({ id, rank, reason }) => ({
      id, rank, reason, warnings: next ? evaluate(next, id, null).map(flag => flag.reason) : [],
    }))
    const suggestion = next ? { loadSequence: next.sequence, instructors: rankDetails.flatMap(({ id, rank, warnings }) =>
      rank === null ? [] : [{ id, rank, warnings }]) } : null
    return { asOf, instructors, suggestion, rankDetails, openFlags }
  })
  app.post<{ Params: Params; Body: { version: number } }>('/api/manifest/flags/:id/clear', {
    schema: { params, body: object({ version }) },
  }, request => commit(request.session!.staffId, now => flags.clear(request.params.id, request.body.version, request.session!.staffId, now)))

  app.post<{ Body: { aircraftId?: string; plannedLocal?: string | null } }>('/api/manifest/loads', {
    schema: { body: object({ aircraftId: id, plannedLocal: { ...local, type: ['string', 'null'] } }, []) },
  }, (request, reply) => {
    const load = commit(request.session!.staffId, now => {
      const aircraft = store.aircraft()
      const aircraftId = request.body?.aircraftId ?? aircraft[0]?.id
      if (!aircraftId || !aircraft.some(item => item.id === aircraftId)) {
        throw new ManifestError(400, 'UNKNOWN_AIRCRAFT', 'Choose an aircraft from the hub.')
      }
      const time = request.body?.plannedLocal
      const result = store.create(aircraftId, time == null ? null : planned(time), now)
      return { ...auditLoad('load_created', null, result), related: flags.reconcile(now), result }
    })
    return reply.code(201).send(load)
  })

  app.patch<{ Params: Params; Body: { plannedLocal: string | null; version: number } }>('/api/manifest/loads/:id/plan', {
    schema: { params, body: object({ plannedLocal: { ...local, type: ['string', 'null'] }, version }) },
  }, request => commit(request.session!.staffId, now => {
    const before = findLoad(request.params.id)
    requireEditable(before, request.body.version)
    const plannedAt = request.body.plannedLocal === null ? null : planned(request.body.plannedLocal, before.plannedAt)
    checkPlan({ ...before, plannedAt }, duration())
    store.plan(before.id, plannedAt, now)
    const result = findLoad(before.id)
    return { ...auditLoad('load_rescheduled', before, result), related: flags.reconcile(now), result }
  }))

  app.post<{ Params: Params; Body: { order: LoadOrderEntry[]; undoId?: string } }>('/api/manifest/aircraft/:id/load-order', {
    schema: { params, body: object({ order: { type: 'array', items: object({ id, version }) }, undoId: id }, ['order']) },
  }, request => commit<LoadOrderResult>(request.session!.staffId, (now, groupId) => {
    const aircraftId = request.params.id
    if (!store.aircraft().some(aircraft => aircraft.id === aircraftId)) {
      throw new ManifestError(404, 'UNKNOWN_AIRCRAFT', 'Choose an aircraft from the hub.')
    }
    const all = store.loadOrder(aircraftId)
    const before = all.filter(load => editableLoad(load.state))
    const requested = request.body.order
    const versions = new Map(requested.map(load => [load.id, load.version]))
    if (requested.length !== before.length || versions.size !== before.length || before.some(load => !versions.has(load.id))) {
      throw new ManifestError(409, 'LOAD_ORDER_CHANGED', 'The open loads changed. Refresh the manifest and try again.')
    }
    if (new Set(all.map(load => load.sequence)).size !== all.length) {
      throw new ManifestError(409, 'LOAD_ORDER_AMBIGUOUS', 'This aircraft has duplicate load numbers. Resolve them before reordering.')
    }
    if (before.some(load => versions.get(load.id) !== load.version)) {
      throw new ManifestError(409, 'LOAD_ORDER_CHANGED', 'A load changed while you were reordering. Review the current order and try again.')
    }
    const byId = new Map(before.map(load => [load.id, load]))
    const changes = requested.flatMap(({ id }, index) =>
      byId.get(id)!.sequence === before[index].sequence ? [] : [{ id, sequence: before[index].sequence }])
    const previous = before.map(({ id, version }) => ({ id, version }))
    const result = (newBackToBackFlags: number, undoId: string | null) => ({
      previous, newBackToBackFlags, undoId,
      order: store.loadOrder(aircraftId).filter(load => editableLoad(load.state)).map(({ id, sequence, version }) => ({ id, sequence, version })),
      nextLoadId: readiness.view(now).nextLoadId,
    })
    if (!changes.length) return { result: result(0, null) }
    let restoreCleared: string[] = []
    if (request.body.undoId) {
      const prior = db.prepare(`SELECT before_summary, after_summary FROM audit_events
        WHERE group_id = ? AND action = 'load_reordered' AND entity_id = ?`).get(request.body.undoId, aircraftId)
      const snapshot = (value: unknown): LoadOrderEntry[] => value ? JSON.parse(String(value)).order ?? [] : []
      const oldOrder = snapshot(prior?.before_summary)
      const committedOrder = snapshot(prior?.after_summary)
      if (oldOrder.length !== requested.length || committedOrder.length !== before.length ||
        oldOrder.some((entry, index) => entry.id !== requested[index].id) ||
        committedOrder.some((entry, index) => entry.id !== before[index].id || entry.version !== before[index].version)) {
        throw new ManifestError(409, 'LOAD_ORDER_CHANGED', 'The loads changed since this reorder. Undo is no longer available.')
      }
      restoreCleared = db.prepare(`SELECT entity_id FROM audit_events WHERE group_id = ? AND action = 'flag_removed'
        AND json_extract(before_summary, '$.status') = 'cleared'`).all(request.body.undoId).map(row => String(row.entity_id))
    }
    store.reorder(changes, new Set(all.map(load => load.sequence)), now)
    const related = flags.reconcile(now, restoreCleared)
    const adjacentRestrictions = new Set(workload.restrictions().filter(rule => rule.kind === 'no_back_to_back').map(rule => rule.id))
    const response = result(related.filter(event => event.action === 'flag_created'
      && adjacentRestrictions.has(String(event.after?.restrictionId))).length, groupId)
    const labels = (order: { id: string; sequence: number; version: number }[]) =>
      order.map(({ id, sequence, version }) => ({ id, label: `Load ${sequence}`, version }))
    return { action: 'load_reordered', topic: 'loads', entityId: aircraftId,
      before: { order: labels(before) }, after: { order: labels(response.order) }, related, result: response }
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

  type Correction = {
    following?: 'reset' | 'keep'
    followingVersions?: { id: string; version: number }[]
    completions?: 'void' | 'keep'
  }
  function ensureMovable(members: Assignment[]) {
    if (members.some(member => member.completionCounted)) {
      throw new ManifestError(409, 'COUNTED_ASSIGNMENT', 'Void the counted jumps in this group before moving or removing it.')
    }
  }
  function restoreCrew(load: Load, now: string) {
    const members = store.assignments(load.id).filter(member => member.state === 'completed')
    const unavailableGroups = members.filter(member => !member.parentId)
      .map(member => group(member, members))
      .filter(group => group.some(member => store.activeFor(member.personId)))
    const released = new Set(unavailableGroups.flat().map(member => member.id))
    const restorable = members.filter(member => !released.has(member.id) && (member.blockType !== 'media_flyer' || member.parentId))
    if (restorable.length > load.capacity) throw new ManifestError(409, 'LOAD_FULL', 'The existing crew exceeds this aircraft’s current seat capacity.')
    for (const member of members) {
      // Close the old assignment without moving anyone off their currently active load.
      if (!restorable.includes(member)) {
        store.closeAssignment(member.id, 'canceled', now)
        continue
      }
      checkPerson(member)
      checkParent(member, load, member.id)
      store.closeAssignment(member.id, 'active', now)
    }
    checkOccupants(load)
    return unavailableGroups
  }

  function correction(before: Load, state: LoadState, options: Correction, actor: string, now: string) {
    const subsequent = followingLoads(before, store.view())
    if (subsequent.length) {
      if (!options.following) {
        throw new ManifestError(409, 'REOPEN_DECISION_REQUIRED', 'Choose whether to reset the following loads.')
      }
      if (JSON.stringify(options.followingVersions?.map(item => [item.id, item.version])) !==
        JSON.stringify(subsequent.map(load => [load.id, load.version]))) {
        throw new ManifestError(409, 'FOLLOWING_LOADS_CHANGED', 'Following loads changed. Review the board and try again.')
      }
    }
    const group = [before, ...(options.following === 'reset' ? subsequent : [])]
    const hasCompletedJumps = group.some(load => load.state === 'completed'
      && store.assignments(load.id).some(member => Boolean(member.completionCounted)))
    if (hasCompletedJumps && !options.completions) {
      throw new ManifestError(409, 'COMPLETION_DECISION_REQUIRED', 'Choose what to do with completed jumps.')
    }
    let releasedGroups = 0
    const related = group.flatMap((load, index) => {
      const target = index === 0 ? state : 'created'
      const superseded = store.rewind(load.id, target, now)
      const result = findLoad(load.id)
      const events: AuditEntry[] = [{ ...auditLoad(index === 0 ? 'load_rewound' : 'following_load_reset', load, result),
        before: { state: load.state, ...superseded } }]
      if (editableLoad(target)) for (const member of store.assignments(load.id)) {
        if (member.state === 'active' && member.blockType === 'media_flyer' && !member.parentId) {
          store.closeAssignment(member.id, 'canceled', now)
          events.push(auditAssignment('legacy_flyer_released', member.id, load.id, null))
        }
      }
      if (load.state === 'completed') {
        if (options.completions === 'void') for (const member of store.assignments(load.id)) {
          if (store.voidCompletion(member.id, actor, 'Load reopening correction', now)) {
            events.push({ topic: 'loads', entityId: member.id, action: 'jump_voided',
              before: { state: 'counted' }, after: { ...auditLoad('jump_voided', load, result).after, state: 'voided' } })
          }
        }
        const unavailable = restoreCrew(result, now)
        releasedGroups += unavailable.length
        for (const member of unavailable.flat()) {
          events.push(auditAssignment('historical_assignment_released', member.id, load.id, null))
        }
      } else if (target === 'boarding' || target === 'airborne') {
        checkPlan(result, duration())
      }
      return [...events, ...groups.releaseCompleted(load.id, now)]
    })
    const result = findLoad(before.id)
    return { ...auditLoad('load_corrected', before, result), after: {
      ...auditLoad('load_corrected', before, result).after,
      following: options.following ?? null, completions: options.completions ?? null,
    }, related: [...related, ...flags.reconcile(now)], result: { ...result, releasedGroups } }
  }

  app.post<{ Params: Params; Body: { version: number; loadVersion: number } }>('/api/manifest/assignments/:id/void', {
    schema: { params, body: object({ version, loadVersion: version }) },
  }, request => commit(request.session!.staffId, now => {
    const member = currentAssignment(request.params.id, request.body.version)
    const load = findLoad(member.loadId)
    requireEditable(load, request.body.loadVersion)
    if (!store.voidCompletion(member.id, request.session!.staffId, 'DZM voided this jump', now)) {
      throw new ManifestError(409, 'COMPLETION_NOT_COUNTED', 'This jump has no active completion to void.')
    }
    store.versionLoad(load.id, now)
    return { topic: 'assignments', action: 'jump_voided', entityId: member.id,
      before: { counted: true }, after: { counted: false }, related: groups.releaseCompleted(load.id, now), result: { id: member.id } }
  }))

  app.post<{ Params: Params; Body: { version: number; state: LoadState; reason?: string } & Correction }>('/api/manifest/loads/:id/transition', {
    schema: { params, body: object({ version, state: { enum: loadStates }, reason: { type: 'string', maxLength: 250 },
      following: { enum: ['reset', 'keep'] }, completions: { enum: ['void', 'keep'] },
      followingVersions: { type: 'array', items: object({ id, version }) },
    }, ['version', 'state']) },
  }, request => {
    const { state, version, reason } = request.body
    // A retry after a successful completion returns the existing result without another audit event.
    const existing = findLoad(request.params.id)
    if (existing.state === 'completed' && state === 'completed' && version === existing.version - 1) return existing
    return commit(request.session!.staffId, now => {
      const before = findLoad(request.params.id)
      requireVersion(before, version)
      if (backwardTransition(before.state, state)) return correction(before, state, request.body, request.session!.staffId, now)
      if (!transitions[before.state].includes(state)) {
        throw new ManifestError(409, 'INVALID_TRANSITION', `Load ${before.sequence} cannot move from ${stateLabels[before.state]} to ${stateLabels[state]}.`)
      }
      const delayReason = state === 'delayed' ? reason?.trim() || null : null
      if (state === 'delayed' && !delayReason) throw new ManifestError(400, 'DELAY_REASON_REQUIRED', 'Enter a reason for the delay.')
      for (const guard of guards) guard(before, state)
      if (state === 'boarding' || state === 'airborne') checkPlan({ ...before, state }, duration())
      const related = []
      if (state === 'completed') {
        for (const block of store.complete(before.id, now)) related.push(auditAssignment('assignment_completed', block.id, before.id, before.id))
        related.push(...groups.releaseCompleted(before.id, now))
      } else if (state === 'canceled') {
        const members = store.assignments(before.id)
        ensureMovable(members)
        for (const block of members) {
          store.closeAssignment(block.id, 'canceled', now)
          related.push(auditAssignment('assignment_removed', block.id, before.id, null))
        }
      }
      store.transition(before.id, state, delayReason, now)
      const turnaround = state === 'landed' ? [...readiness.landed(before.id, request.session!.staffId, now), turnaroundChecklist.reset(now, before.id)] : []
      const result = findLoad(before.id)
      return { ...auditLoad('load_transitioned', before, result), related: [...related, ...turnaround, ...flags.reconcile(now)], result }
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
    if (type === 'tandem_passenger' && request.query.parentId) {
      const instructorId = store.assignment(request.query.parentId)!.personId
      const snapshot = workload.workload(new Date().toISOString())
      const instructor = snapshot.find(person => person.id === instructorId)
      if (!instructor) return { people: [] }
      const candidates = store.candidates(type).flatMap(person => person.weightLb === null ? [] :
        [{ ...person, weightLb: person.weightLb, waitingAt: store.customers.waitingAt(person.id) }])
      const evaluate = flags.evaluator()
      return { people: passengerFit(instructor, snapshot, candidates).map(({ waitingAt: _waiting, ...person }) => ({
        ...person, warnings: evaluate(load, instructorId, person).filter(flag =>
          flag.kind === 'overweight' || flag.restrictionId && instructor.restrictions.some(rule =>
            rule.id === flag.restrictionId && rule.kind === 'max_passenger_weight')).map(flag => flag.reason),
      })) }
    }
    const minutes = duration()
    return { people: store.candidates(type).filter(person => {
      if (type !== 'instructor' && type !== 'media_flyer') return true
      try {
        checkOverlap(person.id, load, minutes)
        return true
      } catch (error) {
        if (error instanceof ManifestError) return false
        throw error
      }
    }).sort((a, b) => a.name.localeCompare(b.name, 'en-US')) }
  })

  function previewPassenger(passengerId: string) {
    if (store.activeFor(passengerId)) throw new ManifestError(409, 'PERSON_ALREADY_ASSIGNED', 'This passenger already has an active assignment.')
    checkPerson({ personId: passengerId, blockType: 'tandem_passenger', parentId: null })
    return store.customers.get(passengerId)!
  }

  app.get<{ Params: Params; Querystring: { includeOptIn?: 'yes'; passengerId?: string } }>('/api/manifest/loads/:id/suggestions', {
    schema: { params, querystring: object({ includeOptIn: { enum: ['yes'] }, passengerId: id }, []) },
  }, request => {
    const load = findLoad(request.params.id)
    requireEditable(load)
    const { includeOptIn, passengerId } = request.query
    const passenger = passengerId ? previewPassenger(passengerId) : null
    const passengers = store.candidates('tandem_passenger').sort((a, b) => a.name.localeCompare(b.name, 'en-US'))
    const hasRoom = store.assignments(load.id).length + (passenger ? 2 : 1) <= load.capacity
    const { people, unranked } = workload.explain(load, new Date().toISOString(), includeOptIn === 'yes', undefined, hasRoom)
    const evaluate = flags.evaluator()
    const warnings = (person: { id: string }) => evaluate(load, person.id, passenger).map(flag => flag.reason)
    return { people: people.map(person => ({ ...person, warnings: warnings(person) })),
      unranked: unranked.map(person => ({ ...person, warnings: warnings(person) })), passengers }
  })

  const versionedId = object({ id, version })
  const includesOptIn = { type: 'boolean' }
  const placementParams = object({ id, groupId: id })
  const flyerHistory = db.prepare(`
    SELECT count(*) AS total FROM assignments a JOIN loads l ON l.id = a.load_id
    WHERE a.staff_id=? AND a.block_type='media_flyer' AND a.state<>'canceled' AND l.state<>'canceled'
      AND COALESCE(l.planned_at, a.created_at) >= ? AND COALESCE(l.planned_at, a.created_at) < ?
  `)

  function placementPlan(load: Load, preferenceId: string, now: string, includeOptIn: boolean): GroupPlan {
    requireEditable(load)
    const preference = groups.preference(preferenceId)
    const blocks = store.assignments(load.id)
    const emptyInstructorSlots = new Map(blocks.filter(block => block.blockType === 'instructor' && block.state === 'active'
      && !blocks.some(child => child.parentId === block.id)).map(block => [block.personId, block.id]))
    const constraints = workload.rankConstraints(load)
    const boundary = workload.settings()?.operatingDayStart ?? '00:00'
    const { start } = operatingDay(now, boundary)
    const nextStart = operatingDay(new Date(Date.parse(start) + 36 * 3_600_000).toISOString(), boundary).start
    const flyerCandidates = store.candidates('media_flyer').filter(person => !constraints.overlapping.has(person.id))
    const staff = new Map(workload.roster().map(person => [person.id, person]))
    const evaluate = flags.evaluator()
    return buildGroupPlan({
      group: { id: preference.id, name: preference.name, version: preference.version },
      load: { id: load.id, sequence: load.sequence, version: load.version },
      seatsLeft: Math.max(0, load.capacity - blocks.length),
      members: preference.members.map(member => ({ ...member, waitingAt: store.customers.waitingAt(member.id) })),
      workload: workload.workload(now), emptyInstructorSlots, ...constraints, includeOptIn,
      flyers: flyerCandidates.map(person => ({ id: person.id, name: person.name, version: staff.get(person.id)!.version,
        assignmentsToday: Number(flyerHistory.get(person.id, start, nextStart)!.total) })),
      warnings: (member, instructorId) => instructorId
        ? evaluate(load, instructorId, member).map(flag => flag.reason)
        : member.overweight ? [`Overweight · above ${member.overweightLimitLb} lb`] : [],
    })
  }

  app.get<{ Params: { id: string; groupId: string }; Querystring: { tier3?: string } }>(
    '/api/manifest/loads/:id/groups/:groupId/plan', {
      schema: { params: placementParams, querystring: object({ tier3: { enum: ['yes'] } }, []) },
    }, request => placementPlan(findLoad(request.params.id), request.params.groupId, new Date().toISOString(), request.query.tier3 === 'yes'))

  app.post<{ Params: { id: string; groupId: string }; Body: {
    loadVersion: number; groupVersion: number; includeOptIn?: boolean; choices: PlacementChoice[]
  } }>('/api/manifest/loads/:id/groups/:groupId/place', { schema: { params: placementParams, body: object({
    loadVersion: version, groupVersion: version, includeOptIn: includesOptIn,
    choices: { type: 'array', minItems: 1, maxItems: 100, items: object({
      member: versionedId, instructor: versionedId, flyer: versionedId, overrideReason: { type: 'string', maxLength: 140 },
    }, ['member']) },
  }, ['loadVersion', 'groupVersion', 'choices']) } }, request => commit<PlacementReceipt>(request.session!.staffId, (now, undoId) => {
    const target = findLoad(request.params.id)
    const { groupVersion, loadVersion, includeOptIn, choices } = request.body
    const nameFor = (entry: Revision) => store.customers.get(entry.id)?.name ?? 'Guest'
    const conflict = (message: string) => new ManifestError(409, 'GROUP_PLAN_CHANGED', message)
    if (new Set(choices.map(choice => choice.member.id)).size !== choices.length) {
      throw new ManifestError(400, 'DUPLICATE_GROUP_MEMBER', 'Choose each member only once.')
    }
    if (target.version !== loadVersion) {
      throw conflict(`Load ${target.sequence} changed. Review the plan again for ${choices.map(choice => nameFor(choice.member)).join(', ')}.`)
    }
    const plan = placementPlan(target, request.params.groupId, now, Boolean(includeOptIn))
    if (plan.group.version !== groupVersion) throw conflict('The preference group changed. Review the updated members.')
    checkOccupants(target)
    const inserted: { id: string; label: string; version: number }[] = []
    const related: AuditEntry[] = []
    const insert = (person: Person) => {
      if (store.activeFor(person.personId)) throw conflict('This person already has an active assignment.')
      const references = checkPerson(person)
      checkParent(person, target)
      if (references.staffId) checkOverlap(person.personId, target, duration())
      checkCapacity(target, 1)
      const id = store.add(target.id, { ...references, blockType: person.blockType, parentId: person.parentId }, now)
      inserted.push({ id, label: person.blockType, version: 1 })
      return id
    }
    for (const choice of choices) {
      const row = plan.rows.find(item => item.member.id === choice.member.id)
      const name = nameFor(choice.member)
      try {
        if (!row || !row.selectable || row.member.version !== choice.member.version) {
          throw conflict(`The booking changed or is ineligible${row?.reason ? ': ' + row.reason : ''}.`)
        }
        const instructor = choice.instructor && plan.instructors.find(person => person.id === choice.instructor!.id
          && person.version === choice.instructor!.version)
        const flyer = choice.flyer && plan.flyers.find(person => person.id === choice.flyer!.id && person.version === choice.flyer!.version)
        if (row.member.jumpType === 'tandem' ? !instructor : Boolean(choice.instructor)) {
          throw conflict('Choose an eligible, available instructor for this row.')
        }
        if (choice.flyer && (!flyer || !row.needsFlyer)) throw conflict('Choose an available media flyer for a flyer package.')
        let parentId: string | null = null
        if (instructor) parentId = instructor.assignmentId ?? insert({ personId: instructor.id, blockType: 'instructor', parentId: null })
        const blockType = row.member.jumpType === 'tandem' ? 'tandem_passenger' : row.member.jumpType
        const assignmentId = insert({ personId: row.member.id, blockType, parentId })
        if (flyer) insert({ personId: flyer.id, blockType: 'media_flyer', parentId: assignmentId })
        const overridden = instructor && instructor.id !== row.instructor?.id || (flyer?.id ?? null) !== (row.flyer?.id ?? null)
        if (overridden) {
          related.push({ topic: 'assignments', action: 'group_suggestion_overridden', entityId: assignmentId,
            before: { instructorId: row.instructor?.id ?? null, flyerId: row.flyer?.id ?? null },
            after: { instructorId: instructor?.id ?? null, flyerId: flyer?.id ?? null,
              reason: operationalText(db, choice.overrideReason, 140) } })
        }
      } catch (error) {
        if (error instanceof ManifestError) throw conflict(`${name}: ${error.message} Review the updated plan.`)
        throw error
      }
    }
    store.versionLoad(target.id, now)
    const nextVersion = findLoad(target.id).version
    return { topic: 'assignments', action: 'group_placement_applied', entityId: target.id, before: { version: target.version },
      after: { version: nextVersion, groupId: plan.group.id, assignments: inserted, count: choices.length },
      related: [...related, ...flags.reconcile(now)], result: { undoId, loadVersion: nextVersion, count: choices.length } }
  }))

  app.post<{ Params: Params; Body: { loadVersion: number; undoId: string } }>('/api/manifest/loads/:id/groups/undo', {
    schema: { params, body: object({ loadVersion: version, undoId: id }) },
  }, request => commit(request.session!.staffId, now => {
    const target = findLoad(request.params.id)
    requireEditable(target, request.body.loadVersion)
    const entry = db.prepare(`SELECT after_summary FROM audit_events WHERE group_id=? AND entity_id=? AND action='group_placement_applied'`)
      .get(request.body.undoId, target.id)
    const prior = entry && JSON.parse(String(entry.after_summary)) as { version: number; assignments: Revision[] }
    if (!prior || prior.version !== target.version) {
      throw new ManifestError(409, 'GROUP_UNDO_CHANGED', 'The load changed since placement. Review the board before removing members.')
    }
    const inserted = new Set(prior.assignments.map(item => item.id))
    const assigned = prior.assignments.map(item => currentAssignment(item.id, item.version))
    const roots = assigned.filter(item => !item.parentId || !inserted.has(item.parentId))
    for (const root of roots) {
      const members = group(root)
      ensureMovable(members)
      if (members.some(item => !inserted.has(item.id))) {
        throw new ManifestError(409, 'GROUP_UNDO_CHANGED', 'A placed assignment now has another person attached.')
      }
      for (const item of members) store.closeAssignment(item.id, 'canceled', now)
    }
    store.versionLoad(target.id, now)
    return { topic: 'assignments', action: 'group_placement_undone', entityId: target.id, before: { version: target.version },
      after: { version: findLoad(target.id).version, count: assigned.length }, related: flags.reconcile(now), result: { id: target.id } }
  }))

  app.post<{ Params: Params; Body: Person & {
    version: number; includeOptIn?: boolean; passengerId?: string; overrideReason?: string
  } }>('/api/manifest/loads/:id/assignments', {
    schema: { params, body: object({ version, personId: id, blockType, parentId: parent,
      includeOptIn: { type: 'boolean' }, passengerId: id, overrideReason: { type: 'string', maxLength: 140 },
    }, ['version', 'personId', 'blockType', 'parentId']) },
  }, (request, reply) => {
    const result = commit(request.session!.staffId, now => {
      const target = findLoad(request.params.id)
      requireEditable(target, request.body.version)
      const person = request.body
      const { includeOptIn, passengerId, overrideReason } = person
      const ranked = includeOptIn !== undefined || overrideReason !== undefined || passengerId !== undefined
      if (ranked && person.blockType !== 'instructor') throw new ManifestError(400, 'INSTRUCTOR_REQUIRED', 'Suggestion options apply only to an instructor.')
      if (store.activeFor(person.personId)) throw new ManifestError(409, 'PERSON_ALREADY_ASSIGNED', 'This person already has an active assignment.')
      const references = checkPerson(person)
      checkParent(person, target)
      if (references.staffId) checkOverlap(person.personId, target, duration())
      const passenger = passengerId ? previewPassenger(passengerId) : null
      if (passenger?.id === person.personId) throw new ManifestError(409, 'PERSON_ALREADY_ASSIGNED', 'Use different people for the instructor and passenger.')
      checkCapacity(target, passenger ? 2 : 1)
      checkOccupants(target)
      const candidates = ranked ? workload.rank(target, now, includeOptIn === true) : []
      if (ranked && !candidates.some(candidate => candidate.id === person.personId)) {
        throw new ManifestError(409, 'SUGGESTION_CHANGED', 'This instructor is no longer in the ranked list. Refresh and choose an available instructor.')
      }
      const overridden = ranked && candidates[0]?.id !== person.personId
      const reason = overridden ? operationalText(db, overrideReason, 140) : null
      const assignmentId = store.add(target.id, { ...references, blockType: person.blockType, parentId: person.parentId }, now)
      const nested = passenger ? store.add(target.id, {
        staffId: null, customerId: passenger.id, blockType: 'tandem_passenger', parentId: assignmentId,
      }, now) : null
      const related = nested ? [auditAssignment('assignment_added', nested, null, target.id)] : []
      store.versionLoad(target.id, now)
      const audit = auditAssignment('assignment_added', assignmentId, null, target.id)
      return { ...audit, after: { ...audit.after, ...(overridden ? { suggestedInstructorId: candidates[0]?.id ?? null, overrideReason: reason } : {}) },
        related: [...related, ...flags.reconcile(now)], result: { id: assignmentId } }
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
    ensureMovable(members)
    const validated = members.map(member => ({ ...checkPerson(member), blockType: member.blockType }))
    checkParent({ ...assignment, parentId }, target, assignment.id)
    for (const member of members) {
      if (member.staffId) checkOverlap(member.personId, target, duration(), source.id)
    }
    checkCapacity(target, source.id === target.id ? 0 : members.length)
    checkOccupants(target, members.map(member => member.id))
    for (const member of members) store.closeAssignment(member.id, 'canceled', now)
    const rootId = store.add(target.id, { ...validated[0], parentId }, now)
    const replacements = new Map([[assignment.id, rootId]])
    const related = members.slice(1).map((child, index) => {
      const replacement = store.add(target.id, { ...validated[index + 1], parentId: replacements.get(child.parentId!)! } satisfies AssignmentInput, now)
      replacements.set(child.id, replacement)
      return auditAssignment('assignment_moved', child.id, source.id, target.id, replacement)
    })
    store.versionLoad(source.id, now)
    if (source.id !== target.id) store.versionLoad(target.id, now)
    return { ...auditAssignment('assignment_moved', assignment.id, source.id, target.id, rootId), related: [...related, ...flags.reconcile(now)], result: { id: rootId } }
  }))

  app.post<{ Params: Params; Body: { assignmentVersion: number; loadVersion: number } }>('/api/manifest/assignments/:id/remove', {
    schema: { params, body: object({ assignmentVersion: version, loadVersion: version }) },
  }, request => commit(request.session!.staffId, now => {
    const assignment = currentAssignment(request.params.id, request.body.assignmentVersion)
    const load = findLoad(assignment.loadId)
    requireEditable(load, request.body.loadVersion)
    const members = group(assignment)
    ensureMovable(members)
    const entries = members.map(member => {
      store.closeAssignment(member.id, 'canceled', now)
      return auditAssignment('assignment_removed', member.id, load.id, null)
    })
    store.versionLoad(load.id, now)
    return { ...entries[0], related: [...entries.slice(1), ...flags.reconcile(now)], result: { id: assignment.id } }
  }))
}
