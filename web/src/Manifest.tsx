import { MediaBadge, MediaKey } from './Media.js'
import { blockIcons } from './block-design.js'
import { AnimatedNotice, AutofillList, Badge, Button, Dialog, EmptyMessage, Icon, Input, Notice, Meter, Progress, RollingValue, Select } from './ui/index.js'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent, FormEvent } from 'react'
import { blockLabels } from '../../shared/src/customers.js'
import type { TrayPerson } from '../../shared/src/customers.js'
import { denverLocal } from '../../shared/src/denver-time.js'
import { durationBounds, editableLoad, loadStates, stateLabels, transitions } from '../../shared/src/manifest.js'
import type { BlockType, LoadState, ManifestAssignment, ManifestLoad, ManifestView } from '../../shared/src/manifest.js'
import { appointmentFormat } from './customer-display.js'
import { useResource } from './data.js'
import type { LiveData } from './data.js'
import { fromLoad, fromTray } from './manifest-interaction.js'
import type { ManifestInteraction } from './manifest-interaction.js'
import { ResourceMessage } from './Operations.js'
import { leaveDropTarget, markDropTarget, motionMs, settleBlock, showResolution, stopMotion, useFeedback, useLayoutSpring, useLiveHighlights } from './motion.js'
import type { AssignmentFlag } from '../../shared/src/workload.js'
import { RankedInstructors } from './RankedInstructors.js'
import { Estimate, InstructorReadiness, ReadinessPanel, useReadiness } from './Readiness.js'
import { useOperationalMutation } from './operational-mutation.js'
import type { OperationalMutation } from './operational-mutation.js'
import type { ReadinessView } from '../../shared/src/readiness.js'
import { WorkloadPanel } from './Workload.js'

const apiRoot = '/api/manifest'
const slotTypes = ['instructor', 'fun_jumper', 'aff'] as const
const stateIcon: Record<LoadState, string> = {
  created: 'schedule', boarding: 'arrow_forward', airborne: 'arrow_upward', landed: 'arrow_downward',
  completed: 'check_circle', delayed: 'pause', canceled: 'close',
}

interface Slot {
  type: BlockType
  parentId: string | null
}

function onDrop(event: DragEvent, action: ManifestInteraction, load: ManifestLoad, slot?: Slot) {
  if (!action.dragging || !action.picked || !action.enabled) return
  event.preventDefault()
  event.stopPropagation()
  const { picked } = action
  action.place(picked, load, slot?.type ?? picked.blockType, slot?.parentId ?? null, undefined, { x: event.clientX, y: event.clientY })
}

function allowDrop(event: DragEvent<HTMLElement>, action: ManifestInteraction, load: ManifestLoad, slot?: Slot) {
  if (!action.dragging || !action.picked || !action.enabled) return
  event.stopPropagation()
  const { picked } = action
  const parent = slot?.parentId
  const reason = !editableLoad(load.state) ? 'This load is closed for assignments.'
    : slot && slot.type !== picked.blockType ? 'Jump type does not match this slot.'
    : picked.blockType === 'tandem_passenger' && !parent ? 'Choose an instructor’s passenger slot.'
    : picked.blockType === 'media_flyer' && !parent ? 'Choose an Ultimate passenger’s media flyer slot.'
    : parent && load.assignments.some(block => block.parentId === parent && block.id !== picked.id) ? 'This instructor already has a tandem passenger.'
    : load.assignments.length >= load.capacity && picked.original?.loadId !== load.id ? 'This load has no open seats.'
    : undefined
  markDropTarget(event.currentTarget, reason)
  if (!editableLoad(load.state)) return
  // Send drops on editable targets to the hub so its authoritative validation still supplies the result.
  event.preventDefault()
  event.dataTransfer.dropEffect = 'move'
}

