import { GroupPlacement } from './GroupPlacement.js'
import type { GroupPlacementRequest, GroupUndo } from './GroupPlacement.js'
import { GroupChip } from './GroupChip.js'
import { plural } from '../../shared/src/plural.js'
import { TurnaroundChecklist } from './Turnaround.js'
import { MediaGlyph, MediaKey } from './Media.js'
import { MediaPackageMenu } from './MediaPackage.js'
import { AnchorMenu, AnchoredSurface } from './ui/Anchored.js'
import { lockReason, openLoads, plannedTimeInversions, useLoadOrder } from './load-order.js'
import type { LoadOrderInteraction } from './load-order.js'
import { blockIcons } from './block-design.js'
import { AnimatedNotice, Badge, Button, Choice, Dialog, EmptyMessage, FormField, FormRow, FormRowActions, Icon, Input, Notice, PageHeader, Meter, Progress, RollingValue, SectionCard, Select, Snackbar } from './ui/index.js'
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent, FormEvent, RefObject } from 'react'
import { blockLabels } from '../../shared/src/customers.js'
import type { Package, TrayPerson } from '../../shared/src/customers.js'
import { mediaLetter, mediaNames } from '../../shared/src/media.js'
import { denverLocal } from '../../shared/src/denver-time.js'
import { backwardTransition, durationBounds, editableLoad, followingLoads, loadStates, stateLabels, transitionUnavailable } from '../../shared/src/manifest.js'
import type { BlockType, LoadState, ManifestAssignment, ManifestLoad, ManifestView } from '../../shared/src/manifest.js'
import { appointmentFormat } from './customer-display.js'
import { useResource } from './data.js'
import type { LiveData } from './data.js'
import { fromLoad, fromTray } from './manifest-interaction.js'
import type { ManifestInteraction } from './manifest-interaction.js'
import { groupDragType, ResourceMessage } from './Operations.js'
import { leaveDropTarget, markDropTarget, motionMs, settleBlock, spring, showResolution, stopMotion, useFeedback, useLayoutSpring, useLiveHighlights } from './motion.js'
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

type Candidate = TrayPerson & { bestFit?: boolean; reason?: string; warnings?: string[] }

function useCandidates(load: ManifestLoad, slot: Slot, live: LiveData) {
  const params = new URLSearchParams({ blockType: slot.type })
  if (slot.parentId) params.set('parentId', slot.parentId)
  return useResource<{ people: Candidate[] }>(`${apiRoot}/loads/${load.id}/candidates?${params}`, live)
}

