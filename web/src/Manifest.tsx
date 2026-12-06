import { useState } from 'react'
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

const apiRoot = '/api/manifest'
const slotTypes = ['instructor', 'media_flyer', 'fun_jumper', 'aff'] as const
const stateIcon: Record<LoadState, string> = {
  created: '○', boarding: '↗', airborne: '↑', landed: '↓', completed: '✓', delayed: '!', canceled: '×',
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
  action.place(picked, load, slot?.type ?? picked.blockType, slot?.parentId ?? null)
}

function allowDrop(event: DragEvent, action: ManifestInteraction) {
  if (action.dragging && action.picked && action.enabled) {
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'move'
  }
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
    <div className="candidate-panel" aria-label={`Choose ${blockLabels[slot.type]}`}>
      <label className="manifest-field">Find {blockLabels[slot.type].toLowerCase()}
        <input type="search" autoFocus value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      {(error || !data) && <ResourceMessage error={error} retry={retry} connected={live.connected} />}
      {data && (people.length ? <ul className="candidate-list">
        {people.map(person => <li key={person.id}>
          <button className="secondary" type="button" disabled={!action.enabled}
            onClick={() => action.place(fromTray(person), load, slot.type, slot.parentId, close)}>
            {person.name}{person.weightLb !== null && ` · ${person.weightLb} lb`}
          </button>
        </li>)}
      </ul> : <p className="muted">No matching candidates.</p>)}
      <button className="secondary" type="button" onClick={close}>Close search</button>
    </div>
  )
}

function AssignmentBlock({ block, load, action, live }: {
  block: ManifestAssignment; load: ManifestLoad; action: ManifestInteraction; live: LiveData
}) {
  const [showSlot, setShowSlot] = useState(false)
  const editable = editableLoad(load.state)
  const pending = action.pending === block.id
  const child = load.assignments.find(candidate => candidate.parentId === block.id)
  const isInstructor = block.blockType === 'instructor'
  const item = fromLoad(block, load)
  return (
    <div className={`manifest-block person-block block-${block.blockType}${block.overweight ? ' block-flagged' : ''}${isInstructor ? ' instructor-container' : ' notched-block'}${pending ? ' block-pending' : ''}`}
      draggable={action.enabled && editable}
      onDragStart={event => action.start(event, item)}
      onDragEnd={action.end}>
      <div className="manifest-block-header">
        <strong className="block-title">{block.name}</strong>
        <span>{blockLabels[block.blockType]} · {block.weightLb === null ? 'Weight unavailable' : `${block.weightLb} lb`}</span>
        <span className="block-state">
          <span aria-hidden="true">{pending ? '…' : block.overweight || block.missingPrerequisites.length ? '!' : '✓'}</span>
          {' '}{pending ? 'Saving assignment' : block.missingPrerequisites.length
            ? `Missing: ${block.missingPrerequisites.join(', ')}`
            : block.overweight ? 'Overweight' : block.state === 'completed' ? 'Completed' : 'Assigned'}
        </span>
        {editable && <div className="block-actions">
          <button className="secondary" type="button" disabled={!action.enabled} aria-pressed={action.picked?.id === block.id}
            aria-label={`Pick ${block.name}`} onClick={() => action.pick(item)}>Pick</button>
          <button className="secondary" type="button" disabled={!action.enabled} aria-label={`Remove ${block.name}`}
            onClick={() => action.remove(item)}>Remove</button>
        </div>}
      </div>
      {isInstructor && <div className={`instructor-mouth ${editable && action.dragging ? 'drop-highlight' : ''}`}
        onDragOver={editable ? event => allowDrop(event, action) : undefined}
        onDrop={editable ? event => onDrop(event, action, load, { type: 'tandem_passenger', parentId: block.id }) : undefined}>
        {child ? <AssignmentBlock block={child} load={load} action={action} live={live} />
          : editable ? <>
            <button type="button" className="secondary slot-button" disabled={!action.enabled}
              onClick={() => action.picked ? action.place(action.picked, load, 'tandem_passenger', block.id) : setShowSlot(!showSlot)}>
              Tandem passenger slot
            </button>
            {showSlot && <CandidateSearch load={load} slot={{ type: 'tandem_passenger', parentId: block.id }}
              action={action} live={live} close={() => setShowSlot(false)} />}
          </> : <span className="sealed-slot">No tandem passenger</span>}
      </div>}
    </div>
  )
}

