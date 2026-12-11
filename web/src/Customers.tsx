import { BookingGroups, GuestDetails, type GroupsIndex } from './BookingGroups.js'
import { mediaLabels } from '../../shared/src/media.js'
import { plural } from '../../shared/src/plural.js'
import { AnchorMenu } from './ui/Anchored.js'
import { MediaPackageMenu } from './MediaPackage.js'
import { MediaBadge, MediaKey } from './Media.js'
import { AnimatedNotice, Button, ButtonLink, Card, Choice, Dialog, EmptyMessage, FormField, FormRow, FormRowActions, Notice, PageHeader, SectionCard, Select, TextField, Toolbar } from './ui/index.js'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { bookingTypes, customerStatuses, jumpLabels, jumpTypes, paymentStatuses, weightBounds } from '../../shared/src/customers.js'
import type {
  BookingInput, BookingType, Customer, CustomerAction, CustomerDetail, Package, PaymentStatus, ScheduleSummary,
} from '../../shared/src/customers.js'
import { denverLocal } from '../../shared/src/denver-time.js'
import { appointmentFormat, arrivalLabels, CustomerState, CustomerTable, price } from './customer-display.js'
import { api, ApiError, useResource } from './data.js'
import type { LiveData } from './data.js'
import { ResourceMessage } from './Operations.js'

const bookingLabels = { reservation: 'Phone reservation', walk_in: 'Walk-in' } as const
const historyLabels: Record<CustomerAction, string> = {
  guest_named: 'Guest name recorded', group_membership_updated: 'Group membership updated',
  media_package_updated: 'Media package changed',
  created: 'Booking created', booking_updated: 'Booking edited', rescheduled: 'Booking rescheduled',
  check_in_updated: 'Check-in updated', canceled: 'Booking canceled',
}
const paymentLabels = { paid: 'Paid', owes: 'Owes' } as const

const dateChoices = { today: 'Today', tomorrow: 'Tomorrow', yesterday: 'Yesterday', custom: 'Pick a date' }
const filterMenus = [
  { key: 'date', label: 'Date', choices: dateChoices },
  { key: 'status', label: 'Status', choices: customerStatuses },
  { key: 'jump', label: 'Jump type', choices: jumpLabels },
  { key: 'media', label: 'Media package', choices: {
    ...Object.fromEntries(Object.entries(mediaLabels).map(([letter, name]) => [letter, letter === 'N' ? 'None (N)' : `${letter} · ${name}`])),
  } },
  { key: 'paid', label: 'Paid', choices: paymentLabels },
]

function BookingMedia({ customer, packages, live }: { customer: Customer; packages: Package[]; live: LiveData }) {
  if (customer.jumpType !== 'tandem') return null
  return customer.arrivalStatus === 'canceled'
    ? <MediaBadge type={customer.jumpType} media={customer.media} />
    : <MediaPackageMenu customer={customer} packages={packages} live={live} />
}