function CandidateSearch({ load, slot, action, live, close }: {
  load: ManifestLoad; slot: Slot; action: ManifestInteraction; live: LiveData; close: () => void
}) {
  const [query, setQuery] = useState('')
  const { data, error, retry } = useCandidates(load, slot, live)
  const people = (data?.people ?? []).filter(person => person.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  return (
    <div className="candidate-panel panel-enter" aria-label={`Choose ${blockLabels[slot.type]}`}>
      <FormField label={`Find ${blockLabels[slot.type].toLowerCase()}`}>
        <Input type="search" autoFocus value={query} onChange={event => setQuery(event.target.value)} />
      </FormField>
      {(error || !data) && <ResourceMessage error={error} retry={retry} connected={live.connected} />}
      {data && (people.length ? <ul className="candidate-list">
        {people.map(person => <li key={person.id}>
          <Button type="button" className="secondary" disabled={!action.enabled} onClick={() => {
            void action.place(fromTray(person), load, slot.type, slot.parentId, close)
          }}>{person.name}{person.weightLb !== null ? ` · ${person.weightLb} lb` : ''}</Button>
        </li>)}
      </ul> : <EmptyMessage>No matching candidates.</EmptyMessage>)}
      <Button className="secondary" type="button" onClick={close}>Close search</Button>
    </div>
  )
}

function TandemPicker({ load, slot, action, live, anchor, surfaceId, close, placed }: {
  load: ManifestLoad; slot: Slot; action: ManifestInteraction; live: LiveData;
  anchor: RefObject<HTMLButtonElement | null>; surfaceId: string; close: () => void; placed: () => void
}) {
  const { data, error, retry } = useCandidates(load, slot, live)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<string | null>(null)
  const listId = useId()
  const people = (data?.people ?? []).filter(person => person.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  const rowId = (id: string) => `${listId}-${id}`
  const activePerson = people.find(person => person.id === active)
  const choose = (person: Candidate) => {
    if (action.enabled) void action.place(fromTray(person), load, slot.type, slot.parentId, placed)
  }

  return <AnchoredSurface anchor={anchor} id={surfaceId} open onClose={close}
    className="tandem-picker" label="Choose tandem passenger" role="dialog" portal>
    <FormField label="Find tandem passenger" leading="search">
      <Input type="text" role="combobox" placeholder="Search by customer name" data-anchor-focus
        aria-expanded={true} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={activePerson ? rowId(activePerson.id) : undefined}
        value={query} onChange={event => { setQuery(event.target.value); setActive(null) }}
        onKeyDown={event => {
          if (event.key === 'Tab') { close(); anchor.current?.focus(); return }
          if (!people.length) return
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            const direction = event.key === 'ArrowDown' ? 1 : -1
            const index = activePerson ? people.indexOf(activePerson) : direction === 1 ? -1 : 0
            const next = people[(index + direction + people.length) % people.length]
            setActive(next.id)
            document.getElementById(rowId(next.id))?.scrollIntoView({ block: 'nearest' })
          } else if (event.key === 'Enter') {
            event.preventDefault()
            choose(activePerson ?? people[0])
          }
        }} />
    </FormField>
    {(error || !data) && <ResourceMessage error={error} retry={retry} connected={live.connected} />}
    {data && !people.length && <EmptyMessage>No matching candidates.</EmptyMessage>}
    <ul id={listId} role="listbox" aria-label="Tandem passengers" className="tandem-candidates">
      {people.map(person => {
        const letter = mediaLetter(person.media)
        return <li key={person.id} id={rowId(person.id)} role="option" aria-disabled={!action.enabled}
          aria-selected={person.id === active} className="tandem-candidate state-layer"
          onMouseDown={event => event.preventDefault()} onClick={() => choose(person)}>
          <span className="tandem-candidate-heading">
            <strong>{person.name}</strong><span>{person.weightLb} lb</span>
            <span role="img" aria-label={`Media package: ${mediaNames[letter]}`}><MediaGlyph letter={letter} /></span>
            {person.bestFit && <Badge icon="check">Best fit</Badge>}
          </span>
          {person.reason && <span>{person.reason}</span>}
          {person.warnings?.map(warning => <span className="rank-warning candidate-warning" key={warning}>
            <Icon name="warning" />{warning}
          </span>)}
        </li>
      })}
    </ul>
  </AnchoredSurface>
}

function AssignmentBlock({ block, load, action, live, highlights, flags, packages }: {
  block: ManifestAssignment; load: ManifestLoad; action: ManifestInteraction; live: LiveData; highlights: ReadonlySet<string>; flags: AssignmentFlag[]; packages: Package[]
}) {
  const [showSlot, setShowSlot] = useState(false)
  const slotButton = useRef<HTMLButtonElement>(null)
  const slotId = useId()
  const [selectedId, setSelected] = useState<string | null>(null)
  const openFlags = flags.filter(flag => flag.assignmentId === block.id)
  const selected = openFlags.find(flag => flag.id === selectedId)
  const editable = editableLoad(load.state)
  const pending = action.pending === block.id
  const child = load.assignments.find(candidate => candidate.parentId === block.id)
  const locked = load.assignments.some(member => {
    if (!member.completionCounted) return false
    for (let current: ManifestAssignment | undefined = member; current;
      current = load.assignments.find(item => item.id === current?.parentId)) {
      if (current.id === block.id) return true
    }
    return false
  })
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
    <div ref={element} tabIndex={-1} aria-label={block.name} onPointerDown={event => {
      const target = event.target as HTMLElement
      if (target.closest('[data-motion-block]') === event.currentTarget) stopMotion(event.currentTarget, 'drop')
    }} data-motion-block={block.id} data-live-highlight={highlights.has(block.id) || undefined}
      data-dragging={action.dragging && action.picked?.id === block.id}
      className={`manifest-block live-marker person-block block-${block.blockType}${block.overweight || openFlags.length ? ' block-flagged' : ''}${isInstructor ? ' instructor-container' : ' notched-block'}${pending ? ' block-pending' : ''}`}
      draggable={action.enabled && editable && !locked}
      onDragStart={event => action.start(event, item)}
      onDragEnd={action.end}>
      <div className="manifest-block-header">
        {block.groupMark && <GroupChip mark={block.groupMark} short />}
        <strong className="block-title">{block.name}</strong>{block.blockType === 'tandem_passenger' && block.packageChange &&
          <MediaPackageMenu customer={block.packageChange} packages={packages} live={live} />}
        <span className="block-type"><Icon name={blockIcons[block.blockType]} /> {blockLabels[block.blockType]}{block.weightLb !== null && ` · ${block.weightLb} lb`}</span>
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
          {block.completionCounted && <Button variant="tonal" type="button" disabled={!action.enabled}
            onClick={() => void action.write(`${apiRoot}/assignments/${block.id}/void`, { version: block.version, loadVersion: load.version },
              { block: block.id, success: 'Jump voided.' })}>Void this jump</Button>}
          {locked && <span className="muted">Void counted jumps before moving or removing this group.</span>}
          <Button className="secondary" type="button" disabled={!action.enabled || locked} aria-pressed={action.picked?.id === block.id}
            aria-label={`Pick ${block.name}`} onClick={() => action.pick(item)}>Pick</Button>
          <Button className="secondary" type="button" disabled={!action.enabled || locked} aria-label={`Remove ${block.name}`}
            onClick={() => action.remove(item)}>Remove</Button>
        </div>}
      </div>
      {needsMedia && editable && <Badge tone="warning" icon="warning">Media flyer needed</Badge>}
      {(isInstructor || child || needsMedia && editable) && <div className={isInstructor ? 'instructor-mouth' : 'media-dock'}
        onDragOver={event => allowDrop(event, action, load, nestedSlot)}
        onDragLeave={event => leaveDropTarget(event.currentTarget, event.relatedTarget)}
        onDrop={editable ? event => onDrop(event, action, load, nestedSlot) : undefined}>
        <span data-drop-aperture aria-hidden="true" />
        {child ? <AssignmentBlock block={child} load={load} action={action} live={live} highlights={highlights} flags={flags} packages={packages} />
          : editable ? <>
            <Button ref={slotButton} type="button" className="secondary slot-button" disabled={!action.enabled}
              aria-haspopup={isInstructor ? 'dialog' : undefined} aria-expanded={showSlot}
              aria-controls={showSlot && isInstructor ? slotId : undefined}
              onClick={() => action.picked ? action.place(action.picked, load, nestedSlot.type, block.id) : setShowSlot(!showSlot)}>
              {blockLabels[nestedSlot.type]} slot
            </Button>
            {showSlot && (isInstructor ? <TandemPicker load={load} slot={nestedSlot} action={action}
              live={live} anchor={slotButton} surfaceId={slotId} close={() => setShowSlot(false)}
              placed={() => { setShowSlot(false); element.current?.focus({ preventScroll: true }) }} />
              : <CandidateSearch load={load} slot={nestedSlot} action={action} live={live} close={() => setShowSlot(false)} />)}
          </> : <span className="sealed-slot">No tandem passenger</span>}
      </div>}
    </div>
  )
}