function LoadControls({ load, editableNeighbors, action }: {
  load: ManifestLoad; editableNeighbors: ManifestLoad[]; action: ManifestInteraction
}) {
  const [state, setState] = useState<LoadState | ''>('')
  const [transitionVersion, setTransitionVersion] = useState(load.version)
  const [reason, setReason] = useState('')
  const [planVersion, setPlanVersion] = useState<number | null>(null)
  const valid = transitions[load.state]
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
    void action.write(`${apiRoot}/loads/${load.id}/plan`, { plannedLocal: form.get('planned'), version: planVersion },
      { method: 'PATCH', success: 'Planned time saved.', done: () => setPlanVersion(null) })
  }
  return (
    <div className="load-controls">
      <div className="block-actions">
        <button type="button" className="secondary" disabled={!action.enabled || !planning}
          onClick={() => setPlanVersion(planVersion === null ? load.version : null)}>{planVersion === null ? 'Edit time' : 'Close time editor'}</button>
        <button type="button" className="secondary" disabled={!action.enabled || !planning || !previous}
          onClick={() => previous && reorder(previous)}>Move left</button>
        <button type="button" className="secondary" disabled={!action.enabled || !planning || !next}
          onClick={() => next && reorder(next)}>Move right</button>
      </div>
      {planning && editableNeighbors.length < 2 && <p className="muted">Reordering requires another editable load on this aircraft.</p>}
      {!planning && <p className="muted">Assignments, planned time, and order are locked in {stateLabels[load.state].toLowerCase()}.</p>}
      {planning && planVersion !== null && <form onSubmit={plan} className="manifest-form">
        <fieldset disabled={!action.enabled}>
          <label className="manifest-field">Planned time (Denver)
            <input type="datetime-local" name="planned" required defaultValue={load.plannedAt ? denverLocal(load.plannedAt) : ''} />
          </label>
          <button type="submit">Save planned time</button>
        </fieldset>
      </form>}
      <form onSubmit={updateState} className="manifest-form">
        <fieldset disabled={!action.enabled || !valid.length}>
          <label className="manifest-field">Next state
            <select value={state} onChange={event => {
              setState(event.target.value as LoadState)
              setTransitionVersion(load.version)
            }}>
              <option value="">Choose next state</option>
              {loadStates.map(option => <option key={option} value={option} disabled={!valid.includes(option)}>{stateLabels[option]}</option>)}
            </select>
          </label>
          {state === 'delayed' && <label className="manifest-field">Delay reason
            <input required maxLength={250} value={reason} onChange={event => setReason(event.target.value)} />
          </label>}
          <button type="submit" disabled={!state || !valid.includes(state)}>{state === 'canceled' ? 'Cancel load' : 'Apply state'}</button>
        </fieldset>
        <p className="muted">{valid.length ? `Allowed next: ${valid.map(option => stateLabels[option]).join(', ')}.` : 'This load is closed.'}</p>
      </form>
    </div>
  )
}

