import { useRef } from 'react'
import { useFeedback, useResolutions } from './motion.js'
import type { FormEvent } from 'react'
import { Badge, Button, Card, EmptyMessage, Icon, Input, Notice, Select } from './ui/index.js'
import { denverLocal } from '../../shared/src/denver-time.js'
import { aircraftStatusLabels, aircraftStatuses } from '../../shared/src/readiness.js'
import type { AircraftStatus, ReadinessEntry, ReadinessEstimate, ReadinessKind, ReadinessView } from '../../shared/src/readiness.js'
import { hubTimeZone } from '../../shared/src/hub.js'
import { useResource } from './data.js'
import type { LiveData } from './data.js'
import { useOperationalMutation } from './operational-mutation.js'
import type { OperationalMutation } from './operational-mutation.js'

const time = new Intl.DateTimeFormat('en-US', { timeZone: hubTimeZone, hour: 'numeric', minute: '2-digit' })
const stamp = new Intl.DateTimeFormat('en-US', { timeZone: hubTimeZone, dateStyle: 'short', timeStyle: 'short' })
const endpoint = (kind: ReadinessKind, id: string) => `/api/readiness/${kind}/${encodeURIComponent(id)}`
const token = (entry: ReadinessEntry | null) => ({ entryId: entry?.id ?? null, version: entry?.version ?? 0 })
const versionKey = (entry: ReadinessEntry | null) => `${entry?.id ?? 'new'}:${entry?.version ?? 0}`

export function useReadiness(live: LiveData, now: string) {
  return useResource<ReadinessView>('/api/readiness', { ...live, revision: `${live.revision}:${now.slice(0, 16)}` })
}

export function Estimate({ estimate, compact = false }: { estimate: ReadinessEstimate; compact?: boolean }) {
  const feedback = useFeedback<HTMLDivElement>(`${estimate.state}:${estimate.at ?? ''}`, estimate.state === 'ready' ? 'success' : 'fade')
  return <div className="readiness-estimate" ref={feedback}>
    <Badge icon={estimate.state === 'ready' ? 'check_circle' : estimate.state === 'estimated' ? 'schedule' : 'warning'}
      tone={estimate.state === 'ready' ? 'good' : estimate.state === 'estimated' ? 'neutral' : 'warning'}>
      {estimate.state === 'ready' ? 'Ready now' : estimate.state === 'unknown' ? 'Unknown' : <>
        {estimate.state === 'overdue' ? 'Overdue · ' : ''}<time dateTime={estimate.at!}>{time.format(new Date(estimate.at!))}</time>
      </>}
    </Badge>
    {!compact && estimate.source && <span className="muted">{estimate.source === 'manual' ? 'Manual estimate' : 'Today’s average'}</span>}
    {estimate.missing.length > 0 && <ul className="estimate-missing">{estimate.missing.map((item, index) => <li key={index}>{item}</li>)}</ul>}
  </div>
}

function EstimateEditor({ entry, kind, id, action, disabled = false }: {
  entry: ReadinessEntry | null; kind: ReadinessKind; id: string; action: OperationalMutation; disabled?: boolean
}) {
  return <details className="readiness-estimate-editor">
    <summary>{entry?.estimatedAt ? 'Edit estimated ready time' : 'Add estimated ready time'}</summary>
    <form key={versionKey(entry)} onSubmit={event => {
      event.preventDefault()
      const picked = String(new FormData(event.currentTarget).get('estimate') ?? '')
      void action.write(`${endpoint(kind, id)}/estimate`, 'PATCH', { ...token(entry), estimatedLocal: picked || null }, 'Estimated time updated.')
    }}>
      <fieldset className="readiness-controls" disabled={action.disabled || disabled}>
        <label className="manifest-field">Estimated ready time (Denver)
          <Input type="datetime-local" name="estimate" defaultValue={entry?.estimatedAt ? denverLocal(entry.estimatedAt) : ''} required />
        </label>
        <Button type="submit" className="secondary">Save estimate</Button>
        {entry?.estimatedAt && <Button type="button" className="secondary" onClick={() =>
          void action.write(`${endpoint(kind, id)}/estimate`, 'PATCH', { ...token(entry), estimatedLocal: null }, 'Estimate cleared.')}>Clear estimate</Button>}
      </fieldset>
    </form>
  </details>
}

function Recorded({ entry }: { entry: ReadinessEntry | null }) {
  return entry?.actorName ? <p className="muted">Recorded by {entry.actorName} · <time dateTime={entry.statusAt}>{stamp.format(new Date(entry.statusAt))}</time></p> : null
}

