import { useState } from 'react'
import { jumpLabels } from '../../shared/src/customers.js'
import type { GroupPlan, GroupPlanRow, PlacementChoice, PlacementReceipt } from '../../shared/src/groups.js'
import { editableLoad, stateLabels } from '../../shared/src/manifest.js'
import type { ManifestLoad } from '../../shared/src/manifest.js'
import { plural } from '../../shared/src/plural.js'
import { useResource } from './data.js'
import type { LiveData } from './data.js'
import type { ManifestInteraction } from './manifest-interaction.js'
import { appointmentFormat } from './customer-display.js'
import { ResourceMessage } from './Operations.js'
import { AnchorMenu } from './ui/Anchored.js'
import { Button, Choice, Dialog, FormField, FormRowActions, Icon, Notice, Progress, Select, TextField } from './ui/index.js'

export interface GroupPlacementRequest { groupId: string; loadId?: string }
export type GroupUndo = PlacementReceipt & { loadId: string }

type RowChoice = { checked: boolean; instructor?: string; flyer?: string; reason?: string }
function defaults(row: GroupPlanRow): RowChoice {
  return { checked: row.checked, instructor: row.instructor?.id, flyer: row.flyer?.id }
}

function Review({ plan: initialPlan, action, includeOptIn, onDone, onReject, onClose }: {
  plan: GroupPlan; action: ManifestInteraction; includeOptIn: boolean
  onDone: (receipt: GroupUndo) => void; onReject: () => void; onClose: () => void
}) {
  const [plan] = useState(initialPlan)
  const [choices, setChoices] = useState(() => Object.fromEntries(plan.rows.map(row => [row.member.id, defaults(row)])))
  const chosen = plan.rows.filter(row => choices[row.member.id].checked)
  const seats = chosen.reduce((total, row) => {
    const choice = choices[row.member.id]
    const instructor = plan.instructors.find(item => item.id === choice.instructor)
    return total + 1 + Number(Boolean(instructor && !instructor.assignmentId)) + Number(Boolean(choice.flyer))
  }, 0)
  const valid = chosen.length > 0 && seats <= plan.seatsLeft
    && chosen.every(row => row.member.jumpType !== 'tandem' || choices[row.member.id].instructor)
    && new Set(chosen.flatMap(row => choices[row.member.id].instructor ?? [])).size === chosen.filter(row => choices[row.member.id].instructor).length
    && new Set(chosen.flatMap(row => choices[row.member.id].flyer ?? [])).size === chosen.filter(row => choices[row.member.id].flyer).length

  function update(id: string, fields: Partial<RowChoice>) {
    setChoices(current => ({ ...current, [id]: { ...current[id], ...fields } }))
  }

  function submit() {
    const selected = chosen.map(({ member }): PlacementChoice => {
      const choice = choices[member.id]
      const instructor = plan.instructors.find(person => person.id === choice.instructor)
      const flyer = plan.flyers.find(person => person.id === choice.flyer)
      return { member: { id: member.id, version: member.version },
        instructor: instructor && { id: instructor.id, version: instructor.version },
        flyer: flyer && { id: flyer.id, version: flyer.version }, overrideReason: choice.reason?.trim() || undefined }
    })
    void action.write<PlacementReceipt>(`/api/manifest/loads/${plan.load.id}/groups/${plan.group.id}/place`, {
      loadVersion: plan.load.version, groupVersion: plan.group.version, includeOptIn, choices: selected,
    }, { success: '', done: receipt => onDone({ ...receipt, loadId: plan.load.id }), failed: onReject })
  }

  return <form onSubmit={event => { event.preventDefault(); if (valid) submit() }}>
    <h3>{plan.group.name} · Load {plan.load.sequence}</h3>
    <p aria-live="polite">{seats} seats used in plan · {Math.max(0, plan.seatsLeft - seats)} seats left</p>
    {seats > plan.seatsLeft && <Notice tone="warning" icon="warning">Uncheck a member or choose a pairing that uses fewer seats.</Notice>}
    <ul className="group-plan-rows">{plan.rows.map(row => {
      const { member } = row
      const choice = choices[member.id]
      const instructor = plan.instructors.find(person => person.id === choice.instructor)
      const flyer = plan.flyers.find(person => person.id === choice.flyer)
      const others = chosen.filter(item => item.member.id !== member.id).map(item => choices[item.member.id])
      const changed = choice.instructor !== row.instructor?.id || choice.flyer !== row.flyer?.id
      const warnings = changed ? [
        ...(instructor ? row.instructorWarnings[instructor.id] ?? [] : row.warnings.filter(warning => warning !== 'Media flyer needed')),
        ...(row.needsFlyer && !flyer ? ['Media flyer needed'] : []),
      ] : row.warnings
      return <li key={member.id}>
        <Choice label={member.name} kind="checkbox" checked={choice.checked} disabled={!row.selectable || !action.enabled}
          onChange={event => update(member.id, { checked: event.target.checked })} />
        <p>{jumpLabels[member.jumpType]}{row.reason && !choice.checked && ` · ${row.reason}`}</p>
        {row.selectable && member.jumpType === 'tandem' && <div className="group-actions">
          <AnchorMenu label={instructor?.name ?? 'Choose instructor'} accessibleLabel={`Instructor for ${member.name}`}
            selected={choice.instructor ?? ''} disabled={!action.enabled} options={plan.instructors.map(person => ({
              id: person.id, label: person.name, content: <>{person.name} · Tier {person.tier}{person.assignmentId && ' · Already on load'}</>,
              reason: others.some(other => other.instructor === person.id) ? 'Selected for another member.' : undefined,
            }))} onChoose={id => update(member.id, { instructor: id })} />
          {row.needsFlyer && <AnchorMenu label={flyer?.name ?? 'Choose media flyer'} accessibleLabel={`Flyer for ${member.name}`}
            selected={choice.flyer ?? ''} disabled={!action.enabled}
            options={[{ id: '', label: 'No flyer assigned' }, ...plan.flyers.map(person => ({
              id: person.id, label: person.name,
              reason: others.some(other => other.flyer === person.id) ? 'Selected for another member.' : undefined,
            }))]} onChoose={id => update(member.id, { flyer: id || undefined })} />}
        </div>}
        {instructor && <p className="state-detail">Tier {instructor.tier} · {instructor.completedLb + instructor.committedLb} lb · {' '}
          {instructor.completedCount + instructor.committedCount} jumps · waiting since {appointmentFormat.format(new Date(instructor.waitingSince))}</p>}
        {row.fit && instructor?.id === row.instructor?.id && <p className="state-detail">{row.fit}</p>}
        {warnings.map(warning => <p className="state-detail" key={warning}><Icon name="warning" /> {warning}</p>)}
        {changed && <TextField label={`Override reason for ${member.name} (optional)`} maxLength={140}
          disabled={!action.enabled} value={choice.reason ?? ''} onChange={event => update(member.id, { reason: event.target.value })} />}
      </li>
    })}</ul>
    <FormRowActions>
      <Button type="submit" disabled={!valid || !action.enabled}>{action.pending ? 'Placing members…'
        : `Place ${chosen.length} ${plural(chosen.length, 'member')}`}</Button>
      <Button type="button" variant="text" disabled={!!action.pending} onClick={onClose}>Cancel</Button>
    </FormRowActions>
  </form>
}

