import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { jumpLabels } from '../../shared/src/customers.js'
import type { Customer, Package } from '../../shared/src/customers.js'
import type { GroupBooking, GroupBookingChange, PreferenceChange, PreferenceGroup, Revision } from '../../shared/src/groups.js'
import { denverDay, denverLocal } from '../../shared/src/denver-time.js'
import { api, ApiError, useResource } from './data.js'
import type { LiveData } from './data.js'
import { GroupChip } from './GroupChip.js'
import { CustomerState, price } from './customer-display.js'
import { AnchorMenu } from './ui/Anchored.js'
import { Button, Dialog, FormField, FormRowActions, Notice, SectionCard, Select, TextField } from './ui/index.js'

export interface GroupsIndex { preferences: PreferenceGroup[]; limit: number }
const reference = ({ id, version }: Revision) => ({ id, version })
const active = (member: Customer) => member.arrivalStatus !== 'canceled'

function useGroupWrite(live: LiveData) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function write(path: string, body: object, close?: () => void, method = 'PATCH') {
    if (!live.connected || busy) return
    setBusy(true)
    setError('')
    try {
      await api(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        signal: AbortSignal.timeout(5000) })
      close?.()
    } catch (problem) {
      setError(problem instanceof ApiError ? problem.message : 'The hub did not confirm this group change.')
    } finally {
      setBusy(false)
      live.refresh()
    }
  }
  return { busy, error, write }
}

export function GuestDetails({ guest, live, close }: { guest: Customer; live: LiveData; close: () => void }) {
  const action = useGroupWrite(live)
  return <Dialog title="Complete guest details" busy={action.busy} onDismiss={close}>
    <form onSubmit={event => {
      event.preventDefault()
      const fields = new FormData(event.currentTarget)
      void action.write(`/api/groups/guests/${guest.id}`, {
        version: guest.version, name: fields.get('name'), phone: fields.get('phone'),
      }, close)
    }}>
      <p>{guest.name}</p>
      <TextField name="name" label="Guest name" required maxLength={120} data-initial-focus />
      <TextField name="phone" label="Phone (optional)" type="tel" maxLength={32} supporting="Leave blank to use the group contact." />
      {action.error && <Notice tone="error" role="alert">{action.error}</Notice>}
      <FormRowActions>
        <Button type="submit" disabled={!live.connected || action.busy}>Save guest details</Button>
        <Button type="button" variant="text" disabled={action.busy} onClick={close}>Cancel</Button>
      </FormRowActions>
    </form>
  </Dialog>
}

type Editor = { kind: 'guest' | 'remove'; member: Customer }
  | { kind: 'reschedule' | 'cancel' | 'defaults' }
  | { kind: 'create'; member: Customer }
  | { kind: 'rename' | 'merge' | 'search'; group: PreferenceGroup }