function AircraftControls({ plane, action }: { plane: ReadinessView['aircraft'][number]; action: OperationalMutation }) {
  const { readiness, fueling, id } = plane
  const status = (readiness?.status ?? 'pending') as AircraftStatus
  const fuelActive = fueling?.status === 'in_progress'
  const fuelFinished = fueling?.status === 'ready'
  function changeStatus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const status = new FormData(event.currentTarget).get('status')
    void action.write(`${endpoint('aircraft', id)}/status`, 'PATCH', { ...token(readiness), status }, 'Aircraft status recorded.')
  }
  return <div className="aircraft-controls">
    <section aria-label={`${plane.name} status`} className="readiness-group">
      <h3>{plane.name}</h3>
      <Badge icon={status === 'ready' ? 'check' : 'warning'} tone={status === 'ready' ? 'good' : 'warning'}>{aircraftStatusLabels[status]}</Badge>
      <Recorded entry={readiness} />
      <form key={versionKey(readiness)} onSubmit={changeStatus}>
        <fieldset className="readiness-controls" disabled={action.disabled}>
          <label className="manifest-field">Aircraft status
            <Select name="status" defaultValue={status}>{aircraftStatuses.map(value =>
              <option value={value} key={value}>{aircraftStatusLabels[value]}</option>)}</Select>
          </label>
          <Button type="submit" className="secondary">Record aircraft status</Button>
        </fieldset>
      </form>
      {status !== 'ready' && <EstimateEditor entry={readiness} kind="aircraft" id={id} action={action} />}
    </section>
    <section aria-label="Fueling" className="readiness-group">
      <h3>Fueling</h3>
      <Badge icon={fuelFinished ? 'check' : 'schedule'} tone={fuelFinished ? 'good' : 'neutral'}>
        {fuelFinished ? 'Fueling finished' : fuelActive ? 'Fueling started' : 'No fueling start recorded'}
      </Badge>
      {fueling?.startedAt && <p className="muted">Started <time dateTime={fueling.startedAt}>{stamp.format(new Date(fueling.startedAt))}</time>
        {fueling.readyAt && <> · Finished <time dateTime={fueling.readyAt}>{stamp.format(new Date(fueling.readyAt))}</time></>}</p>}
      <Recorded entry={fueling} />
      <p className="muted">Manual records only. Canopy provides no fueling or aircraft operating advice.</p>
      <div className="readiness-controls">
        <Button className="secondary" type="button" disabled={action.disabled || fuelActive} onClick={() =>
          void action.write(`${endpoint('fueling', id)}/event`, 'POST', { ...token(fueling), action: 'start' }, 'Fueling start recorded.')}>
          Record fueling started
        </Button>
        <Button className="secondary" type="button" disabled={action.disabled || !fuelActive} onClick={() =>
          void action.write(`${endpoint('fueling', id)}/event`, 'POST', { ...token(fueling), action: 'finish' }, 'Fueling finish recorded.')}>
          Record fueling finished
        </Button>
      </div>
      {!fuelActive && !fuelFinished && <p className="muted">Record a start before recording a finish.</p>}
      {(!fuelFinished || (status === 'fueling' && fueling?.readyAt && readiness && fueling.readyAt < readiness.statusAt))
        && <EstimateEditor entry={fueling} kind="fueling" id={id} action={action} />}
    </section>
  </div>
}

export function InstructorReadiness({ person, action }: {
  person: ReadinessView['loads'][number]['instructors'][number]; action: OperationalMutation
}) {
  const ready = person.readiness?.status === 'ready'
  return <div className="instructor-ready readiness-group">
    <strong>{person.name}</strong>
    <Badge icon={ready ? 'check' : 'warning'} tone={ready ? 'good' : 'warning'}>{ready ? 'Ready' : 'Not ready'}</Badge>
    <Recorded entry={person.readiness} />
    {!ready && <>
      <Button icon="check" className="secondary" type="button" disabled={action.disabled} aria-label={`Mark ${person.name} ready`}
        onClick={() => void action.write(`${endpoint('instructor', person.id)}/ready`, 'POST', token(person.readiness), 'Instructor marked ready.')} >
        Mark ready
      </Button>
      <EstimateEditor entry={person.readiness} kind="instructor" id={person.id} action={action} />
    </>}
  </div>
}