function LoadControls({ load, action, planVersion, setPlanVersion }: {
  load: ManifestLoad; action: ManifestInteraction
  planVersion: number | null; setPlanVersion: (value: number | null) => void
}) {
  const planning = editableLoad(load.state)
  function plan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void action.write(`${apiRoot}/loads/${load.id}/plan`, { plannedLocal: form.get('planned') || null, version: planVersion },
      { method: 'PATCH', success: 'Planned time saved.', done: () => setPlanVersion(null) })
  }
  return (
    <div className="load-controls">
      <div className="block-actions">
        {load.plannedAt && <Button type="button" className="secondary" disabled={!action.enabled || !planning}
          onClick={() => setPlanVersion(planVersion === null ? load.version : null)}>{planVersion === null ? 'Edit time' : 'Close time editor'}</Button>}
      </div>
      {!planning && <p className="muted">Assignments, planned time, and order are locked in {stateLabels[load.state].toLowerCase()}.</p>}
      {planning && planVersion !== null && <form onSubmit={plan} className="manifest-form">
        <fieldset disabled={!action.enabled}>
          <FormField label="Planned time (Denver)">
            <Input type="datetime-local" name="planned" defaultValue={load.plannedAt ? denverLocal(load.plannedAt) : ''} />
          </FormField>
          <Button type="submit">Save planned time</Button>
        </fieldset>
      </form>}
    </div>
  )
}