export function GroupPlacement({ request, loads, live, action, getAnchor, onClose, onDone }: {
  request: GroupPlacementRequest; loads: ManifestLoad[]; live: LiveData; action: ManifestInteraction
  getAnchor: (id: string) => HTMLElement | null | undefined; onClose: () => void; onDone: (receipt: GroupUndo) => void
}) {
  const [loadId, setLoadId] = useState(request.loadId ?? '')
  const [target, setTarget] = useState(request.loadId ?? '')
  const [tier3, setTier3] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [rejected, setRejected] = useState<GroupPlan | null>(null)
  const plan = useResource<GroupPlan>(target
    ? `/api/manifest/loads/${target}/groups/${request.groupId}/plan${tier3 ? '?tier3=yes' : ''}` : '', live)
  const open = loads.filter(load => editableLoad(load.state))
  return <Dialog title={target ? 'Review group placement' : 'Place group'} busy={!!action.pending} onDismiss={onClose} anchor={target ? getAnchor(target) : null} className="group-placement">
    {!target && <form onSubmit={event => { event.preventDefault(); setTarget(loadId) }}>
      <FormField label="Target load"><Select value={loadId} data-initial-focus onChange={event => setLoadId(event.target.value)} required>
        <option value="" disabled>Choose a load</option>
        {loads.map(load => <option key={load.id} value={load.id} disabled={!editableLoad(load.state)}>
          Load {load.sequence} · {stateLabels[load.state]}
        </option>)}
      </Select></FormField>
      {!open.length && <p>No open loads. Create a load or reopen one first.</p>}
      <FormRowActions><Button type="submit" disabled={!loadId}>Review placement</Button>
        <Button type="button" variant="text" onClick={onClose}>Cancel</Button></FormRowActions>
    </form>}
    {target && <>
      <Choice label="Include opt-in Tier 3 instructors" kind="checkbox" checked={tier3} disabled={!action.enabled}
        onChange={event => { setTier3(event.target.checked); setRejected(null) }} />
      {rejected && action.error && <Notice tone="error" icon="error" role="alert">{action.error}</Notice>}
      {action.pending && <Progress label="Saving group placement" />}
      {(plan.error || !plan.data) && <ResourceMessage error={plan.error} retry={plan.retry} connected={live.connected} />}
      {rejected && rejected === plan.data && !plan.error && <Progress label="Refreshing placement plan" />}
      {plan.data && rejected !== plan.data && !plan.error && <Review key={`${target}:${tier3}:${attempt}`} plan={plan.data} includeOptIn={tier3}
        action={action} onClose={onClose} onDone={onDone} onReject={() => {
          setRejected(plan.data ?? null)
          setAttempt(value => value + 1)
          plan.retry()
        }} />}
      {plan.error && <FormRowActions><Button type="button" variant="outlined" onClick={() => setTarget('')}>Choose another load</Button>
        <Button type="button" variant="text" onClick={onClose}>Cancel</Button></FormRowActions>}
    </>}
  </Dialog>
}
