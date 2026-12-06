import { AnimatedNotice, Button, ButtonLink, Dialog, EmptyMessage, Input, Notice, Select } from '../../shared/src/ui.js'
import { useId, useState } from 'react'
import type { FormEvent } from 'react'
import { bookingTypes, jumpLabels, jumpTypes, paymentStatuses, weightBounds } from '../../shared/src/customers.js'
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
  created: 'Booking created', booking_updated: 'Booking edited', rescheduled: 'Booking rescheduled',
  check_in_updated: 'Check-in updated', canceled: 'Booking canceled',
}
const paymentLabels = { paid: 'Paid', owes: 'Owes' } as const

export function Customers({ live }: { live: LiveData }) {
  const [filter, setFilter] = useState('')
  const { data, error, retry } = useResource<{ customers: Customer[] }>(`/api/customers${filter}`, live)
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const query = new URLSearchParams()
    for (const field of ['name', 'date']) {
      const value = String(fields.get(field) ?? '').trim()
      if (value) query.set(field, value)
    }
    setFilter(query.size > 0 ? `?${query}` : '')
  }
  return (
    <>
      <div className="page-heading">
        <h1>Customers</h1>
        {live.connected && <ButtonLink icon="add" href="#customers/new">New booking</ButtonLink>}
      </div>
      <section className="hub-card panel">
        <form className="search-form" onSubmit={search} onReset={() => setFilter('')} aria-label="Find customers" autoComplete="off">
          <label>Search by name<Input type="search" name="name" maxLength={120} placeholder="Customer name" /></label>
          <label>Scheduled date<Input type="date" name="date" /></label>
          <Button type="submit" icon="search" disabled={!live.connected}>Search</Button>
          <Button type="reset" className="secondary" disabled={!live.connected}>Clear</Button>
        </form>
        {(error || !data) && <div className="panel-message"><ResourceMessage error={error} retry={retry} connected={live.connected} /></div>}
        {data && (data.customers.length > 0 ? <CustomerTable customers={data.customers} showDate />
          : <div className="panel-message"><EmptyMessage>No customers match this search.</EmptyMessage></div>)}
      </section>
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

function PaymentField({ value }: { value: PaymentStatus }) {
  const label = useId()
  return <label><span id={label}>Paid status</span><Select name="paymentStatus" defaultValue={value} aria-labelledby={label}>
    {paymentStatuses.map(status => <option key={status} value={status}>{paymentLabels[status]}</option>)}
  </Select></label>
}

function BookingForm({
  live, packages, customer, defaultTime, onDone, onClose,
}: {
  live: LiveData; packages: Package[]; customer?: Customer; defaultTime: string
  onDone: (customer: Customer) => void; onClose?: () => void
}) {
  const action = useSave(live)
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
      : { method: 'POST', path: '/api/customers', data: { ...input, bookingType: fields.get('bookingType') as BookingType } }
    void action.save(mutation, onDone)
  }
  return <form className="editor-form" onSubmit={submit} aria-label={customer ? 'Edit booking' : 'New booking'} autoComplete="off">
    {action.error && <Notice role="alert" tone="error" icon="error">{action.error}</Notice>}
    <fieldset className="form-grid" disabled={!live.connected || action.busy || action.conflict}>
      {!customer && <label><span id="booking-type-label">Booking type</span><Select name="bookingType" defaultValue="reservation" aria-labelledby="booking-type-label">
        {bookingTypes.map(type => <option key={type} value={type}>{bookingLabels[type]}</option>)}
      </Select></label>}
      <label>Name<Input name="name" required maxLength={120} defaultValue={customer?.name} /></label>
      <label>Phone<Input name="phone" type="tel" required maxLength={32} defaultValue={customer?.phone} /></label>
      <label><span id="jump-type-label">Jump type</span><Select name="jumpType" defaultValue={customer?.jumpType ?? 'tandem'} aria-labelledby="jump-type-label">
        {jumpTypes.map(jump => <option key={jump} value={jump}>{jumpLabels[jump]}</option>)}
      </Select></label>
      <label>Scheduled arrival (Denver time)<Input name="scheduledLocal" type="datetime-local" required
        defaultValue={customer ? denverLocal(customer.scheduledAt) : defaultTime} /></label>
      <label><span id="package-label">Package</span><Select name="packageId" required defaultValue={customer?.packageId ?? ''} aria-labelledby="package-label">
        <option value="" disabled>Choose a package</option>
        {packages.map(item => <option key={item.id} value={item.id}>{item.name} · {price(item.priceCents)}</option>)}
      </Select></label>
      <PaymentField value={customer?.paymentStatus ?? 'owes'} />
      <div className="form-actions"><Button type="submit">{action.busy ? 'Saving…' : customer ? 'Save booking' : 'Create booking'}</Button></div>
    </fieldset>
    {onClose && <Button type="button" className="secondary" onClick={onClose} disabled={action.busy}>Close editor</Button>}
  </form>
}