export function Customers({ live, query }: { live: LiveData; query: string }) {
  const [guest, setGuest] = useState<Customer | null>(null)
  const { data: groups } = useResource<GroupsIndex>('/api/groups', live)
  const menus = [...filterMenus, { key: 'group', label: 'Group', choices: { in: 'In a group', 'not-in': 'Not in a group',
    ...Object.fromEntries((groups?.preferences ?? []).map(group => [group.id, group.name])) } }]
  const [pickDate, setPickDate] = useState(false)
  const params = new URLSearchParams(query)
  const { data, error, retry } = useResource<{ customers: Customer[] }>(`/api/customers${query ? '?' + query : ''}`, live)
  function setFilter(key: string, value: string) {
    const next = new URLSearchParams(query)
    if (value) next.set(key, value)
    else next.delete(key)
    window.location.hash = 'customers' + (next.size ? '?' + next : '')
  }
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFilter('name', String(new FormData(event.currentTarget).get('name') ?? '').trim())
  }
  const packages = useResource<{ packages: Package[] }>('/api/packages', live)
  const date = params.get('date') ?? ''
  const customDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : ''
  const customers = data?.customers
  return (
    <>
      <PageHeader title="Customers" actions={<><MediaKey />
        {live.connected && <ButtonLink icon="add" variant="extended-fab" href="#customers/new">New booking</ButtonLink>}
      </>} />
      <Card variant="outlined" className="panel">
        <form className="search-form" onSubmit={search} onReset={() => setFilter('name', '')} aria-label="Find customers" autoComplete="off">
          <FormRow>
            <TextField key={params.get('name') ?? ''} label="Search by name" leading="search" type="search" name="name"
              defaultValue={params.get('name') ?? ''} maxLength={120} />
            <FormRowActions>
              <Button type="submit" icon="search" disabled={!live.connected}>Search</Button>
              <Button type="reset" variant="text" disabled={!live.connected}>Clear</Button>
            </FormRowActions>
          </FormRow>
        </form>
        <Toolbar className="filter-fields" aria-label="Customer filters">
          {menus.map(({ key, label, choices }) => {
            const raw = params.get(key) ?? ''
            const value = key === 'media' && raw === 'none' ? 'N' : raw
            const options = [{ id: '', label: 'All' }, ...Object.entries(choices).map(([id, label]) => ({ id, label }))]
            const current = key === 'date' && customDate ? customDate : options.find(option => option.id === value)?.label ?? 'All'
            return <AnchorMenu key={key} label={`${label}: ${current}`} accessibleLabel={`${label}: ${current}`}
              active={Boolean(value)} selected={key === 'date' && customDate ? 'custom' : value} options={options}
              onChoose={next => key === 'date' && next === 'custom' ? setPickDate(true) : setFilter(key, next)} />
          })}
          {menus.some(({ key }) => params.has(key)) && <Button type="button" variant="text" onClick={() => {
            const name = params.get('name')
            window.location.hash = 'customers' + (name ? '?' + new URLSearchParams({ name }) : '')
          }}>Clear filters</Button>}
        </Toolbar>
        <p role="status" className="filter-count muted">{customers && `${customers.length} ${plural(customers.length, 'customer')}`}</p>
        {pickDate && <Dialog title="Pick a date" busy={false} onDismiss={() => setPickDate(false)}>
          <form onSubmit={event => {
            event.preventDefault()
            setFilter('date', String(new FormData(event.currentTarget).get('date')))
            setPickDate(false)
          }}>
            <TextField name="date" label="Scheduled date" type="date" defaultValue={customDate} required data-initial-focus />
            <FormRowActions><Button type="submit">Apply date</Button>
              <Button type="button" variant="text" onClick={() => setPickDate(false)}>Cancel</Button></FormRowActions>
          </form>
        </Dialog>}
        {(error || !data) && <div className="panel-message"><ResourceMessage error={error} retry={retry} connected={live.connected} /></div>}
        {customers && (customers.length > 0 ? <CustomerTable customers={customers} showDate onNameGuest={live.connected ? setGuest : undefined} mediaIndicator={customer =>
          <BookingMedia customer={customer} packages={packages.data?.packages ?? []} live={live} />} />
          : <div className="panel-message"><EmptyMessage>No customers match this search.</EmptyMessage></div>)}
      </Card>
      {guest && <GuestDetails guest={guest} live={live} close={() => setGuest(null)} />}
    </>
  )
}

interface Mutation {
  method: 'POST' | 'PUT' | 'PATCH'
  path: string
  data: object
}

function useSave(live: LiveData) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  async function save({ method, path, data }: Mutation, onSuccess: (customer: Customer) => void) {
    if (!live.connected || busy) return
    setBusy(true)
    setError('')
    try {
      const customer = await api<Customer>(path, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
        signal: AbortSignal.timeout(5000),
      })
      onSuccess(customer)
      live.refresh()
    } catch (error) {
      setError(error instanceof ApiError ? error.message : 'The hub did not confirm this change. Check the booking before trying again.')
      if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') {
        setConflict(true)
        live.refresh()
      }
    } finally {
      setBusy(false)
    }
  }
  return { save, busy, error, conflict }
}

