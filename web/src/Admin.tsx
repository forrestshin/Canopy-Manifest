import { jumpLabels, jumpTypes } from '../../shared/src/customers.js'
import { groupSize } from '../../shared/src/groups.js'
import { DemoTools } from './DemoTools.js'
import { TurnaroundAdmin } from './Turnaround.js'
import { Appearance } from './Appearance.js'
import type { AppearanceSettings } from '../../shared/src/theme-palette.js'
import { formatPrice, parsePriceDollars } from '../../shared/src/money.js'
import { useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { FormField, AnimatedNotice, Button, Choice, EmptyMessage, FormRow, Input, PageHeader, SectionCard, Segmented, Select, TextField } from './ui/index.js'
import { durationBounds } from '../../shared/src/manifest.js'
import { availabilityValues, restrictionKinds } from '../../shared/src/workload.js'
import type { AdminSettings, AdminView, Restriction, RestrictionKind, RosterMember } from '../../shared/src/workload.js'
import { api, ApiError, useResource } from './data.js'
import type { LiveData } from './data.js'
import { ResourceMessage } from './Operations.js'
import { availabilityLabels, restrictionLabels } from './Workload.js'

const clock = (fields: FormData, name: string) => String(fields.get(name) ?? '')
const number = (fields: FormData, name: string) => Number(fields.get(name))
const admin = '/api/admin'

interface EditorProps {
  controls: AdminControls
  label: string
  save: (fields: FormData) => Promise<boolean>
  children: ReactNode
  submit?: string
}

interface AdminControls {
  disabled: boolean
  write: (path: string, input: object, method?: 'POST' | 'PATCH') => Promise<boolean>
}

function Editor({ controls, label, save, children, submit = 'Save changes' }: EditorProps) {
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    if (controls.disabled) return
    const saved = await save(new FormData(form))
    if (saved && submit.startsWith('Add')) form.reset()
  }
  return <form className="admin-editor" aria-label={label} onSubmit={event => void onSubmit(event)}>
    <fieldset className="admin-fields" disabled={controls.disabled}>
      {children}
      <div className="admin-save-bar"><Button type="submit">{submit}</Button></div>
    </fieldset>
  </form>
}

function Numeric({ label, name, value, min, max }: {
  label: string; name: string; value?: number; min: number; max: number
}) {
  return <FormField label={label}>
    <Input name={name} type="number" defaultValue={value} min={min} max={max} step={1} required />
  </FormField>
}

function Settings({ settings, controls }: { settings: AdminSettings; controls: AdminControls }) {
  return <Editor controls={controls} label="Operating settings" submit="Save settings" save={fields => controls.write(`${admin}/settings`, {
    version: settings.version, overweightLimitLb: number(fields, 'overweight'),
    durationMinutes: number(fields, 'duration'), operatingDayStart: clock(fields, 'start'), minimumSamples: number(fields, 'samples'), groupSizeLimit: number(fields, 'groupSize'),
  })}>
    <FormRow>
      <Numeric label="Overweight limit (lb)" name="overweight" min={40} max={500} value={settings.overweightLimitLb} />
      <Numeric label="Load duration window (min)" name="duration" min={durationBounds.min} max={durationBounds.max} value={settings.durationMinutes} />
      <FormField label="Operating day start (Denver)">
        <Input name="start" type="time" defaultValue={settings.operatingDayStart} required />
      </FormField>
      <Numeric label="Group size limit" name="groupSize" min={groupSize.min} max={groupSize.max} value={settings.groupSizeLimit} />
      <Numeric label="Turnaround minimum samples" name="samples" min={1} max={100} value={settings.minimumSamples} />
    </FormRow>
  </Editor>
}