function LoadStateMenu({ load, loads, action, activeHold, hasFlags, ordering }: {
  load: ManifestLoad; loads: ManifestLoad[]; action: ManifestInteraction; activeHold: boolean; hasFlags: boolean; ordering: LoadOrderInteraction
}) {
  const [decision, setDecision] = useState<{ state: LoadState; version: number; later: ManifestLoad[] } | null>(null)
  const [following, setFollowing] = useState<'reset' | 'keep' | null>(null)
  const [completions, setCompletions] = useState<'void' | 'keep' | null>(null)
  const hasJumps = (item: ManifestLoad) => item.state === 'completed' && item.assignments.some(block => block.completionCounted)
  const completed = hasJumps(load) || following === 'reset' && decision?.later.some(hasJumps)
  const needsFollowing = Boolean(decision?.later.length)

  function update(state: LoadState, version: number, options = {}) {
    return action.write(`${apiRoot}/loads/${load.id}/transition`, { state, version, ...options },
      { success: result => result.releasedGroups
        ? `Load ${load.sequence} updated. Historical groups with an active assignment elsewhere were left off the reopened loads.`
        : `Load ${load.sequence} updated.`, done: () => setDecision(null) })
  }
  function choose(state: LoadState) {
    const correction = backwardTransition(load.state, state)
    const later = correction ? followingLoads(load, loads) : []
    if (state === 'delayed' || correction && (later.length || hasJumps(load))) {
      setFollowing(null)
      setCompletions(null)
      setDecision({ state, version: load.version, later })
    } else void update(state, load.version)
  }
  const open = openLoads(load, loads)
  const position = open.findIndex(item => item.id === load.id)
  const moves = position < 0 ? [] : [
    { id: 'earlier', label: 'Move earlier', reason: !action.enabled ? 'Connect to the hub to reorder loads.'
      : position === 0 ? 'This is the first open load.' : undefined },
    { id: 'later', label: 'Move later', reason: !action.enabled ? 'Connect to the hub to reorder loads.'
      : position === open.length - 1 ? 'This is the last open load.' : undefined },
  ]
  return <>
    <AnchorMenu label={stateLabels[load.state]} accessibleLabel="Change load state"
      description={`Current state is ${stateLabels[load.state]}.`} icon={stateIcon[load.state]}
      options={[...loadStates.map(state => ({
        id: state, label: stateLabels[state], icon: stateIcon[state],
        reason: transitionUnavailable(load.state, state, activeHold, hasFlags)
          ?? (state === 'canceled' && load.assignments.some(block => block.completionCounted) ? 'Void counted jumps before canceling.' : undefined)
          ?? (!action.enabled ? action.pending ? 'The hub is saving another change.' : 'Connect to the hub to change load state.' : undefined),
      })), ...moves]} onChoose={option => {
        if (option === 'earlier' || option === 'later') ordering.move(load, option === 'earlier' ? -1 : 1)
        else choose(option as LoadState)
      }} />
    {decision && <Dialog title={decision.state === 'delayed' ? 'Delay load' : `Correct load ${load.sequence}`}
      busy={Boolean(action.pending)} onDismiss={() => setDecision(null)}>
      <form className="load-correction" onSubmit={event => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        void update(decision.state, decision.version, decision.state === 'delayed'
          ? { reason: fields.get('reason') }
          : { ...(needsFollowing ? { following, followingVersions: decision.later.map(item => ({ id: item.id, version: item.version })) } : {}),
            ...(completed ? { completions } : {}) })
      }}>
        {decision.state === 'delayed' ? <FormField label="Delay reason">
          <Input name="reason" maxLength={250} required />
        </FormField> : <>
          <p>Move this load to {stateLabels[decision.state]}.</p>
          {needsFollowing && <fieldset><legend>Following loads</legend>
            <p>{decision.later.map(item => `Load ${item.sequence}`).join(', ')}</p>
            <Choice kind="radio" name="following" label="Reset following loads" checked={following === 'reset'} onChange={() => setFollowing('reset')} />
            <Choice kind="radio" name="following" label="Keep as they are" checked={following === 'keep'} onChange={() => setFollowing('keep')} />
          </fieldset>}
          {completed && <fieldset><legend>Completed jumps</legend>
            <Choice kind="radio" name="completions" label="Remove from workload until completed again" checked={completions === 'void'} onChange={() => setCompletions('void')} />
            <Choice kind="radio" name="completions" label="Keep counted" checked={completions === 'keep'} onChange={() => setCompletions('keep')} />
          </fieldset>}
        </>}
        {action.error && <Notice tone="error" role="alert">{action.error}</Notice>}
        <div className="form-actions">
          <Button type="submit" disabled={!action.enabled || needsFollowing && !following || Boolean(completed && !completions)}>
            {decision.state === 'delayed' ? 'Delay load' : 'Apply correction'}
          </Button>
          <Button type="button" variant="text" disabled={Boolean(action.pending)} onClick={() => setDecision(null)}>Cancel</Button>
        </div>
      </form>
    </Dialog>}
  </>
}