function PaymentField({ value, supporting }: { value: PaymentStatus; supporting?: string }) {
  return <FormField label="Paid status" supporting={supporting}><Select name="paymentStatus" defaultValue={value}>
    {paymentStatuses.map(status => <option key={status} value={status}>{paymentLabels[status]}</option>)}
  </Select></FormField>
}

function BookingForm({
  live, packages, customer, defaultTime, groupLimit, onDone, onClose,
}: {
  live: LiveData; packages: Package[]; customer?: Customer; defaultTime: string; groupLimit?: number
  onDone: (customer: Customer) => void; onClose?: () => void
}) {
  const action = useSave(live)
  const [group, setGroup] = useState(false)
  const [name, setName] = useState(customer?.name ?? '')
  const [partyName, setPartyName] = useState<string | null>(null)
  const [jump, setJump] = useState(customer?.jumpType ?? 'tandem')
  const compatible = packages.filter(item => (!item.jumpType || item.jumpType === jump)
    && (jump === 'tandem' || !(item.photos || item.video || item.flyer)))
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const input: BookingInput = {
      name: String(fields.get('name')),
      phone: String(fields.get('phone')),
      jumpType: fields.get('jumpType') as BookingInput['jumpType'],
      scheduledLocal: String(fields.get('scheduledLocal')),
      packageId: String(fields.get('packageId')),
      paymentStatus: fields.get('paymentStatus') as PaymentStatus,
    }
    const mutation: Mutation = customer
      ? { method: 'PUT', path: `/api/customers/${customer.id}`, data: { ...input, version: customer.version } }
      : { method: 'POST', path: '/api/customers', data: { ...input, bookingType: fields.get('bookingType') as BookingType,
        ...(group ? { groupSize: Number(fields.get('groupSize')), groupName: String(fields.get('groupName') ?? '') } : {}) } }
    void action.save(mutation, onDone)
  }
  return <form className="editor-form" onSubmit={submit} aria-label={customer ? 'Edit booking' : 'New booking'} autoComplete="off">
    {action.error && <Notice role="alert" tone="error" icon="error">{action.error}</Notice>}
    <fieldset className="form-grid" disabled={!live.connected || action.busy || action.conflict}>
      <section className="booking-group"><h3>Customer and booking</h3>
      {!customer && <FormField label="Booking type"><Select name="bookingType" defaultValue="reservation">
        {bookingTypes.map(type => <option key={type} value={type}>{bookingLabels[type]}</option>)}
      </Select></FormField>}
      <TextField label="Name" name="name" required maxLength={120} value={name} onChange={event => setName(event.target.value)} />
      {!customer && <Choice kind="switch" label="Group booking" checked={group} onChange={event => setGroup(event.target.checked)} />}
      {!customer && group && <>
        <TextField label="Group size" name="groupSize" type="number" required min={2} max={groupLimit ?? 20} defaultValue={2} />
        <TextField label="Group name" name="groupName" maxLength={100}
          value={partyName ?? (name.trim() ? (name.trim().split(/\s+/u).at(-1) + ' party').slice(0, 100) : '')}
          onChange={event => setPartyName(event.target.value)}
          supporting="Other guests are added as placeholders. Their names can be entered later." />
      </>}
      <TextField label="Phone" name="phone" type="tel" required maxLength={32} defaultValue={customer?.phone} />
      </section>
      <section className="booking-group"><h3>Jump and arrival</h3>
      <FormField label="Jump type"><Select name="jumpType" value={jump} onChange={event => setJump(event.target.value as Customer['jumpType'])}>
        {jumpTypes.map(jump => <option key={jump} value={jump}>{jumpLabels[jump]}</option>)}
      </Select></FormField>
      <TextField label="Scheduled arrival (Denver time)" name="scheduledLocal" type="datetime-local" required
        defaultValue={customer ? denverLocal(customer.scheduledAt) : defaultTime} />
      <FormField label="Package"><Select key={jump} name="packageId" required defaultValue={jump === customer?.jumpType ? customer.packageId ?? '' : ''}>
        <option value="" disabled>Choose a package</option>
        {compatible.map(item => <option key={item.id} value={item.id}>{item.name} · {price(item.priceCents)}</option>)}
      </Select></FormField>
      <PaymentField value={customer?.paymentStatus ?? 'owes'} />
      </section>
    </fieldset>
    <div className="form-actions">
      <Button type="submit" disabled={!live.connected || action.busy || action.conflict}>
        {action.busy ? 'Saving…' : customer ? 'Save booking' : 'Create booking'}
      </Button>
      {onClose ? <Button type="button" variant="text" onClick={onClose} disabled={action.busy}>Close editor</Button>
        : <ButtonLink variant="text" href="#customers">Cancel</ButtonLink>}
    </div>
  </form>
}