function PackageEditor({ item, controls }: { item?: AdminView['packages'][number]; controls: AdminControls }) {
  const [priceError, setPriceError] = useState('')
  return <Editor controls={controls} label={item ? `Edit package ${item.name}` : 'Add package'}
    submit={item ? 'Save package' : 'Add package'} save={fields => {
      const priceCents = parsePriceDollars(clock(fields, 'price'))
      if (priceCents === null) {
        setPriceError('Enter a price from $0.00 to $1,000,000.00 with up to two decimal places.')
        return Promise.resolve(false)
      }
      return controls.write(`${admin}/packages${item ? `/${item.id}` : ''}`,
        { name: clock(fields, 'name'), priceCents, jumpType: clock(fields, 'jumpType') || null, photos: fields.has('photos'), video: fields.has('video'), flyer: fields.has('flyer'), ...(item ? { version: item.version } : {}) }, item ? 'PATCH' : 'POST')
    }}>
    <FormField label="Package name">
      <Input name="name" maxLength={100} required defaultValue={item?.name} />
    </FormField>
    <TextField label="Price (USD)" name="price" inputMode="decimal" required defaultValue={item ? formatPrice(item.priceCents) : ''}
      error={priceError || undefined} onInput={() => setPriceError('')} />
    <FormField label="Package jump type"><Select name="jumpType" defaultValue={item?.jumpType ?? ''}>
      <option value="">Any jump type</option>
      {jumpTypes.map(jump => <option key={jump} value={jump}>{jumpLabels[jump]}</option>)}
    </Select></FormField>
    <Choice kind="checkbox" label="Photos included" name="photos" defaultChecked={item?.photos} />
    <Choice kind="checkbox" label="Video included" name="video" defaultChecked={item?.video} />
    <Choice kind="checkbox" label="Media flyer included" name="flyer" defaultChecked={item?.flyer} />
  </Editor>
}

function StaffEditor({ person, controls }: { person?: RosterMember; controls: AdminControls }) {
  const [instructor, setInstructor] = useState(person?.instructor ?? false)
  return <Editor controls={controls} label={person ? `Edit ${person.name}` : 'Add staff member'}
    submit={person ? 'Save staff member' : 'Add staff member'} save={async fields => {
      const saved = await controls.write(`${admin}/staff${person ? `/${person.id}` : ''}`, {
        name: clock(fields, 'name'), instructor, media: fields.has('media'),
        availability: clock(fields, 'availability'), tier: instructor ? number(fields, 'tier') : null,
        ...(person ? { version: person.version } : {}),
      }, person ? 'PATCH' : 'POST')
      if (saved && !person) setInstructor(false)
      return saved
    }}>
    <FormField label="Staff name">
      <Input name="name" required maxLength={100} defaultValue={person?.name} />
    </FormField>
    <FormField label="Availability">
      <Select name="availability" defaultValue={person?.availability ?? 'available'}>
      {availabilityValues.map(value => <option key={value} value={value}>{availabilityLabels[value]}</option>)}
    </Select>
    </FormField>
    <Choice kind="checkbox" label="Instructor" checked={instructor} onChange={event => setInstructor(event.target.checked)} />
    <Choice kind="checkbox" label="Media flyer" name="media" defaultChecked={person?.media} />
    {instructor && <Segmented label="Priority tier" name="tier" defaultValue={String(person?.tier ?? 3)}
      options={[{ value: '1', label: 'Tier 1' }, { value: '2', label: 'Tier 2' }, { value: '3', label: 'Tier 3 · Opt-in' }]} />}
  </Editor>
}

function RestrictionEditor({ staff, restriction, controls }: { staff: RosterMember; restriction?: Restriction; controls: AdminControls }) {
  const [kind, setKind] = useState<RestrictionKind>(restriction?.kind ?? 'max_passenger_weight')
  return <Editor controls={controls} label={restriction ? `Edit ${restrictionLabels[restriction.kind]}` : 'Add restriction'}
    submit={restriction ? 'Save restriction' : 'Add restriction'} save={async fields => {
      const saved = await controls.write(restriction ? `${admin}/restrictions/${restriction.id}` : `${admin}/staff/${staff.id}/restrictions`, {
        kind, limitLb: kind === 'max_passenger_weight' ? number(fields, 'limit') : null,
        note: kind === 'operational_note' ? clock(fields, 'note') : null, active: fields.has('active'),
        ...(restriction ? { staffId: staff.id, version: restriction.version } : {}),
      }, restriction ? 'PATCH' : 'POST')
      if (saved && !restriction) setKind('max_passenger_weight')
      return saved
    }}>
    <FormField label="Restriction type">
      <Select value={kind} onChange={event => setKind(event.target.value as RestrictionKind)}>
        {restrictionKinds.map(value => <option value={value} key={value}>{restrictionLabels[value]}</option>)}
      </Select>
    </FormField>
    {kind === 'max_passenger_weight' && <Numeric label="Passenger limit (lb)" name="limit" min={40} max={500} value={restriction?.limitLb ?? undefined} />}
    {kind === 'operational_note' && <FormField label="Operational note">
      <Input name="note" maxLength={140} required defaultValue={restriction?.note ?? ''} />
    </FormField>}
    <Choice kind="switch" label="Active" name="active" defaultChecked={restriction?.active ?? true} />
  </Editor>
}