export function BookingGroups({ customer, packages, live, mediaIndicator }: {
  customer: Customer; packages: Package[]; live: LiveData; mediaIndicator: (customer: Customer) => ReactNode
}) {
  const day = denverDay(customer.scheduledAt)
  const party = useResource<GroupBooking>(customer.groupBookingId ? `/api/groups/bookings/${customer.groupBookingId}` : '', live).data
  const index = useResource<GroupsIndex>(`/api/groups?day=${day}`, live).data
  const preferences = index?.preferences ?? []
  const ownGroup = preferences.find(group => group.id === customer.preferenceGroupId)
  const visible = preferences.filter(group => group.id === ownGroup?.id ||
    (party?.status === 'active' && group.members.some(member => member.groupBookingId === party.id)))
  const members = party?.members.filter(active) ?? []
  const [editor, setEditor] = useState<Editor | null>(null)
  const [nameSearch, setNameSearch] = useState('')
  const [searchTerm, setSearchTerm] = useState('')
  const search = useResource<{ customers: Customer[] }>(editor?.kind === 'search' && searchTerm
    ? '/api/customers?' + new URLSearchParams({ date: editor.group.day, name: searchTerm }) : '', live)
  const action = useGroupWrite(live)
  const disabled = !live.connected || action.busy
  const close = () => { setEditor(null); setNameSearch(''); setSearchTerm('') }

  function updateParty(body: GroupBookingChange, done?: () => void) {
    if (party) void action.write(`/api/groups/bookings/${party.id}`, { ...body, version: party.version }, done)
  }
  function updatePreference(group: PreferenceGroup, body: PreferenceChange, done?: () => void) {
    void action.write(`/api/groups/preferences/${group.id}`, { ...body, version: group.version }, done)
  }
  function move(member: Customer, to: PreferenceGroup, done?: () => void) {
    const from = preferences.find(group => group.id === member.preferenceGroupId)
    updatePreference(to, { action: 'move', member: reference(member), from: from && reference(from) }, done)
  }
  function memberActions(member: Customer) {
    const from = preferences.find(group => group.id === member.preferenceGroupId)
    const options = [
      { id: 'create', label: 'Move to a new preference group' },
      ...preferences.filter(group => group.id !== from?.id).map(group => ({ id: group.id, label: `Move to ${group.name}` })),
      ...(from ? [{ id: 'leave', label: 'Leave preference group' }] : []),
      ...(member.isPlaceholder ? [{ id: 'guest', label: 'Add guest details' }] : []),
      ...(party?.status === 'active' && member.groupBookingId === party.id && member.id !== party.callerId
        ? [{ id: 'remove', label: 'Remove guest', reason: member.hasActiveAssignment ? 'Remove the load assignment first.' : undefined }] : []),
    ]
    return <AnchorMenu label="Actions" accessibleLabel={`Actions for ${member.name}`} selected="" disabled={disabled}
      options={options} onChoose={id => {
        if (id === 'leave' && from) updatePreference(from, { action: 'leave', member: reference(member) })
        else if (id === 'create' || id === 'guest' || id === 'remove') setEditor({ kind: id, member })
        else {
          const group = preferences.find(group => group.id === id)
          if (group) move(member, group)
        }
      }} />
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const value = (key: string) => String(fields.get(key) ?? '')
    const expected = members.map(reference)
    if (!editor) return
    switch (editor.kind) {
      case 'guest': break
      case 'remove': updateParty({ action: 'remove', member: reference(editor.member) }, close); break
      case 'reschedule': updateParty({ action: 'reschedule', members: expected, scheduledLocal: value('scheduledLocal') }, close); break
      case 'cancel': updateParty({ action: value('behavior') === 'dissolve' ? 'dissolve' : 'cancel', members: expected }, close); break
      case 'defaults': updateParty({ action: 'defaults', members: expected, packageId: value('packageId') || undefined,
        paymentStatus: value('payment') === 'paid' ? 'paid' : value('payment') === 'owes' ? 'owes' : undefined }, close); break
      case 'create': {
        const from = preferences.find(group => group.id === editor.member.preferenceGroupId)
        void action.write('/api/groups/preferences', { name: value('name'), member: reference(editor.member),
          from: from && reference(from) }, close, 'POST')
        break
      }
      case 'rename': updatePreference(editor.group, { action: 'rename', name: value('name') }, close); break
      case 'merge': {
        const source = preferences.find(group => group.id === value('source'))
        if (source) updatePreference(editor.group, { action: 'merge', source: reference(source), members: source.members.map(reference) }, close)
        break
      }
      case 'search': setSearchTerm(nameSearch.trim()); break
    }
  }

  const dialogNames = { remove: 'Remove guest', reschedule: 'Reschedule group', cancel: 'Cancel group',
    defaults: 'Apply to everyone', create: 'New preference group', rename: 'Rename preference group',
    merge: 'Merge preference groups', search: 'Add an existing customer' }
  return <>
    {(party || (customer.isPlaceholder && active(customer))) && <SectionCard>
      <h2>Group booking</h2>
      {party && <p>{party.name}{party.status !== 'active' && ` · ${party.status}`}</p>}
      {action.error && !editor && <Notice tone="error" role="alert">{action.error}</Notice>}
      {customer.isPlaceholder && active(customer) && <Button type="button" disabled={disabled}
        onClick={() => setEditor({ kind: 'guest', member: customer })}>Add guest details</Button>}
      {party?.status === 'active' && <div className="group-actions">
        <Button type="button" variant="outlined" disabled={disabled || (index ? members.length >= index.limit : false)}
          onClick={() => updateParty({ action: 'add' })}>Add guest</Button>
        <AnchorMenu label="Booking actions" accessibleLabel="Group booking actions" selected="" disabled={disabled}
          options={[{ id: 'reschedule', label: 'Reschedule group' }, { id: 'cancel', label: 'Cancel group' },
            { id: 'defaults', label: 'Apply package or paid status to everyone' }]}
          onChoose={id => setEditor({ kind: id as 'reschedule' | 'cancel' | 'defaults' })} />
      </div>}
      {party && <ul className="group-members">{party.members.map(member => <li key={member.id}>
        <div>
          <a className="text-link" href={`#customers/${member.id}`}>{member.name}</a>
          <span className="state-detail">{jumpLabels[member.jumpType]} · {member.paymentStatus === 'paid' ? 'Paid' : 'Owes'}</span>
          <CustomerState customer={member} />
        </div>
        <div className="group-actions">{mediaIndicator(member)}{active(member) && party.status === 'active' && memberActions(member)}</div>
      </li>)}</ul>}
    </SectionCard>}
    {active(customer) && index && <SectionCard>
      <h2>Preference groups</h2>
      <div className="group-actions">{customer.groupMark && <GroupChip mark={customer.groupMark} />}{memberActions(customer)}</div>
      {visible.map(group => <div key={group.id} className="preference-detail">
        <div className="group-actions">
          {group.members.length >= 2 ? <GroupChip mark={group} /> : <strong>{group.name}</strong>}
          <AnchorMenu label="Group actions" accessibleLabel={`Actions for ${group.name}`} selected="" disabled={disabled}
            options={[{ id: 'rename', label: 'Rename' }, { id: 'merge', label: 'Merge another group into this one',
              reason: preferences.length < 2 ? 'There is no other group on this day.' : undefined },
            { id: 'search', label: 'Add an existing customer' }]}
            onChoose={id => setEditor({ kind: id as 'rename' | 'merge' | 'search', group })} />
        </div>
        <ul className="group-person-chips">{group.members.map(member => <li key={member.id}>
          <a className="text-link" href={`#customers/${member.id}`}>{member.name}</a>
        </li>)}</ul>
      </div>)}
      {action.error && !editor && !party && <Notice tone="error" role="alert">{action.error}</Notice>}
    </SectionCard>}
    {editor?.kind === 'guest' && <GuestDetails guest={editor.member} live={live} close={close} />}
    {editor && editor.kind !== 'guest' && <Dialog title={dialogNames[editor.kind]} busy={action.busy} onDismiss={close}>
      <form onSubmit={submit}>
        {editor.kind === 'remove' && <p>Cancel the booking for {editor.member.name}?</p>}
        {editor.kind === 'reschedule' && <TextField type="datetime-local" name="scheduledLocal" label="New arrival (Denver time)"
          required defaultValue={denverLocal(customer.scheduledAt)} data-initial-focus />}
        {editor.kind === 'cancel' && <FormField label="What should happen to the bookings?"><Select name="behavior" data-initial-focus>
          <option value="cancel">Cancel every active member</option><option value="dissolve">Dissolve group and keep the bookings</option>
        </Select></FormField>}
        {editor.kind === 'defaults' && <>
          <FormField label="Package"><Select name="packageId" data-initial-focus><option value="">Keep individual packages</option>
            {packages.filter(pkg => members.every(member => (!pkg.jumpType || pkg.jumpType === member.jumpType)
              && (member.jumpType === 'tandem' || !(pkg.photos || pkg.video || pkg.flyer))))
              .map(pkg => <option key={pkg.id} value={pkg.id}>{pkg.name} · {price(pkg.priceCents)}</option>)}
          </Select></FormField>
          <FormField label="Paid status"><Select name="payment"><option value="">Keep individual paid status</option>
            <option value="paid">Paid</option><option value="owes">Owes</option>
          </Select></FormField>
        </>}
        {(editor.kind === 'create' || editor.kind === 'rename') && <TextField name="name" label="Preference group name" required
          maxLength={100} defaultValue={editor.kind === 'rename' ? editor.group.name : ''} data-initial-focus />}
        {editor.kind === 'merge' && <FormField label="Group to merge"><Select name="source" required data-initial-focus>
          {preferences.filter(group => group.id !== editor.group.id).map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
        </Select></FormField>}
        {editor.kind === 'search' && <TextField name="name" label="Search by customer name" required value={nameSearch}
          onChange={event => setNameSearch(event.target.value)} data-initial-focus />}
        {action.error && <Notice tone="error" role="alert">{action.error}</Notice>}
        <FormRowActions><Button type="submit" disabled={disabled}>{editor.kind === 'search' ? 'Search' : 'Confirm'}</Button>
          <Button type="button" variant="text" disabled={action.busy} onClick={close}>Cancel</Button>
        </FormRowActions>
      </form>
      {editor.kind === 'search' && search.data && <ul className="group-members">
        {search.data.customers.filter(member => active(member) && member.preferenceGroupId !== editor.group.id).map(member => <li key={member.id}>
          <span>{member.name}</span><Button type="button" disabled={disabled} onClick={() => move(member, editor.group, close)}>
            Add {member.name}</Button>
        </li>)}
        {!search.data.customers.some(member => active(member) && member.preferenceGroupId !== editor.group.id) && <li>No matching customers to add.</li>}
      </ul>}
    </Dialog>}
  </>
}