function CandidateSearch({ load, slot, action, live, close }: {
  load: ManifestLoad; slot: Slot; action: ManifestInteraction; live: LiveData; close: () => void
}) {
  const [query, setQuery] = useState('')
  const params = new URLSearchParams({ blockType: slot.type })
  if (slot.parentId) params.set('parentId', slot.parentId)
  const { data, error, retry } = useResource<{ people: TrayPerson[] }>(`${apiRoot}/loads/${load.id}/candidates?${params}`, live)
  const people = (data?.people ?? []).filter(person => person.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  return (
    <div className="candidate-panel panel-enter" aria-label={`Choose ${blockLabels[slot.type]}`}>
      <label className="manifest-field">Find {blockLabels[slot.type].toLowerCase()}
        <Input type="search" autoFocus value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      {(error || !data) && <ResourceMessage error={error} retry={retry} connected={live.connected} />}
      {data && (people.length ? <AutofillList
        choices={people.map(person => ({ id: person.id, label: person.name + (person.weightLb !== null ? ` · ${person.weightLb} lb` : '') }))}
        disabled={!action.enabled}
        onChoose={id => {
          const person = people.find(candidate => candidate.id === id)
          if (person) void action.place(fromTray(person), load, slot.type, slot.parentId, close)
        }} />
        : <EmptyMessage>No matching candidates.</EmptyMessage>)}
      <Button className="secondary" type="button" onClick={close}>Close search</Button>
    </div>
  )
}

function AssignmentBlock({ block, load, action, live, highlights, flags }: {
  block: ManifestAssignment; load: ManifestLoad; action: ManifestInteraction; live: LiveData; highlights: ReadonlySet<string>; flags: AssignmentFlag[]
}) {
  const [showSlot, setShowSlot] = useState(false)
  const [selectedId, setSelected] = useState<string | null>(null)
  const openFlags = flags.filter(flag => flag.assignmentId === block.id)
  const selected = openFlags.find(flag => flag.id === selectedId)
  const editable = editableLoad(load.state)
  const pending = action.pending === block.id
  const child = load.assignments.find(candidate => candidate.parentId === block.id)
  const isInstructor = block.blockType === 'instructor'
  const needsMedia = block.blockType === 'tandem_passenger' && block.media?.flyer && !child
  const nestedSlot: Slot = { type: isInstructor ? 'tandem_passenger' : 'media_flyer', parentId: block.id }
  const item = fromLoad(block, load)
  const settled = action.settled?.id === block.id ? action.settled : null
  const element = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = element.current
    if (!settled || !node) return
    settleBlock(node, settled.nested, settled.point)
    node.dataset.confirmed = 'true'
    const expiry = window.setTimeout(() => delete node.dataset.confirmed, motionMs('medium4'))
    return () => {
      window.clearTimeout(expiry)
      delete node.dataset.confirmed
    }
  }, [settled])
  return (
    <div ref={element} onPointerDown={event => {
      const target = event.target as HTMLElement
      if (target.closest('[data-motion-block]') === event.currentTarget) stopMotion(event.currentTarget, 'drop')
    }} data-motion-block={block.id} data-live-highlight={highlights.has(block.id) || undefined}
      data-dragging={action.dragging && action.picked?.id === block.id}
      className={`manifest-block live-marker person-block block-${block.blockType}${block.overweight || openFlags.length ? ' block-flagged' : ''}${isInstructor ? ' instructor-container' : ' notched-block'}${pending ? ' block-pending' : ''}`}
      draggable={action.enabled && editable}
      onDragStart={event => action.start(event, item)}
      onDragEnd={action.end}>
      <div className="manifest-block-header">
        <strong className="block-title">{block.name}</strong><MediaBadge media={block.media} />
        <span className="block-type"><Icon name={blockIcons[block.blockType]} /> {blockLabels[block.blockType]} · {block.weightLb === null ? 'Weight unavailable' : `${block.weightLb} lb`}</span>
        <span className="block-state">
          {pending ? <Progress circular label="Saving assignment" />
            : <Icon name={block.overweight || block.missingPrerequisites.length ? 'warning' : 'check'} />}
          {' '}{pending ? 'Saving assignment' : block.missingPrerequisites.length
            ? `Missing: ${block.missingPrerequisites.join(', ')}`
            : block.overweight ? 'Overweight' : block.state === 'completed' ? 'Completed' : 'Assigned'}
        </span>
        {openFlags.length > 0 && <ul className="block-flags">
          {openFlags.map(flag => <li key={flag.id} data-flag-id={flag.id} className="flag-enter"><Button className="secondary" icon="warning" type="button"
            disabled={!action.enabled} onClick={() => setSelected(flag.id)}>{flag.reason}</Button></li>)}
        </ul>}
        {selected && <Dialog title="Clear flag" busy={action.pending === selected.id} onDismiss={() => setSelected(null)}>
          <p>{selected.reason}</p>
          <p>Speak with the instructor before clearing this flag.</p>
          {action.error && <Notice tone="error" icon="error" role="alert">{action.error}</Notice>}
          <div className="form-actions">
            <Button type="button" disabled={!action.enabled} onClick={() => {
              void action.write(`${apiRoot}/flags/${selected.id}/clear`, { version: selected.version },
                { block: selected.id, success: 'Flag cleared.', done: () => {
                  const flag = element.current?.querySelector<HTMLElement>(`[data-flag-id="${CSS.escape(selected.id)}"]`)
                  if (flag) showResolution(flag, 'Flag cleared')
                  setSelected(null)
                } })
            }}>Confirm clear</Button>
            <Button className="secondary" type="button" data-initial-focus onClick={() => setSelected(null)}>Keep flag</Button>
          </div>
        </Dialog>}
        {editable && <div className="block-actions">
          <Button className="secondary" type="button" disabled={!action.enabled} aria-pressed={action.picked?.id === block.id}
            aria-label={`Pick ${block.name}`} onClick={() => action.pick(item)}>Pick</Button>
          <Button className="secondary" type="button" disabled={!action.enabled} aria-label={`Remove ${block.name}`}
            onClick={() => action.remove(item)}>Remove</Button>
        </div>}
      </div>
      {needsMedia && editable && <Badge tone="warning" icon="warning">Media flyer needed</Badge>}
      {(isInstructor || child || needsMedia && editable) && <div className={isInstructor ? 'instructor-mouth' : 'media-dock'}
        onDragOver={event => allowDrop(event, action, load, nestedSlot)}
        onDragLeave={event => leaveDropTarget(event.currentTarget, event.relatedTarget)}
        onDrop={editable ? event => onDrop(event, action, load, nestedSlot) : undefined}>
        <span data-drop-aperture aria-hidden="true" />
        {child ? <AssignmentBlock block={child} load={load} action={action} live={live} highlights={highlights} flags={flags} />
          : editable ? <>
            <Button type="button" className="secondary slot-button" disabled={!action.enabled}
              onClick={() => action.picked ? action.place(action.picked, load, nestedSlot.type, block.id) : setShowSlot(!showSlot)}>
              {blockLabels[nestedSlot.type]} slot
            </Button>
            {showSlot && <CandidateSearch load={load} slot={nestedSlot}
              action={action} live={live} close={() => setShowSlot(false)} />}
          </> : <span className="sealed-slot">No tandem passenger</span>}
      </div>}
    </div>
  )
}

