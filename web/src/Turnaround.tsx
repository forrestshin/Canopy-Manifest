import { plural } from '../../shared/src/plural.js'
import type { FormEvent } from 'react'
import type { TurnaroundItem, TurnaroundState, TurnaroundView } from '../../shared/src/turnaround.js'
import type { ReadinessView } from '../../shared/src/readiness.js'
import { aircraftStatusLabels } from '../../shared/src/readiness.js'
import { FormField, Badge, Button, Choice, Input, Menu, Notice, SectionCard, TextField } from './ui/index.js'
import { useResource } from './data.js'
import type { LiveData } from './data.js'
import { ResourceMessage } from './Operations.js'
import { useOperationalMutation } from './operational-mutation.js'

export function TurnaroundChecklist({ live, readiness }: { live: LiveData; readiness?: ReadinessView }) {
  const { data, error, retry } = useResource<TurnaroundView>('/api/turnaround', live)
  const action = useOperationalMutation(live)
  if (!data) return <ResourceMessage error={error} retry={retry} connected={live.connected} />
  const items = data.items.filter(item => item.enabled)
  const checked = items.filter(item => item.state === 'checked')
  const count = items.filter(item => item.state !== 'not_needed').length
  const next = readiness?.loads.find(load => load.id === readiness.nextLoadId)
  const plane = readiness?.aircraft.find(item => item.id === next?.aircraftId)
  const aircraftStatus = plane?.readiness?.status
  const supporting: Record<string, string | undefined> = {
    instructors: next?.instructors.length ? `${next.instructors.filter(person => person.readiness?.status === 'ready').length} of ${next.instructors.length} next-load ${plural(next.instructors.length, 'instructor')} ready` : undefined,
    fuel: plane?.fueling ? plane.fueling.status === 'ready' ? 'Fueling finish recorded' : 'Fueling finish not recorded' : undefined,
    aircraft: aircraftStatus && aircraftStatus in aircraftStatusLabels ? aircraftStatusLabels[aircraftStatus as keyof typeof aircraftStatusLabels] : undefined,
  }
  const change = (item: TurnaroundItem, state: TurnaroundState) =>
    action.write(`/api/turnaround/items/${encodeURIComponent(item.id)}`, 'PATCH', { version: data.version, state }, 'Checklist updated.')
  return <div className="turnaround-strip">
    <Menu label={`Turnaround ${checked.length} of ${count}`} icon="check_circle">
      <ul className="turnaround-menu">
        {items.map(item => <li key={item.id}>
          <Choice kind="checkbox" label={item.label} checked={item.state === 'checked'}
            disabled={!live.connected || item.state === 'not_needed'} aria-disabled={action.busy || undefined}
            onClick={event => { if (action.busy) event.preventDefault() }}
            onChange={event => void change(item, event.currentTarget.checked ? 'checked' : 'unchecked')} />
          <Button variant="text" icon={item.state === 'not_needed' ? 'close' : undefined}
            type="button" disabled={!live.connected} aria-disabled={action.busy || undefined} aria-pressed={item.state === 'not_needed'}
            aria-label={`${item.label}: Not needed`} onClick={() => void change(item, item.state === 'not_needed' ? 'unchecked' : 'not_needed')}>
            Not needed
          </Button>
          {supporting[item.id] && <p>{supporting[item.id]}</p>}
        </li>)}
      </ul>
      {!items.length && <p>No enabled checklist items.</p>}
      <Button variant="outlined" type="button" disabled={!live.connected} aria-disabled={action.busy || undefined}
        onClick={() => void action.write('/api/turnaround/reset', 'POST', { version: data.version }, 'Turnaround reset.')}>
        Reset
      </Button>
    </Menu>
    {checked.map(item => <Badge key={item.id} icon="check">{item.label}</Badge>)}
    {action.error && <Notice tone="error" role="alert">{action.error}</Notice>}
    {error && <ResourceMessage error={error} retry={retry} connected={live.connected} />}
  </div>
}

export function TurnaroundAdmin({ live }: { live: LiveData }) {
  const { data, error, retry } = useResource<TurnaroundView>('/api/turnaround', live)
  const action = useOperationalMutation(live)
  function save(event: FormEvent<HTMLFormElement>, item?: TurnaroundItem) {
    event.preventDefault()
    if (!data) return
    const form = event.currentTarget
    const fields = new FormData(form)
    void action.write(item ? `/api/admin/turnaround/${encodeURIComponent(item.id)}` : '/api/admin/turnaround',
      item ? 'PATCH' : 'POST', { label: fields.get('label'), position: Number(fields.get('position')),
        enabled: fields.has('enabled'), version: data.version }, 'Turnaround item saved.')
      .then(saved => { if (saved && !item) form.reset() })
  }
  function form(item?: TurnaroundItem) {
    return <form key={item ? `${item.id}:${item.version}` : 'new'} className="admin-editor" onSubmit={event => save(event, item)}
      aria-label={item ? `Configure ${item.label}` : 'Add turnaround item'}>
      <fieldset disabled={action.disabled} className="admin-fields">
        <TextField label="Checklist label" name="label" maxLength={80} required defaultValue={item?.label} />
        <FormField label="Order">
          <Input name="position" type="number" min={1} max={1000} required
          defaultValue={item?.position ?? Math.min(1000, Math.max(0, ...(data?.items.map(value => value.position) ?? [])) + 1)} />
        </FormField>
        <Choice kind="checkbox" name="enabled" label="Enabled" defaultChecked={item?.enabled ?? true} />
        <Button type="submit">{item ? 'Save checklist item' : 'Add checklist item'}</Button>
      </fieldset>
    </form>
  }
  return <SectionCard><h2>Turnaround checklist</h2>
    <p className="muted">Lower order numbers appear first. The shared checklist resets when a load lands.</p>
    {action.error && <Notice tone="error" role="alert">{action.error}</Notice>}
    {action.message && <Notice tone="success" role="status" icon="check">{action.message}</Notice>}
    {(!data || error) && <ResourceMessage error={error} retry={retry} connected={live.connected} />}
    {data?.items.map(item => <details className="admin-details" key={item.id}><summary>{item.label}{!item.enabled && ' · Disabled'}</summary>{form(item)}</details>)}
    {data && <details className="admin-details"><summary>Add turnaround item</summary>{form()}</details>}
  </SectionCard>
}