export function NewBooking({ live, now }: { live: LiveData; now: string }) {
  const { data: groups } = useResource<GroupsIndex>('/api/groups', live)
  const { data, error, retry } = useResource<{ packages: Package[] }>('/api/packages', live)
  return <>
    <PageHeader title="New booking" back={<a className="text-link" href="#customers">Customers</a>} />
    <SectionCard>
      {error && data && <ResourceMessage error={error} retry={retry} connected={live.connected} />}
      {data ? <BookingForm live={live} packages={data.packages} defaultTime={denverLocal(now)} groupLimit={groups?.limit}
        onDone={customer => { window.location.hash = `customers/${customer.id}` }} />
        : <ResourceMessage error={error} retry={retry} connected={live.connected} />}
    </SectionCard>
  </>
}

function CheckInForm({ customer, live, onDone }: { customer: Customer; live: LiveData; onDone: (customer: Customer) => void }) {
  const action = useSave(live)
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const weight = String(fields.get('weight'))
    void action.save({
      method: 'PATCH', path: `/api/customers/${customer.id}/check-in`,
      data: { arrived: fields.has('arrived'), weightLb: weight === '' ? null : Number(weight),
        waiverSigned: fields.has('waiver'), paymentStatus: fields.get('paymentStatus'), version: customer.version },
    }, onDone)
  }
  return <form className="editor-form" onSubmit={submit} aria-label="Check-in checklist">
    {action.error && <Notice role="alert" tone="error" icon="error">{action.error}</Notice>}
    <fieldset className="check-in-fields" disabled={!live.connected || action.busy || action.conflict}>
      <Toolbar>
        <Choice kind="checkbox" label="Arrived" name="arrived" defaultChecked={customer.arrivalStatus === 'arrived'} />
        <Choice kind="checkbox" label="Waiver signed" name="waiver" defaultChecked={customer.waiverSigned} />
      </Toolbar>
      <FormRow>
        <TextField label="Measured weight (lb)" type="number" name="weight" min={weightBounds.min} max={weightBounds.max} step={1}
          defaultValue={customer.weightLb ?? ''} supporting={customer.weighedAt
            ? `Recorded ${appointmentFormat.format(new Date(customer.weighedAt))}` : 'No measurement recorded'} />
        <PaymentField value={customer.paymentStatus} supporting={customer.paymentStatus === 'owes'
          ? 'Once payment is received, select Paid and save to complete this step.' : undefined} />
      </FormRow>
      <div className="form-actions"><Button type="submit">{action.busy ? 'Saving…' : 'Save check-in'}</Button></div>
    </fieldset>
  </form>
}