function LoadControls({ load, editableNeighbors, action, hasFlags, activeHold }: {
  load: ManifestLoad; editableNeighbors: ManifestLoad[]; action: ManifestInteraction; hasFlags: boolean; activeHold: boolean
}) {
  const [state, setState] = useState<LoadState | ''>('')
  const [transitionVersion, setTransitionVersion] = useState(load.version)
  const [reason, setReason] = useState('')
  const [planVersion, setPlanVersion] = useState<number | null>(null)
  const valid = transitions[load.state].filter(target =>
    (target !== 'boarding' || !hasFlags) && (!activeHold || (target !== 'boarding' && target !== 'airborne')))
  const weatherBlocked = activeHold && transitions[load.state].some(target => target === 'boarding' || target === 'airborne')
  const planning = editableLoad(load.state)
  const previous = editableNeighbors.filter(candidate => candidate.sequence < load.sequence).at(-1)
  const next = editableNeighbors.find(candidate => candidate.sequence > load.sequence)

  function reorder(other: ManifestLoad) {
    void action.write(`${apiRoot}/loads/${load.id}/reorder`, {
      version: load.version, otherId: other.id, otherVersion: other.version,
    }, { success: 'Load order updated.' })
  }
  function updateState(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!state || !valid.includes(state)) return
    void action.write(`${apiRoot}/loads/${load.id}/transition`, {
      state, version: transitionVersion, ...(state === 'delayed' ? { reason } : {}),
    }, { success: `Load ${load.sequence} updated.`, done: () => { setState(''); setReason('') } })
  }
  function plan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void action.write(`${apiRoot}/loads/${load.id}/plan`, { plannedLocal: form.get('planned') || null, version: planVersion },
      { method: 'PATCH', success: 'Planned time saved.', done: () => setPlanVersion(null) })
  }
  return (
    <div className="load-controls">
      <div className="block-actions">
        <Button type="button" className="secondary" disabled={!action.enabled || !planning}
          onClick={() => setPlanVersion(planVersion === null ? load.version : null)}>{planVersion === null ? load.plannedAt ? 'Edit time' : 'Add time' : 'Close time editor'}</Button>
        <Button type="button" className="secondary" disabled={!action.enabled || !planning || !previous}
          onClick={() => previous && reorder(previous)}>Move left</Button>
        <Button type="button" className="secondary" disabled={!action.enabled || !planning || !next}
          onClick={() => next && reorder(next)}>Move right</Button>
      </div>
      {planning && editableNeighbors.length < 2 && <p className="muted">Reordering requires another editable load on this aircraft.</p>}
      {!planning && <p className="muted">Assignments, planned time, and order are locked in {stateLabels[load.state].toLowerCase()}.</p>}
      {planning && planVersion !== null && <form onSubmit={plan} className="manifest-form">
        <fieldset disabled={!action.enabled}>
          <label className="manifest-field">Planned time (Denver)
            <Input type="datetime-local" name="planned" defaultValue={load.plannedAt ? denverLocal(load.plannedAt) : ''} />
          </label>
          <Button type="submit">Save planned time</Button>
        </fieldset>
      </form>}
      <form onSubmit={updateState} className="manifest-form">
        <fieldset disabled={!action.enabled || !valid.length}>
          <label className="manifest-field">Next state
            <Select value={state} onChange={event => {
              setState(event.target.value as LoadState)
              setTransitionVersion(load.version)
            }}>
              <option value="">Choose next state</option>
              {loadStates.map(option => <option key={option} value={option} disabled={!valid.includes(option)}
                title={weatherBlocked && (option === 'boarding' || option === 'airborne') ? 'Lift the weather hold first' : undefined}>{stateLabels[option]}</option>)}
            </Select>
          </label>
          {state === 'delayed' && <label className="manifest-field">Delay reason
            <Input required maxLength={250} value={reason} onChange={event => setReason(event.target.value)} />
          </label>}
          <Button type="submit" disabled={!state || !valid.includes(state)}>{state === 'canceled' ? 'Cancel load' : 'Apply state'}</Button>
        </fieldset>
        {weatherBlocked && <Notice icon="pause">Lift the weather hold before boarding or going airborne.</Notice>}
        {hasFlags && transitions[load.state].includes('boarding') && <Notice icon="warning">Clear all open flags on this load before boarding.</Notice>}
        <p className="muted">{valid.length ? `Allowed next: ${valid.map(option => stateLabels[option]).join(', ')}.` : weatherBlocked ? 'No state transitions are available during the hold.' : 'This load is closed.'}</p>
      </form>
    </div>
  )
}