export function ReadinessPanel({ data, live, error, retry, mutation }: {
  data: ReadinessView | undefined; live: LiveData; error?: string; retry: () => void;
  mutation: OperationalMutation
}) {
  const next = data?.loads.find(load => load.id === data.nextLoadId)
  const blockers = useRef<HTMLUListElement>(null)
  useResolutions(blockers, next?.id, next?.blockers)
  return <section className="readiness-panel hub-card editor-panel" aria-labelledby="next-load-title">
    <div className="readiness-title">
      <h2 id="next-load-title"><Icon name="schedule" /> Next load{next ? ` · Load ${next.sequence}` : ''}</h2>
      {next && <Estimate estimate={next.estimate} compact />}
    </div>
    {mutation.error && <Notice role="alert" tone="error" icon="error">{mutation.error}</Notice>}
    {mutation.message && <Notice role="status" tone="success" icon="check_circle">{mutation.message}</Notice>}
    {error && <Notice role="alert" tone="error" icon="error">{error} {live.connected && <Button className="secondary" onClick={retry}>Retry</Button>}</Notice>}
    {!data && !error && <EmptyMessage>Waiting for readiness data from the hub.</EmptyMessage>}
    {data && !next && <EmptyMessage>No upcoming load.</EmptyMessage>}
    {next && <>
      <p className="muted">Estimates use manual entries and today’s averages. Actual readiness can vary.</p>
      {next.blockers.length > 0 && <ul ref={blockers} className="readiness-blockers" aria-label="Next load blockers">
        {next.blockers.map(blocker => <li className="readiness-group" data-resolve-id={`${blocker.kind}:${blocker.resourceId}`} key={`${blocker.kind}:${blocker.resourceId}`}>
          <strong><Icon name="warning" /> {blocker.label}</strong>
          <Estimate estimate={blocker.estimate} />
          {blocker.kind === 'aircraft' && (() => {
            const plane = data?.aircraft.find(item => item.id === blocker.resourceId)
            return plane && <Button icon="check" className="secondary" type="button" disabled={mutation.disabled}
              onClick={() => void mutation.write(`${endpoint('aircraft', plane.id)}/status`, 'PATCH',
                { ...token(plane.readiness), status: 'ready' }, 'Aircraft marked ready.')}>Mark aircraft ready</Button>
          })()}
          {blocker.kind === 'fueling' && (() => {
            const fuel = data?.aircraft.find(item => item.id === blocker.resourceId)?.fueling ?? null
            const active = fuel?.status === 'in_progress'
            return <Button className="secondary" type="button" disabled={mutation.disabled} onClick={() =>
              void mutation.write(`${endpoint('fueling', blocker.resourceId)}/event`, 'POST',
                { ...token(fuel), action: active ? 'finish' : 'start' }, active ? 'Fueling finish recorded.' : 'Fueling start recorded.')}>
              {active ? 'Finish fueling record' : 'Start fueling record'}
            </Button>
          })()}
          {blocker.kind === 'instructor' && (() => {
            const person = next.instructors.find(item => item.id === blocker.resourceId)
            return person && <InstructorReadiness person={person} action={mutation} />
          })()}
        </li>)}
      </ul>}
    </>}
    {data && <>
      <details className="readiness-estimate-editor">
        <summary>Aircraft and fueling records</summary>
        {data.aircraft.map(plane => <AircraftControls key={plane.id} plane={plane} action={mutation} />)}
      </details>
      {data.returningInstructors.length > 0 && <details className="readiness-estimate-editor">
        <summary>Returning instructors</summary>
        {data.returningInstructors.map(person => <InstructorReadiness key={person.id} person={person} action={mutation} />)}
      </details>}
    </>}
  </section>
}

export function TodayReadiness({ live, now, activeHold }: { live: LiveData; now: string; activeHold: boolean }) {
  const readiness = useReadiness(live, now)
  const mutation = useOperationalMutation(live)
  return <div className="today-readiness">
    <ReadinessPanel {...readiness} live={live} mutation={mutation} />
    <Card variant="outlined" className="editor-panel" aria-labelledby="today-upcoming">
      <div className="readiness-title">
        <h2 id="today-upcoming">Upcoming loads</h2>
      </div>
      {!!readiness.data?.loads.length ? <ul className="today-loads">{readiness.data.loads.map(load => <li key={load.id}>
        <a href="#manifest" className="text-link">Load {load.sequence}</a>
        {load.plannedAt ? <time dateTime={load.plannedAt}>{stamp.format(new Date(load.plannedAt))}</time> : <span> · No time set</span>}
        <Estimate estimate={load.estimate} compact />
      </li>)}</ul> : <EmptyMessage>{readiness.data ? 'No upcoming loads.' : 'Waiting for load data from the hub.'}</EmptyMessage>}
    </Card>
    <Card variant="outlined" className="editor-panel today-weather">
      <h2><Icon name="wb_sunny" /> Weather hold</h2>
        <Badge icon={activeHold ? 'pause' : 'wb_sunny'} tone={activeHold ? 'warning' : 'neutral'}>
          {activeHold ? 'Weather operations on hold' : 'Weather operations clear'}
        </Badge>
    </Card>
  </div>
}