function LoadColumn({ load, loads, aircraft, action, live }: {
  load: ManifestLoad; loads: ManifestLoad[]; aircraft: string; action: ManifestInteraction; live: LiveData
}) {
  const [slot, setSlot] = useState<BlockType | null>(null)
  const editable = editableLoad(load.state)
  return (
    <section className={`load-column hub-card${action.dragging && editable ? ' load-drop-active' : ''}`}
      aria-labelledby={`load-title-${load.id}`}
      onDragOver={editable ? event => allowDrop(event, action) : undefined}
      onDrop={editable ? event => onDrop(event, action, load) : undefined}>
      <header className="load-header">
        <div className="section-heading">
          <h2 id={`load-title-${load.id}`}>Load {load.sequence}</h2>
          <span className={`status-pill ${load.state === 'delayed' ? 'status-warning' : ''}`}>
            <span aria-hidden="true">{stateIcon[load.state]}</span><span>{stateLabels[load.state]}</span>
          </span>
        </div>
        <div className="load-meta">
          <span>{aircraft}</span>
          <span>{load.plannedAt ? <time dateTime={load.plannedAt}>{appointmentFormat.format(new Date(load.plannedAt))}</time> : 'No planned time'}</span>
          <strong>{load.assignments.length} / {load.capacity} seats</strong>
        </div>
        {load.state === 'delayed' && <p className="notice resource-message"><strong>Delay reason</strong> {load.delayReason}</p>}
      </header>
      <div className="load-assignment-list">
        {load.assignments.filter(block => !block.parentId).map(block => <AssignmentBlock key={block.id}
          block={block} load={load} action={action} live={live} />)}
        {editable && <div className="load-slots" aria-label="Assignment slots">
          {slotTypes.map(type => <button className={`secondary slot-button ${action.dragging && action.picked?.blockType === type ? 'drop-highlight' : ''}`}
            key={type} type="button" disabled={!action.enabled}
            onDragOver={event => allowDrop(event, action)}
            onDrop={event => onDrop(event, action, load, { type, parentId: null })}
            onClick={() => action.picked ? action.place(action.picked, load, type, null) : setSlot(slot === type ? null : type)}>
            {blockLabels[type]} slot
          </button>)}
        </div>}
        {editable && slot && <CandidateSearch key={slot} load={load} slot={{ type: slot, parentId: null }}
          action={action} live={live} close={() => setSlot(null)} />}
      </div>
      <LoadControls key={load.state} load={load} editableNeighbors={loads.filter(candidate => candidate.aircraftId === load.aircraftId && editableLoad(candidate.state))}
        action={action} />
    </section>
  )
}

function Setup({ data, action, now }: { data: ManifestView; action: ManifestInteraction; now: string }) {
  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void action.write(`${apiRoot}/loads`, { aircraftId: form.get('aircraft'), plannedLocal: form.get('planned') },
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
            <select name="aircraft" required>{data.aircraft.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
          </label>
          <label className="manifest-field">Planned time (Denver)
            <input type="datetime-local" name="planned" defaultValue={denverLocal(now)} required />
          </label>
          <button type="submit">Create load</button>
        </fieldset>
        {!data.aircraft.length && <p className="muted">Seed the aircraft before creating a load.</p>}
      </form>
      {data.duration && <form key={data.duration.version} onSubmit={changeDuration} className="hub-card editor-panel manifest-form"
        aria-label="Instructor overlap window">
        <fieldset disabled={!action.enabled}>
          <label className="manifest-field">Instructor overlap window (min)
            <input type="number" name="duration" min={durationBounds.min} max={durationBounds.max}
              defaultValue={data.duration.minutes} step={1} required />
          </label>
          <button className="secondary" type="submit">Save window</button>
        </fieldset>
      </form>}
    </div>
  )
}

export function Manifest({ live, action, now }: { live: LiveData; action: ManifestInteraction; now: string }) {
  const { data, error, retry } = useResource<ManifestView>(apiRoot, live)
  return <>
    <div className="page-heading"><h1>Manifest</h1></div>
    {(error || !data) && <ResourceMessage error={error} retry={retry} connected={live.connected} />}
    {data && <>
      <Setup data={data} action={action} now={now} />
      <div className="manifest-messages" aria-live="polite">
        {action.error && <p className="notice resource-message" role="alert">{action.error}</p>}
        {action.pending && <p className="muted" role="status">Saving to the hub…</p>}
        {action.message && !action.pending && <p className="save-message" role="status">{action.message}</p>}
        {action.picked && !action.dragging && <p className="save-message">Picked {action.picked.name}. Choose a slot or press Escape.</p>}
        <p className="muted">Seat counts are a scheduling aid. Drag a block or use Pick and choose a slot. Open an empty slot to search by name.</p>
      </div>
      {data.loads.length ? <div className="manifest-columns" id="manifest-columns" aria-label="Load columns" tabIndex={0}>
        {data.loads.map(load => <LoadColumn key={load.id} load={load} loads={data.loads}
          aircraft={data.aircraft.find(item => item.id === load.aircraftId)?.name ?? 'Aircraft'} action={action} live={live} />)}
      </div> : <p className="muted">Create a load to start the manifest.</p>}
    </>}
  </>
}