function AuditItems({ before, after }: { before: ScheduleSummary | null; after: ScheduleSummary }) {
  const date = appointmentFormat.format(new Date(after.scheduledAt))
  const updates: string[] = []
  if (!before) return <span>Scheduled for {date} · {arrivalLabels[after.arrivalStatus]}</span>
  if (before.scheduledAt !== after.scheduledAt) {
    updates.push(`Arrival time: ${appointmentFormat.format(new Date(before.scheduledAt))} → ${date}`)
  }
  if (before.arrivalStatus !== after.arrivalStatus) updates.push(`Status: ${arrivalLabels[before.arrivalStatus]} → ${arrivalLabels[after.arrivalStatus]}`)
  if (before.weightRecorded !== after.weightRecorded) updates.push(after.weightRecorded ? 'Weight recorded' : 'Weight cleared')
  if (before.waiverSigned !== after.waiverSigned) updates.push(after.waiverSigned ? 'Waiver marked signed' : 'Waiver marked unsigned')
  if (before.paymentStatus !== after.paymentStatus) updates.push(`Paid status: ${paymentLabels[before.paymentStatus]} → ${paymentLabels[after.paymentStatus]}`)
  if (Object.hasOwn(before, 'packageId') && before.packageId !== after.packageId) updates.push('Package selection changed')
  if (!updates.length) return null
  return <span>{updates.join(' · ')}</span>
}

function History({ history }: { history: CustomerDetail['history'] }) {
  return <SectionCard aria-labelledby="history-title">
    <h2 id="history-title">Booking history</h2>
    {!history.length && <EmptyMessage>No recorded changes yet.</EmptyMessage>}
    <ol className="history-list">
      {history.map(event => <li key={event.id}>
        <strong>{historyLabels[event.action]}</strong>
        <span className="muted"><time dateTime={event.occurredAt}>{appointmentFormat.format(new Date(event.occurredAt))}</time> · {event.actorName}</span>
        <AuditItems before={event.before} after={event.after} />
      </li>)}
    </ol>
  </SectionCard>
}

function CancelBooking({ customer, live, onDone, onClose }: {
  customer: Customer; live: LiveData; onDone: (customer: Customer) => void; onClose: () => void
}) {
  const action = useSave(live)
  return <Dialog title="Cancel booking" busy={action.busy} onDismiss={onClose}>
    <div className="cancel-panel">
    <p>Cancel this booking? Its details and history will remain available.</p>
    {action.error && <Notice role="alert" tone="error" icon="error">{action.error}</Notice>}
    <div className="form-actions">
      <Button type="button" className="danger" disabled={!live.connected || action.busy || action.conflict}
        onClick={() => void action.save({ method: 'POST', path: `/api/customers/${customer.id}/cancel`,
          data: { version: customer.version } }, onDone)}>Confirm cancellation</Button>
      <Button type="button" className="secondary" data-initial-focus onClick={onClose} disabled={action.busy}>Keep booking</Button>
    </div>
  </div></Dialog>
}

