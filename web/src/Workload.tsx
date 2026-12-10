import { plural } from '../../shared/src/plural.js'
import { FormField, Badge, EmptyMessage, Icon, Meter, RollingValue, Select } from './ui/index.js'
import type { Availability, RankExplanation, Restriction, Workload as Instructor, WorkloadView } from '../../shared/src/workload.js'
import { availabilityValues } from '../../shared/src/workload.js'
import { useResource } from './data.js'
import type { LiveData } from './data.js'
import type { ManifestInteraction } from './manifest-interaction.js'
import { useFeedback } from './motion.js'
import { ResourceMessage } from './Operations.js'

export const availabilityLabels: Record<Availability | 'assigned', string> = {
  available: 'Available', on_break: 'On break', unavailable: 'Unavailable', assigned: 'Assigned',
}
export const restrictionLabels = {
  max_passenger_weight: 'Maximum passenger weight', no_back_to_back: 'No back-to-back loads', operational_note: 'Operational note',
} as const

export function restrictionText(rule: Restriction) {
  if (rule.kind === 'max_passenger_weight') return `Maximum passenger weight · ${rule.limitLb} lb`
  if (rule.kind === 'operational_note') return `Operational note · ${rule.note}`
  return 'No back-to-back loads'
}

export function elapsed(from: string | null, now: string) {
  if (!from) return 'No recorded jump'
  const minutes = Math.max(0, Math.floor((Date.parse(now) - Date.parse(from)) / 60000))
  if (minutes === 0) return 'Under 1 min'
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m`
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

function WorkloadFlag({ active }: { active: boolean }) {
  const marker = useFeedback<HTMLSpanElement>(active, 'warning')
  return <span ref={marker}>{active && <Badge icon="warning" tone="warning">Open flag</Badge>}</span>
}

export function useWorkload(live: LiveData, now: string) {
  const timed = { ...live, revision: `${live.revision}:${now.slice(0, 16)}` }
  return useResource<WorkloadView>('/api/workload', timed)
}

export function InstructorStatus({ status }: { status: Instructor['status'] }) {
  return <Badge icon={status === 'available' ? 'check' : status === 'assigned' ? 'airplanemode_active'
    : status === 'on_break' ? 'pause' : 'close'} tone={status === 'available' ? 'good' : status === 'unavailable' ? 'warning' : 'neutral'}>
    {availabilityLabels[status]}
  </Badge>
}

export function InstructorRank({ detail }: { detail?: RankExplanation }) {
  if (!detail) return null
  return <div>
    <p className="muted">{detail.rank === null ? 'Not ranked' : `Suggestion #${detail.rank}`} · {detail.reason}</p>
    {detail.warnings.map(warning => <p className="rank-warning" key={warning}><Icon name="warning" /> {warning}</p>)}
  </div>
}

export function InstructorStats({ person, asOf }: { person: Instructor; asOf: string }) {
  return <dl className="workload-stats">
    <div><dt>Completed</dt><dd><RollingValue value={person.completedCount} /> {plural(person.completedCount, 'jump')} · <RollingValue value={person.completedLb} /> lb</dd></div>
    <div><dt>Average</dt><dd><RollingValue value={Number(person.averageLb.toFixed(1))} /> lb</dd></div>
    <div><dt>Since last jump</dt><dd><RollingValue value={elapsed(person.lastCompletedAt, asOf)} /></dd></div>
    <div className="workload-committed"><dt>Committed</dt><dd><RollingValue value={person.committedCount} /> {plural(person.committedCount, 'jump')} · <RollingValue value={person.committedLb} /> lb</dd></div>
  </dl>
}

export function WorkloadPanel({ live, action, now }: {
  live: LiveData; action: ManifestInteraction; now: string
}) {
  const { data, error, retry } = useWorkload(live, now)
  const maximum = Math.max(1, ...(data?.instructors ?? []).map(person => person.completedLb + person.committedLb))
  const flaggedStaff = new Set(data?.openFlags.map(flag => flag.staffId))
  return <aside className="workload-panel hub-card" aria-labelledby="workload-title">
    <header className="section-heading"><h2 id="workload-title" tabIndex={-1}><Icon name="groups" /> Instructor workload</h2></header>
    {(error || !data) && <ResourceMessage error={error} retry={retry} connected={live.connected} />}
    {data && (data.instructors.length ? <ul className="workload-list">
      {data.instructors.map(person => <li key={person.id} className="workload-row">
        <section tabIndex={0} aria-labelledby={`workload-${person.id}`}>
          <div className="workload-row-title">
            <h3 id={`workload-${person.id}`}>{person.name}</h3>
            <InstructorStatus status={person.status} />
          </div>
          <WorkloadFlag active={flaggedStaff.has(person.id)} />
          <p className="muted">Tier {person.tier}{person.tier === 3 ? ' · Opt-in' : ''}</p>
          <InstructorRank detail={data.rankDetails?.find(entry => entry.id === person.id)} />
          <InstructorStats person={person} asOf={data.asOf} />
          <Meter label="Completed and committed passenger weight relative to the highest today"
            value={person.completedLb + person.committedLb} max={maximum} />
          <div className="workload-detail">
            <p><strong>Recent passenger weights today</strong> {person.recentWeights.length
              ? person.recentWeights.map(weight => `${weight} lb`).join(', ') : 'None recorded'}</p>
            <p><strong>Operational restrictions</strong></p>
            {person.restrictions.length ? <ul>{person.restrictions.map(rule => <li key={rule.id}>{restrictionText(rule)}</li>)}</ul> : <p>None active</p>}
            <FormField label="Set availability">
              <Select value={person.availability} disabled={!action.enabled} onChange={event => {
                void action.write(`/api/admin/staff/${person.id}/availability`, { availability: event.target.value, version: person.version },
                  { method: 'PATCH', success: 'Availability updated.' })
              }}>{availabilityValues.map(value => <option key={value} value={value}>{availabilityLabels[value]}</option>)}</Select>
            </FormField>
          </div>
        </section>
      </li>)}
    </ul> : <EmptyMessage>No instructors in the roster.</EmptyMessage>)}
  </aside>
}