function LoadColumn({ load, loads, aircraft, action, live, highlights, flags, now, activeHold, readiness, mutation, isNext }: {
  load: ManifestLoad; loads: ManifestLoad[]; aircraft: string; action: ManifestInteraction; live: LiveData; highlights: ReadonlySet<string>; flags: AssignmentFlag[]; now: string
  activeHold: boolean; readiness?: ReadinessView['loads'][number]; mutation: OperationalMutation; isNext: boolean
}) {
  const [slot, setSlot] = useState<BlockType | null>(null)
  const status = useFeedback<HTMLDivElement>(load.state, load.state === 'completed' ? 'success' : 'status')
  const missingMedia = load.assignments.filter(block => block.blockType === 'tandem_passenger' && block.media?.flyer &&
    !load.assignments.some(child => child.parentId === block.id && child.blockType === 'media_flyer')).length
  const assignments = useRef<HTMLDivElement>(null)
  useLayoutSpring(assignments, load.assignments, '[data-motion-block]')
  const editable = editableLoad(load.state)
  return (
    <section data-motion-column={load.id} className={`load-column hub-card${action.dragging && editable ? ' load-drop-active' : ''}`}
      aria-labelledby={`load-title-${load.id}`}
      onDragOver={event => allowDrop(event, action, load)}
      onDragLeave={event => leaveDropTarget(event.currentTarget, event.relatedTarget)}
      onDrop={editable ? event => onDrop(event, action, load) : undefined}>
      <header className="load-header live-marker" data-load-state={load.state} data-live-highlight={highlights.has(load.id) || undefined}>
        <span className="load-state-rail" key={load.state} aria-hidden="true" />
        <div className="section-heading">
          <h2 id={`load-title-${load.id}`}>Load {load.sequence}</h2>
          <div className="load-state-label" ref={status}>
            <Badge icon={stateIcon[load.state]} tone={load.state === 'delayed' ? 'warning'
              : load.state === 'created' || load.state === 'canceled' ? 'neutral' : 'good'}>{stateLabels[load.state]}</Badge>
          </div>
        </div>
        <div className="load-meta">
          <span>{aircraft}</span>
          <span>{load.plannedAt ? <time dateTime={load.plannedAt}>{appointmentFormat.format(new Date(load.plannedAt))}</time> : 'No time set'}</span>
          <strong className="seat-count"><Icon name="groups" /> <RollingValue value={load.assignments.length} /> / {load.capacity} seats{load.assignments.length >= load.capacity && <> <Icon name="warning" /> Full</>}</strong>
          <div className="seat-meter"><Meter label={`Load ${load.sequence} seats used`} value={load.assignments.length} max={load.capacity}
            critical={load.assignments.length >= load.capacity} /></div>
        </div>
        <div className="load-readiness">
          <strong>Estimated readiness</strong>
          <Estimate estimate={readiness?.estimate ?? { state: 'unknown', at: null, missing: [
            editable ? 'Readiness data has not loaded.' : 'This load is outside the readiness queue.',
          ] }} compact />
        </div>
        {load.state === 'delayed' && <Notice icon="pause"><strong>Delay reason</strong> {load.delayReason}</Notice>}
        {editable && missingMedia > 0 && <div className="load-media-note"><Badge icon="warning" tone="warning">
          {missingMedia} media {missingMedia === 1 ? 'flyer needed' : 'flyers needed'}
        </Badge></div>}
      </header>
      <div ref={assignments} className="load-assignment-list">
        {load.assignments.filter(block => !block.parentId).map(block => <AssignmentBlock key={block.id}
          block={block} load={load} action={action} live={live} highlights={highlights} flags={flags} />)}
        {editable && <div className="load-slots" aria-label="Assignment slots">
          {slotTypes.map(type => <Button className={`secondary slot-button ${action.dragging && action.picked?.blockType === type ? 'drop-highlight' : ''}`}
            key={type} type="button" disabled={!action.enabled}
            onDragOver={event => allowDrop(event, action, load, { type, parentId: null })}
            onDragLeave={event => leaveDropTarget(event.currentTarget, event.relatedTarget)}
            onDrop={event => onDrop(event, action, load, { type, parentId: null })}
            onClick={() => action.picked ? action.place(action.picked, load, type, null) : setSlot(slot === type ? null : type)}>
            {blockLabels[type]} slot
          </Button>)}
        </div>}
        {editable && slot === 'instructor' && <RankedInstructors load={load} action={action} live={live} now={now} close={() => setSlot(null)} />}
        {editable && slot && slot !== 'instructor' && <CandidateSearch key={slot} load={load} slot={{ type: slot, parentId: null }}
          action={action} live={live} close={() => setSlot(null)} />}
      </div>
      {!isNext && !!readiness?.instructors.length && <details className="load-instructor-readiness">
        <summary>Instructor readiness</summary>
        {readiness.instructors.map(person => <InstructorReadiness key={person.id} person={person} action={mutation} />)}
      </details>}
      <LoadControls key={load.state} load={load} editableNeighbors={loads.filter(candidate => candidate.aircraftId === load.aircraftId && editableLoad(candidate.state))}
        action={action} activeHold={activeHold} hasFlags={flags.some(flag => load.assignments.some(block => block.id === flag.assignmentId))} />
    </section>
  )
}