export function BookingDetail({ id, live }: { id: string; live: LiveData }) {
  const { data, error, retry } = useResource<CustomerDetail>(`/api/customers/${encodeURIComponent(id)}`, live)
  const packages = useResource<{ packages: Package[] }>('/api/packages', live)
  const [mode, setMode] = useState<'check-in' | 'booking' | 'cancel'>('check-in')
  const [draftStart, setDraftStart] = useState<Customer | null>(null)
  const [saved, setSaved] = useState<Customer | null>(null)
  const [message, setMessage] = useState('')
  const [checkInKey, setCheckInKey] = useState(0)
  const [checkInStart, setCheckInStart] = useState<Customer | null>(null)
  const customer = saved && (!data || saved.version > data.customer.version) ? saved : data?.customer
  if (!customer) return <><a className="text-link" href="#customers">Customers</a>
    <ResourceMessage error={error} retry={retry} connected={live.connected} /></>
  const current = customer

  function openEditor(next: 'booking' | 'cancel') {
    setDraftStart(current)
    setMode(next)
  }

  function done(updated: Customer, confirmation: string) {
    setSaved(updated)
    setCheckInStart(null)
    setCheckInKey(key => key + 1)
    setMode('check-in')
    setDraftStart(null)
    setMessage(confirmation)
  }

  return <>
    <PageHeader title={customer.name} back={<a className="text-link" href="#customers">Customers</a>}
      actions={customer.arrivalStatus !== 'canceled' && <>
        <Button className="secondary" type="button" disabled={!live.connected || mode !== 'check-in'} onClick={() => openEditor('booking')}>Edit booking</Button>
        <Button className="secondary" type="button" disabled={!live.connected || mode !== 'check-in' || customer.hasActiveAssignment}
          onClick={() => openEditor('cancel')}>Cancel booking</Button>
      </>} />
    <AnimatedNotice show={Boolean(message)} tone="success" icon="check_circle" role="status">{message}</AnimatedNotice>
    {error && <ResourceMessage error={error} retry={retry} connected={live.connected} />}
    <div className="detail-grid">
      <div className="detail-column">
        <SectionCard>
          <h2>Booking details</h2>
          <CustomerState customer={customer} />
          <dl className="booking-details">
            <div><dt>Type</dt><dd>{bookingLabels[customer.bookingType]} · {jumpLabels[customer.jumpType]}</dd></div>
            <div><dt>Scheduled arrival</dt><dd><time dateTime={customer.scheduledAt}>{appointmentFormat.format(new Date(customer.scheduledAt))}</time></dd></div>
            <div><dt>Phone</dt><dd>{customer.phone}</dd></div>
            <div><dt>Package</dt><dd className="booking-package">
              <span>{customer.packageName ?? 'No package'}{customer.priceCents !== null && ` · ${price(customer.priceCents)}`}</span>
              <BookingMedia customer={customer} packages={packages.data?.packages ?? []} live={live} />
            </dd></div>
            <div><dt>Arrival</dt><dd>{arrivalLabels[customer.arrivalStatus]}</dd></div>
            <div><dt>Paid status</dt><dd>{paymentLabels[customer.paymentStatus]}</dd></div>
            {customer.arrivalStatus === 'canceled' && <>
              <div><dt>Measured weight</dt><dd>{customer.weightLb === null ? 'No measurement' : `${customer.weightLb} lb`}</dd>
                {customer.weighedAt && <dd><time dateTime={customer.weighedAt}>{appointmentFormat.format(new Date(customer.weighedAt))}</time></dd>}
              </div>
              <div><dt>Waiver</dt><dd>{customer.waiverSigned ? 'Signed' : 'Unsigned'}</dd></div>
            </>}
          </dl>
          {mode === 'cancel' && draftStart && customer.arrivalStatus !== 'canceled' && <CancelBooking customer={draftStart} live={live} onDone={value => done(value, 'Booking canceled.')}
            onClose={() => setMode('check-in')} />}
        </SectionCard>
        {mode === 'booking' && draftStart && customer.arrivalStatus !== 'canceled' && <SectionCard className="panel-enter">
          <h2>Edit or reschedule booking</h2>
          {packages.data ? <BookingForm live={live} packages={packages.data.packages} customer={draftStart} defaultTime=""
            onDone={value => done(value, value.scheduledAt === draftStart.scheduledAt ? 'Booking saved.' : 'Booking rescheduled.')}
            onClose={() => setMode('check-in')} />
            : <ResourceMessage error={packages.error} retry={packages.retry} connected={live.connected} />}
        </SectionCard>}
        {mode === 'check-in' && customer.arrivalStatus !== 'canceled' && <SectionCard>
          <h2>Check-in checklist</h2>
          <div onChange={() => { if (!checkInStart) setCheckInStart(current) }}>
            <CheckInForm key={checkInStart ? checkInKey + ':' + checkInStart.version : checkInKey + ':' + customer.version}
              customer={checkInStart ?? customer} live={live} onDone={value => done(value, 'Check-in saved.')} />
          </div>
          {checkInStart && customer.version !== checkInStart.version && <Notice icon="info">
            This booking changed on the hub. <Button type="button" className="secondary" onClick={() => { setCheckInStart(null); setCheckInKey(key => key + 1) }}>Load latest checklist</Button>
          </Notice>}
        </SectionCard>}
      </div>
      <div className="detail-column">
        <BookingGroups customer={customer} packages={packages.data?.packages ?? []} live={live}
          mediaIndicator={member => <BookingMedia customer={member} packages={packages.data?.packages ?? []} live={live} />} />
        <History history={data?.history ?? []} />
      </div>
    </div>
  </>
}