export function NewBooking({ live, now }: { live: LiveData; now: string }) {
  const { data, error, retry } = useResource<{ packages: Package[] }>('/api/packages', live)
  return <>
    <div className="page-heading"><div><a className="text-link" href="#customers">Customers</a><h1>New booking</h1></div></div>
    <section className="hub-card editor-panel">
      {error && data && <ResourceMessage error={error} retry={retry} connected={live.connected} />}
      {data ? <BookingForm live={live} packages={data.packages} defaultTime={denverLocal(now)}
        onDone={customer => { window.location.hash = `customers/${customer.id}` }} />
        : <ResourceMessage error={error} retry={retry} connected={live.connected} />}
    </section>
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
    <fieldset className="form-grid" disabled={!live.connected || action.busy || action.conflict}>
      <label className="check-field"><Input type="checkbox" name="arrived" defaultChecked={customer.arrivalStatus === 'arrived'} /> Arrived</label>
      <label className="check-field"><Input type="checkbox" name="waiver" defaultChecked={customer.waiverSigned} /> Waiver signed</label>
      <label><span id="weight-label">Measured weight (lb)</span><Input type="number" name="weight" min={weightBounds.min} max={weightBounds.max} step={1}
        defaultValue={customer.weightLb ?? ''} aria-labelledby="weight-label" aria-describedby="measured-at" />
        <span className="muted" id="measured-at">{customer.weighedAt ? `Recorded ${appointmentFormat.format(new Date(customer.weighedAt))}` : 'No measurement recorded'}</span>
      </label>
      <PaymentField value={customer.paymentStatus} />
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
  if (!updates.length) return null
  return <span>{updates.join(' · ')}</span>
}

function History({ history }: { history: CustomerDetail['history'] }) {
  return <section className="hub-card editor-panel" aria-labelledby="history-title">
    <h2 id="history-title">Booking history</h2>
    {!history.length && <EmptyMessage>No recorded changes yet.</EmptyMessage>}
    <ol className="history-list">
      {history.map(event => <li key={event.id}>
        <strong>{historyLabels[event.action]}</strong>
        <span className="muted"><time dateTime={event.occurredAt}>{appointmentFormat.format(new Date(event.occurredAt))}</time> · {event.actorName}</span>
        <AuditItems before={event.before} after={event.after} />
      </li>)}
    </ol>
  </section>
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
    <div className="page-heading">
      <div><a className="text-link" href="#customers">Customers</a><h1>{customer.name}</h1></div>
      {customer.arrivalStatus !== 'canceled' && <div className="form-actions">
        <Button className="secondary" type="button" disabled={!live.connected || mode !== 'check-in'} onClick={() => openEditor('booking')}>Edit booking</Button>
        <Button className="secondary" type="button" disabled={!live.connected || mode !== 'check-in' || customer.hasActiveAssignment}
          onClick={() => openEditor('cancel')}>Cancel booking</Button>
      </div>}
    </div>
    <AnimatedNotice show={Boolean(message)} tone="success" icon="check_circle" role="status">{message}</AnimatedNotice>
    {error && <ResourceMessage error={error} retry={retry} connected={live.connected} />}
    <div className="detail-grid">
      <div className="detail-column">
        <section className="hub-card editor-panel">
          <h2>Booking details</h2>
          <CustomerState customer={customer} />
          <dl className="booking-details">
            <div><dt>Type</dt><dd>{bookingLabels[customer.bookingType]} · {jumpLabels[customer.jumpType]}</dd></div>
            <div><dt>Scheduled arrival</dt><dd><time dateTime={customer.scheduledAt}>{appointmentFormat.format(new Date(customer.scheduledAt))}</time></dd></div>
            <div><dt>Phone</dt><dd>{customer.phone}</dd></div>
            <div><dt>Package</dt><dd>{customer.packageName ?? 'No package'}{customer.priceCents !== null && ` · ${price(customer.priceCents)}`}</dd></div>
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
        </section>
        {mode === 'booking' && draftStart && customer.arrivalStatus !== 'canceled' && <section className="hub-card editor-panel panel-enter">
          <h2>Edit or reschedule booking</h2>
          {packages.data ? <BookingForm live={live} packages={packages.data.packages} customer={draftStart} defaultTime=""
            onDone={value => done(value, value.scheduledAt === draftStart.scheduledAt ? 'Booking saved.' : 'Booking rescheduled.')}
            onClose={() => setMode('check-in')} />
            : <ResourceMessage error={packages.error} retry={packages.retry} connected={live.connected} />}
        </section>}
        {mode === 'check-in' && customer.arrivalStatus !== 'canceled' && <section className="hub-card editor-panel">
          <h2>Check-in checklist</h2>
          <div onChange={() => { if (!checkInStart) setCheckInStart(current) }}>
            <CheckInForm key={checkInStart ? checkInKey + ':' + checkInStart.version : checkInKey + ':' + customer.version}
              customer={checkInStart ?? customer} live={live} onDone={value => done(value, 'Check-in saved.')} />
          </div>
          {checkInStart && customer.version !== checkInStart.version && <Notice icon="info">
            This booking changed on the hub. <Button type="button" className="secondary" onClick={() => { setCheckInStart(null); setCheckInKey(key => key + 1) }}>Load latest checklist</Button>
          </Notice>}
        </section>}
      </div>
      <History history={data?.history ?? []} />
    </div>
  </>
}