function Setup({ data, action }: { data: ManifestView; action: ManifestInteraction }) {
  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void action.write(`${apiRoot}/loads`, { aircraftId: form.get('aircraft'), plannedLocal: form.get('planned') || null },
      { success: 'Load created.' })
  }
  function changeDuration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!data.duration) return
    const form = new FormData(event.currentTarget)
    void action.write(`${apiRoot}/duration`, { minutes: Number(form.get('duration')), version: data.duration.version },
      { method: 'PATCH', success: 'Instructor overlap window saved.' })
  }
  return (
    <div className="manifest-setup">
      <form onSubmit={create} className="hub-card editor-panel manifest-form" aria-label="Create load">
        <fieldset disabled={!action.enabled || !data.aircraft.length}>
          <label className="manifest-field">Aircraft
            <Select name="aircraft" required>{data.aircraft.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select>
          </label>
          <label className="manifest-field">Planned time (Denver)
            <Input type="datetime-local" name="planned" />
          </label>
          <Button icon="add" type="submit">Create load</Button>
        </fieldset>
        {!data.aircraft.length && <p className="muted">Seed the aircraft before creating a load.</p>}
      </form>
      {data.duration && <form key={data.duration.version} onSubmit={changeDuration} className="hub-card editor-panel manifest-form"
        aria-label="Instructor overlap window">
        <fieldset disabled={!action.enabled}>
          <label className="manifest-field">Instructor overlap window (min)
            <Input type="number" name="duration" min={durationBounds.min} max={durationBounds.max}
              defaultValue={data.duration.minutes} step={1} required />
          </label>
          <Button className="secondary" type="submit">Save window</Button>
        </fieldset>
      </form>}
    </div>
  )
}

