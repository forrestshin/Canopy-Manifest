import { useState } from 'react'
import { Button, EmptyMessage, Icon, Input, Select } from '../../shared/src/ui.js'
import type { TrayPerson } from '../../shared/src/customers.js'
import type { ManifestLoad } from '../../shared/src/manifest.js'
import type { Suggestion } from '../../shared/src/workload.js'
import { useResource } from './data.js'
import type { LiveData } from './data.js'
import type { ManifestInteraction } from './manifest-interaction.js'
import { ResourceMessage } from './Operations.js'
import { elapsed } from './Workload.js'

export function RankedInstructors({ load, action, live, close, now }: {
  load: ManifestLoad; action: ManifestInteraction; live: LiveData; close: () => void; now: string
}) {
  const [query, setQuery] = useState('')
  const [includeOptIn, setIncludeOptIn] = useState(false)
  const [passengerId, setPassengerId] = useState('')
  const [reason, setReason] = useState('')
  const params = new URLSearchParams()
  if (includeOptIn) params.set('includeOptIn', 'yes')
  if (passengerId) params.set('passengerId', passengerId)
  const timed = { ...live, revision: `${live.revision}:${now.slice(0, 16)}` }
  const { data, error, retry } = useResource<{ people: Suggestion[]; passengers: TrayPerson[] }>(
    `/api/manifest/loads/${load.id}/suggestions?${params}`, timed)
  const people = data?.people.filter(person => person.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  return <section className="candidate-panel panel-enter ranked-list" aria-label="Ranked instructor suggestions">
    <h3>Ranked instructor suggestions</h3>
    <p className="muted">Prototype workload heuristic. It has not been validated as a measure of fatigue.</p>
    <label className="manifest-field">Find instructor
      <Input type="search" autoFocus value={query} onChange={event => setQuery(event.target.value)} />
    </label>
    <label className="check-field phase-check"><Input type="checkbox" checked={includeOptIn} disabled={!action.enabled}
      onChange={event => setIncludeOptIn(event.target.checked)} /> Include opt-in instructors</label>
    <label className="manifest-field">Tandem passenger (optional)
      <Select value={passengerId} disabled={!action.enabled} onChange={event => setPassengerId(event.target.value)}>
        <option value="">Choose an instructor only</option>
        {passengerId && !data?.passengers.some(person => person.id === passengerId) && <option value={passengerId}>Selected passenger</option>}
        {data?.passengers.map(person => <option value={person.id} key={person.id}>{person.name} · {person.weightLb} lb</option>)}
      </Select>
    </label>
    <label className="manifest-field">Override reason (optional)
      <Input value={reason} onChange={event => setReason(event.target.value)} maxLength={140}
        disabled={!action.enabled} aria-describedby={`override-help-${load.id}`} />
    </label>
    <p className="muted" id={`override-help-${load.id}`}>Recorded for choices below rank 1. Use operational details only.</p>
    {(error || !data) && <ResourceMessage error={error} retry={retry} connected={live.connected} />}
    {people && (people.length ? <ol className="candidate-list">
      {people.map(person => <li key={person.id} className="ranked-candidate">
        <div className="ranked-heading">
          <span className="count" aria-label={`Rank ${person.rank}`}>{person.rank}</span>
          <Button className="secondary" type="button" disabled={!action.enabled} onClick={() => {
            void action.write(`/api/manifest/loads/${load.id}/assignments`, {
              version: load.version, personId: person.id, blockType: 'instructor', parentId: null, includeOptIn,
              ...(passengerId ? { passengerId } : {}), ...(person.rank > 1 && reason.trim() ? { overrideReason: reason } : {}),
            }, { block: person.id, success: passengerId ? 'Instructor and passenger assigned.' : 'Assignment added.', done: close, nested: false })
          }}>{person.name}</Button>
        </div>
        <p>Tier {person.tier}{person.tier === 3 ? ' · Opt-in' : ''} · Waiting {elapsed(person.waitingSince, now)}</p>
        <p>Completed {person.completedCount} jumps / {person.completedLb} lb · Committed {person.committedCount} jumps / {person.committedLb} lb</p>
        {person.warnings.map(warning => <p className="rank-warning" key={warning}><Icon name="warning" /> {warning}</p>)}
      </li>)}
    </ol> : <EmptyMessage>No matching candidates.</EmptyMessage>)}
    <Button className="secondary" type="button" onClick={close}>Close search</Button>
  </section>
}