function LoadColumn({ load, loads, aircraft, action, live, highlights, flags, now, activeHold, readiness, mutation, isNext, packages, ordering, plannedOutOfOrder, groupTarget }: {
  load: ManifestLoad; loads: ManifestLoad[]; aircraft: string; action: ManifestInteraction; live: LiveData; highlights: ReadonlySet<string>; flags: AssignmentFlag[]; now: string
  activeHold: boolean; readiness?: ReadinessView['loads'][number]; mutation: OperationalMutation; isNext: boolean; packages: Package[]
  ordering: LoadOrderInteraction; plannedOutOfOrder: boolean; groupTarget: boolean
}) {
  const [slot, setSlot] = useState<BlockType | null>(null)
  const [planVersion, setPlanVersion] = useState<number | null>(null)
  const status = useFeedback<HTMLDivElement>(load.state, load.state === 'completed' ? 'success' : 'status')
  const missingMedia = load.assignments.filter(block => block.blockType === 'tandem_passenger' && block.media?.flyer &&
    !load.assignments.some(child => child.parentId === block.id && child.blockType === 'media_flyer')).length
  const assignments = useRef<HTMLDivElement>(null)
  useLayoutSpring(assignments, load.assignments, '[data-motion-block]')
  const editable = editableLoad(load.state)
  const hasFlags = flags.some(flag => load.assignments.some(block => block.id === flag.assignmentId))
  const pickedForOrder = ordering.preview?.load.id === load.id
  return (
    <section tabIndex={-1} data-order-ghost={pickedForOrder || undefined}
      data-order-settled={ordering.settled?.id === load.id && ordering.settled?.version === load.version || undefined}
      data-motion-column={load.id} data-group-target={groupTarget || undefined} className={`load-column hub-card${action.dragging && editable ? ' load-drop-active' : ''}`}
      aria-labelledby={`load-title-${load.id}`}
      onDragOver={event => allowDrop(event, action, load)}
      onDragLeave={event => leaveDropTarget(event.currentTarget, event.relatedTarget)}
      onDrop={editable ? event => onDrop(event, action, load) : undefined}>
      <header className="load-header live-marker" data-load-state={load.state} data-live-highlight={highlights.has(load.id) || undefined}>
        <span className="load-state-rail" key={load.state} aria-hidden="true" />
        <div className="section-heading">
          <div className="load-heading-line">
            {editable ? <Button type="button" variant="icon" icon="drag_indicator" className="load-order-handle"
              aria-label={`Reorder Load ${load.sequence}`} aria-pressed={pickedForOrder}
              disabled={!action.enabled || !!action.picked} draggable={action.enabled && !action.picked}
              title={`Reorder Load ${load.sequence}. Drag or press Space to pick up.`}
              onDragStart={event => ordering.start(event, load)} onDragEnd={ordering.end}
              onClick={() => ordering.toggle(load)} onKeyDown={event => ordering.keyboard(event, load)} />
              : <span className="load-order-lock" role="img" title={lockReason(load)} aria-label={lockReason(load)} />}
            <h2 id={`load-title-${load.id}`}>Load <RollingValue value={load.sequence} /></h2>
          </div>
          <div className="load-state-label" ref={status}>
            <LoadStateMenu load={load} loads={loads} action={action} activeHold={activeHold} ordering={ordering}
              hasFlags={hasFlags} />
          </div>
        </div>
        <div className="load-meta">
          <span>{aircraft}</span>
          <span>{load.plannedAt ? <time dateTime={load.plannedAt}>{appointmentFormat.format(new Date(load.plannedAt))}</time>
            : <>No time set {editable && <Button variant="text" type="button" disabled={!action.enabled}
              onClick={() => setPlanVersion(planVersion === null ? load.version : null)}>
              {planVersion === null ? 'Add time' : 'Close time editor'}
            </Button>}</>}</span>
          <strong className="seat-count"><Icon name="groups" /> <RollingValue value={load.assignments.length} /> / {load.capacity} {plural(load.capacity, 'seat')}{load.assignments.length >= load.capacity && <> <Icon name="warning" /> Full</>}</strong>
          <div className="seat-meter"><Meter label={`Load ${load.sequence} ${plural(load.capacity, 'seat')} used`} value={load.assignments.length} max={load.capacity}
            critical={load.assignments.length >= load.capacity} /></div>
        </div>
        <div className="load-readiness">
          <strong>Estimated readiness</strong>
          <Estimate estimate={readiness?.estimate ?? { state: 'unknown', at: null, missing: [
            editable ? 'Readiness data has not loaded.' : 'This load is outside the readiness queue.',
          ] }} compact />
        </div>
        {ordering.pendingId === load.id && <Notice icon="schedule">Saving load order…</Notice>}
        {plannedOutOfOrder && <Notice icon="schedule">Planned times are out of order</Notice>}
        {load.state === 'boarding' && hasFlags && <Notice>Open flags on this boarding load</Notice>}
        {load.state === 'delayed' && <Notice icon="pause"><strong>Delay reason</strong> {load.delayReason}</Notice>}
        {editable && missingMedia > 0 && <div className="load-media-note"><Badge icon="warning" tone="warning">
          {missingMedia} media {plural(missingMedia, 'flyer')} needed
        </Badge></div>}
      </header>
      <div ref={assignments} className="load-assignment-list">
        {load.assignments.filter(block => !block.parentId).map(block => <AssignmentBlock key={block.id}
          block={block} load={load} action={action} live={live} highlights={highlights} flags={flags} packages={packages} />)}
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
      <LoadControls key={load.state} load={load} planVersion={planVersion} setPlanVersion={setPlanVersion} action={action} />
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
      <SectionCard>
        <form onSubmit={create} className="manifest-form" aria-label="Create load">
          <fieldset className="form-setup-fields" disabled={!action.enabled || !data.aircraft.length}>
            <FormRow>
              <FormField label="Aircraft"><Select name="aircraft" required>
                {data.aircraft.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select></FormField>
              <FormField label="Planned time (Denver)"><Input type="datetime-local" name="planned" /></FormField>
              <FormRowActions><Button icon="add" type="submit">Create load</Button></FormRowActions>
            </FormRow>
          </fieldset>
          {!data.aircraft.length && <p className="muted">Seed the aircraft before creating a load.</p>}
        </form>
      </SectionCard>
      {data.duration && <SectionCard key={data.duration.version}>
        <form onSubmit={changeDuration} className="manifest-form" aria-label="Instructor overlap window">
          <fieldset className="form-setup-fields" disabled={!action.enabled}>
            <FormRow>
              <FormField label="Instructor overlap window (min)"><Input type="number" name="duration"
                min={durationBounds.min} max={durationBounds.max} defaultValue={data.duration.minutes} step={1} required />
              </FormField>
              <FormRowActions><Button className="secondary" type="submit">Save window</Button></FormRowActions>
            </FormRow>
          </fieldset>
        </form>
      </SectionCard>}
    </div>
  )
}

export function Manifest({ live, action, now, activeHold, placement, setPlacement }: {
  live: LiveData; action: ManifestInteraction; now: string; activeHold: boolean
  placement: GroupPlacementRequest | null; setPlacement: (request: GroupPlacementRequest | null) => void
}) {
  const { data, error, retry } = useResource<ManifestView>(apiRoot, live)
  const columns = useRef<HTMLDivElement>(null)
  const [groupTarget, setGroupTarget] = useState('')
  const [groupNotice, setGroupNotice] = useState('')
  const [groupUndo, setGroupUndo] = useState<GroupUndo | null>(null)
  const [groupRestored, setGroupRestored] = useState(false)
  function groupDrop(event: DragEvent<HTMLDivElement>, dropping: boolean) {
    if (!event.dataTransfer.types.includes(groupDragType)) return false
    event.stopPropagation()
    const id = (event.target as HTMLElement).closest<HTMLElement>('[data-motion-column]')?.dataset.motionColumn
    const load = data?.loads.find(item => item.id === id)
    const allowed = load && editableLoad(load.state) && action.enabled
    setGroupTarget(allowed ? load.id : '')
    setGroupNotice(load && !editableLoad(load.state)
      ? `Load ${load.sequence} is ${stateLabels[load.state].toLowerCase()} and cannot accept a group.` : '')
    event.preventDefault()
    if (dropping) {
      if (allowed) {
        const groupId = event.dataTransfer.getData(groupDragType)
        if (groupId) setPlacement({ groupId, loadId: load.id })
      }
      setGroupTarget('')
    } else event.dataTransfer.dropEffect = allowed ? 'move' : 'none'
    return true
  }
  const ordering = useLoadOrder(columns, data?.loads ?? [], action)
  const outOfOrder = useMemo(() => plannedTimeInversions(data?.loads ?? []), [data])
  const [newLoadId, setNewLoadId] = useState<string | null>(null)
  useLayoutEffect(() => {
    if (!newLoadId) return
    const column = columns.current?.querySelector<HTMLElement>(`[data-motion-column="${CSS.escape(newLoadId)}"]`)
    if (!column) return
    column.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    column.focus({ preventScroll: true })
    spring(column, 'new-load', [{ opacity: .45, translate: '0 8px' }, { opacity: 1, translate: 'none' }], 'spatial-default', 'medium1')
    setNewLoadId(null)
  }, [data, newLoadId])
  useLayoutSpring(columns, data?.loads, '[data-motion-column]')
  const readiness = useReadiness(live, now)
  const readinessAction = useOperationalMutation(live)
  const snapshot = useMemo(() => new Map((data?.loads ?? []).flatMap(load => [
    [load.id, load.state + '|' + load.plannedAt + '|' + load.sequence] as const,
    ...load.assignments.map(block => [block.id, [
      block.version, block.weightLb, block.overweight, block.name, block.packageChange?.version,
      data?.flags.filter(flag => flag.assignmentId === block.id).map(flag => `${flag.id}:${flag.version}`).join(','),
    ].join('|')] as const),
  ])), [data])
  const { highlights, announcement } = useLiveHighlights(snapshot, action.settled?.id)
  return <div className="manifest-layout"><div className="manifest-board">
    <PageHeader title="Manifest" actions={<><TurnaroundChecklist live={live} readiness={readiness.data} /><MediaKey /></>} />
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
      {!data.loads.length && <EmptyMessage>Create a load to start the manifest.</EmptyMessage>}
      <div className="sr-only" role="status" aria-atomic="true">{ordering.notice}</div>
      {ordering.hoverReason && <div className="load-order-feedback"><Notice>{ordering.hoverReason}</Notice></div>}
      {!ordering.preview && ordering.snackbar && <div className="load-order-feedback">
        <Snackbar action={ordering.canUndo && <Button type="button" variant="tonal" disabled={!action.enabled} onClick={ordering.undo}>Undo</Button>}>
          {ordering.snackbar}
        </Snackbar>
      </div>}
      {groupNotice && <Notice role="status" icon="warning">{groupNotice}</Notice>}
      {groupUndo && <Snackbar action={<Button type="button" variant="tonal" disabled={!action.enabled} onClick={() => {
        void action.write(`${apiRoot}/loads/${groupUndo.loadId}/groups/undo`,
          { loadVersion: groupUndo.loadVersion, undoId: groupUndo.undoId },
          { success: '', done: () => { setGroupUndo(null); setGroupRestored(true) } })
      }}>Undo</Button>}>{groupUndo.count} group {plural(groupUndo.count, 'member')} placed.</Snackbar>}
      {groupRestored && !groupUndo && <Snackbar>Group placement undone.</Snackbar>}
      {placement && <GroupPlacement key={placement.groupId + (placement.loadId ?? '')} request={placement} loads={data.loads}
        live={live} action={action} anchor={placement.loadId
          ? columns.current?.querySelector<HTMLElement>(`[data-motion-column="${CSS.escape(placement.loadId)}"]`) : null}
        onClose={() => setPlacement(null)} onDone={receipt => {
          setGroupUndo(receipt)
          setGroupRestored(false)
          setPlacement(null)
        }} />}
      <div ref={columns} className="manifest-columns" id="manifest-columns" aria-label="Load columns" tabIndex={0}
        onDragOverCapture={event => { if (!groupDrop(event, false)) ordering.over(event) }}
        onDropCapture={event => { if (!groupDrop(event, true)) ordering.drop(event) }}
        onDragLeave={event => {
          ordering.leave(event)
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setGroupTarget('')
        }} onDragEnd={() => setGroupTarget('')}>
        {data.loads.map(load => <LoadColumn key={load.id} load={load} loads={data.loads}
          aircraft={data.aircraft.find(item => item.id === load.aircraftId)?.name ?? 'Aircraft'} action={action} live={live} highlights={highlights} flags={data.flags} now={now} packages={data.packages}
          activeHold={activeHold} readiness={readiness.data?.loads.find(item => item.id === load.id)}
          mutation={readinessAction} isNext={readiness.data?.nextLoadId === load.id} ordering={ordering}
          plannedOutOfOrder={outOfOrder.has(load.id)} groupTarget={groupTarget === load.id} />)}
        <Button variant="outlined" className="new-load-tile" type="button" icon="add" disabled={!action.enabled || !data.aircraft.length}
          onClick={() => void action.write(`${apiRoot}/loads`, {}, {
            success: 'Load created.', done: result => setNewLoadId(result.id ?? null),
          })}>New load</Button>
      </div>
    </>}
  </div><WorkloadPanel live={live} action={action} now={now} /></div>
}