export function Manifest({ live, action, now, activeHold }: { live: LiveData; action: ManifestInteraction; now: string; activeHold: boolean }) {
  const { data, error, retry } = useResource<ManifestView>(apiRoot, live)
  const columns = useRef<HTMLDivElement>(null)
  useLayoutSpring(columns, data?.loads, '[data-motion-column]')
  const readiness = useReadiness(live, now)
  const readinessAction = useOperationalMutation(live)
  const snapshot = useMemo(() => new Map((data?.loads ?? []).flatMap(load => [
    [load.id, load.state + '|' + load.plannedAt] as const,
    ...load.assignments.map(block => [block.id, [
      block.version, block.weightLb, block.overweight, block.name,
      data?.flags.filter(flag => flag.assignmentId === block.id).map(flag => `${flag.id}:${flag.version}`).join(','),
    ].join('|')] as const),
  ])), [data])
  const { highlights, announcement } = useLiveHighlights(snapshot, action.settled?.id)
  const openAssignments = new Set(data?.flags.map(flag => flag.assignmentId))
  const flaggedStaff = new Set((data?.loads ?? []).flatMap(load => load.assignments.filter(block =>
    block.blockType === 'instructor' && (openAssignments.has(block.id) ||
      load.assignments.some(child => child.parentId === block.id && openAssignments.has(child.id)))).map(block => block.personId)))
  return <div className="manifest-layout"><div className="manifest-board">
    <div className="page-heading"><h1>Manifest</h1><MediaKey /></div>
    {(error || !data) && <ResourceMessage error={error} retry={retry} connected={live.connected} />}
    {data && <>
      <Setup data={data} action={action} />
      <ReadinessPanel {...readiness} live={live} mutation={readinessAction} />
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement.sequence > 0 && <span key={announcement.sequence}>Manifest updated.</span>}
      </div>
      <div className="manifest-messages" aria-live="polite">
        <AnimatedNotice show={Boolean(action.error)} tone="error" icon="error" role="alert">{action.error}</AnimatedNotice>
        <AnimatedNotice show={Boolean(action.pending)} tone="neutral" icon="schedule" role="status">Saving to the hub…</AnimatedNotice>
        <AnimatedNotice show={Boolean(action.message) && !action.pending} tone="success" icon="check_circle" role="status">{action.message}</AnimatedNotice>
        <AnimatedNotice show={Boolean(action.picked) && !action.dragging} tone="neutral" icon="drag_indicator">
          Picked {action.picked?.name}. Choose a slot or press Escape.
        </AnimatedNotice>
        <p className="muted">Seat counts are a scheduling aid. Drag a block or use Pick and choose a slot. Open an empty slot to search by name.</p>
      </div>
      {data.loads.length ? <div ref={columns} className="manifest-columns" id="manifest-columns" aria-label="Load columns" tabIndex={0}>
        {data.loads.map(load => <LoadColumn key={load.id} load={load} loads={data.loads}
          aircraft={data.aircraft.find(item => item.id === load.aircraftId)?.name ?? 'Aircraft'} action={action} live={live} highlights={highlights} flags={data.flags} now={now}
          activeHold={activeHold} readiness={readiness.data?.loads.find(item => item.id === load.id)}
          mutation={readinessAction} isNext={readiness.data?.nextLoadId === load.id} />)}
      </div> : <EmptyMessage>Create a load to start the manifest.</EmptyMessage>}
    </>}
  </div><WorkloadPanel live={live} action={action} now={now} flaggedStaff={flaggedStaff} /></div>
}