export function Admin({ live, appearance }: { live: LiveData; appearance?: AppearanceSettings }) {
  const { data, retry, error: loadError } = useResource<AdminView>(admin, live)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const pending = useRef(false)
  const notice = useRef<HTMLDivElement>(null)
  const controls: AdminControls = {
    disabled: !live.connected || busy,
    async write(path, input, method = 'PATCH') {
      if (!live.connected || pending.current) return false
      setError('')
      setSaved(false)
      pending.current = true
      setBusy(true)
      try {
        await api(path, { method, body: JSON.stringify(input), headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(5000) })
        setSaved(true)
        return true
      } catch (failure) {
        setError(failure instanceof ApiError ? failure.message : 'The hub did not confirm the change. Refresh before trying again.')
        requestAnimationFrame(() => notice.current?.focus())
        return false
      } finally {
        pending.current = false
        setBusy(false)
        live.refresh()
      }
    },
  }
  return <>
    <PageHeader title="Admin" />
    <p className="muted">Demo limits are fictional, configurable examples. Seat counts are for scheduling.</p>
    <div ref={notice} tabIndex={-1} className="admin-notices">
      <AnimatedNotice show={Boolean(error)} tone="error" icon="error" role="alert">{error}</AnimatedNotice>
      <AnimatedNotice show={saved} tone="success" icon="check_circle" role="status">Admin changes saved.</AnimatedNotice>
    </div>
    {(loadError || !data) && <ResourceMessage error={loadError} retry={retry} connected={live.connected} />}
    {data && <div className="admin-layout">
      <div className="admin-stack">
        {data.demoTools && <DemoTools live={live} />}
        {appearance && <Appearance current={appearance} live={live} />}
        <SectionCard aria-labelledby="admin-settings"><h2 id="admin-settings">Operating settings</h2>
          <Settings key={data.settings.version} settings={data.settings} controls={controls} />
          <p className="muted">The turnaround sample count controls when the hub uses recorded durations.</p>
        </SectionCard>
        <SectionCard aria-labelledby="admin-aircraft"><h2 id="admin-aircraft">Aircraft seating</h2>
          {data.aircraft.map(item => <Editor key={`${item.id}:${item.version}`} controls={controls} label={item.name} submit="Save capacity"
            save={fields => controls.write(`${admin}/aircraft/${item.id}`, { version: item.version, capacity: number(fields, 'capacity') })}>
            <Numeric label={`${item.name} seat capacity`} name="capacity" min={1} max={100} value={item.capacity} />
          </Editor>)}
          {!data.aircraft.length && <EmptyMessage>No aircraft configured.</EmptyMessage>}
        </SectionCard>
        <TurnaroundAdmin live={live} />
        <SectionCard aria-labelledby="admin-packages"><h2 id="admin-packages">Packages</h2>
          <p className="muted">Package prices are display data.</p>
          {data.packages.map(item => <PackageEditor key={`${item.id}:${item.version}`} item={item} controls={controls} />)}
          <details className="admin-details"><summary>Add a package</summary><PackageEditor controls={controls} /></details>
        </SectionCard>
      </div>
      <SectionCard aria-labelledby="admin-roster"><h2 id="admin-roster">Staff roster</h2>
        <p className="muted">Instructor restrictions are operational only. Leave out customer information, injury diagnoses, and medical details.</p>
        {data.staff.map(person => <details className="admin-details" key={person.id}>
          <summary>{person.name} <span className="muted">{person.instructor ? ` · Tier ${person.tier ?? 3}` : ''} · {availabilityLabels[person.availability]}</span></summary>
          <StaffEditor key={person.version} person={person} controls={controls} />
          {person.instructor && <div className="admin-restrictions">
            <h3>Operational restrictions</h3>
            {data.restrictions.filter(rule => rule.staffId === person.id).map(rule =>
              <RestrictionEditor key={`${rule.id}:${rule.version}`} staff={person} restriction={rule} controls={controls} />)}
            <details className="admin-details"><summary>Add an operational restriction</summary><RestrictionEditor staff={person} controls={controls} /></details>
          </div>}
        </details>)}
        <details className="admin-details"><summary>Add a staff member</summary><StaffEditor controls={controls} /></details>
      </SectionCard>
    </div>}
  </>
}
