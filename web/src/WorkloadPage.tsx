import { plural } from '../../shared/src/plural.js'
import { useId, useState } from 'react'
import { workloadShares, workloadSummary } from '../../shared/src/workload.js'
import { chartColorCount } from '../../shared/src/theme-palette.js'
import type { Workload, WorkloadMetric, WorkloadPeriod, WorkloadView } from '../../shared/src/workload.js'
import { ResourceMessage } from './Operations.js'
import { InstructorRank, InstructorStats, InstructorStatus, restrictionText, useWorkload } from './Workload.js'
import type { LiveData } from './data.js'
import { useChartBar, useChartSlice } from './motion.js'
import { Badge, Button, Card, DataTable, EmptyMessage, PageHeader, RollingValue, Segmented } from './ui/index.js'

const numbers = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
const percentages = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 })
const periods = [{ label: 'Completed', value: 'completed' }, { label: 'Committed', value: 'committed' }]
const metrics = [{ label: 'Jumps', value: 'jumps' }, { label: 'Passenger weight', value: 'weight' }]

function chartInk(index: number, band: 'dark' | 'light') {
  return `var(--chart-${band}-${index % chartColorCount})`
}

function ChartToggle({ table, onToggle, label }: { table: boolean; onToggle: () => void; label: string }) {
  const action = table ? 'Show chart' : 'Show table'
  return <Button type="button" variant="outlined" onClick={onToggle} aria-label={`${action} for ${label}`}>{action}</Button>
}

function Slice({ color, start, share, label, onFocus }: {
  color: string; start: number; share: number; label: string; onFocus: (active: boolean) => void
}) {
  const gap = Math.min(.008, share * .32)
  const length = share - gap
  const offset = -(start + gap / 2)
  const ref = useChartSlice(length, offset)
  return <circle ref={ref} className="chart-slice" cx="50" cy="50" r="40" pathLength="1"
    fill="none" stroke={color} strokeWidth="16" strokeDasharray={`${length} 1`} strokeDashoffset={offset}
    transform="rotate(-90 50 50)" tabIndex={0} role="img" aria-label={label}
    onFocus={() => onFocus(true)} onBlur={() => onFocus(false)}>
    <title>{label}</title>
  </circle>
}

function ShareChart({ instructors }: { instructors: Workload[] }) {
  const [metric, setMetric] = useState<WorkloadMetric>('jumps')
  const [period, setPeriod] = useState<WorkloadPeriod>('completed')
  const [table, setTable] = useState(false)
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const { rows, total } = workloadShares(instructors, period, metric)
  const title = period === 'completed' ? 'Completed' : 'Committed'
  const unit = metric === 'jumps' ? 'jumps' : 'lb'
  const formatValue = (value: number) => `${numbers.format(value)} ${unit === 'jumps' ? plural(value, 'jump') : unit}`
  const focusSummary = `${title} total · ${formatValue(total)}`
  let start = 0
  let drawn = 0
  const slices = rows.map((row, index) => {
    const color = chartInk(index, drawn % 2 ? 'light' : 'dark')
    const slice = { ...row, start, color, label: `${row.name}, ${formatValue(row.value)}, ${percentages.format(row.share)}` }
    start += row.share
    if (row.share > 0) drawn++
    return slice
  })
  const focused = slices.find(slice => slice.id === focusedId && slice.share > 0)

  return <Card variant="outlined" className="workload-card" aria-labelledby="share-title">
    <div className="workload-heading"><h2 id="share-title">Share of the day</h2>
      <ChartToggle table={table} label="share of the day" onToggle={() => setTable(!table)} />
    </div>
    <div className="workload-chart-options">
      <Segmented label="Share period" name="workload-period" value={period} options={periods}
        onChange={value => setPeriod(value as WorkloadPeriod)} />
      <Segmented label="Share metric" name="workload-metric" value={metric} options={metrics}
        onChange={value => setMetric(value as WorkloadMetric)} />
    </div>
    {table ? <DataTable aria-label="Share of the day data">
      <thead><tr><th scope="col">Instructor</th><th scope="col">{title} {metric === 'jumps' ? 'jumps' : 'weight (lb)'}</th><th scope="col">Share</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}><th scope="row">{row.name}</th><td>{row.value}</td><td>{percentages.format(row.share)}</td></tr>)}</tbody>
      <tfoot><tr><th scope="row">Total</th><td>{total}</td><td>{total ? '100%' : '0%'}</td></tr></tfoot>
    </DataTable> : <figure className="workload-share">
      <div className="workload-donut">
        <span className="sr-only" role="img" aria-label={`Donut chart. ${focusSummary}. Instructor values and shares follow.`} />
        <svg viewBox="0 0 100 100" role="group" aria-label="Instructor slices">
          {!total && <circle cx="50" cy="50" r="40" fill="none" stroke="var(--outline)" strokeWidth="1" aria-hidden="true" />}
          {slices.filter(slice => slice.share > 0).map(slice => <Slice key={slice.id} {...slice}
            onFocus={active => setFocusedId(active ? slice.id : null)} />)}
        </svg>
        <div className="workload-donut-total" aria-hidden="true"><RollingValue value={numbers.format(total)} /><span>{unit}</span></div>
      </div>
      <ul className="workload-legend" aria-label="Instructor shares">
        {slices.map(slice => <li key={slice.id}>
          <span className="chart-swatch" style={{ color: slice.color }} aria-hidden="true" />
          <span>{slice.name}</span><strong>{formatValue(slice.value)} · {percentages.format(slice.share)}</strong>
        </li>)}
      </ul>
      <figcaption>{focused?.label ?? (total ? focusSummary : `No ${period} jumps to show.`)}</figcaption>
    </figure>}
  </Card>
}

function WeightBar({ value, max, color, label, striped = false }: {
  value: number; max: number; color: string; label: string; striped?: boolean
}) {
  const pattern = useId()
  const fraction = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0
  const bar = useChartBar(fraction)
  return <svg className="workload-bar" viewBox="0 0 100 8" preserveAspectRatio="none"
    role="img" tabIndex={0} aria-label={label}>
    <title>{label}</title>
    {striped && <defs><pattern id={pattern} width="4" height="4" patternUnits="userSpaceOnUse">
      <rect width="4" height="4" fill={color} />
      <path d="M-1 1L1 -1M0 4L4 0M3 5L5 3" stroke="var(--surface-container-lowest)" strokeWidth=".65" />
    </pattern></defs>}
    <rect className="workload-bar-track" x=".5" y=".5" width="99" height="7" rx="2" />
    <rect ref={bar} className="workload-bar-fill" x="0" y="0" width="100" height="8" rx="2"
      style={{ scale: `${fraction} 1` }} fill={striped ? `url(#${pattern})` : color} />
  </svg>
}

function ComparisonChart({ instructors }: { instructors: Workload[] }) {
  const [table, setTable] = useState(false)
  const maximum = Math.max(0, ...instructors.map(person => Math.max(person.completedLb, person.committedLb)))
  return <Card variant="outlined" className="workload-card" aria-labelledby="comparison-title">
    <div className="workload-heading"><h2 id="comparison-title">Passenger weight comparison</h2>
      <ChartToggle table={table} label="passenger weight comparison" onToggle={() => setTable(!table)} />
    </div>
    {table ? <DataTable aria-label="Passenger weight comparison data">
      <thead><tr><th scope="col">Instructor</th><th scope="col">Completed (lb)</th><th scope="col">Committed (lb)</th></tr></thead>
      <tbody>{instructors.map(person => <tr key={person.id}><th scope="row">{person.name}</th><td>{person.completedLb}</td><td>{person.committedLb}</td></tr>)}</tbody>
    </DataTable> : <figure className="workload-comparison">
      <figcaption>Passenger weight by instructor, on one scale from 0 to {maximum} lb.</figcaption>
      <span className="sr-only" role="img" aria-label={`Grouped horizontal bars of completed and committed passenger weight. Scale 0 to ${maximum} pounds.`} />
      <ul>{instructors.map((person, index) => <li key={person.id}>
        <strong>{person.name}</strong>
        {([{ label: 'Completed', value: person.completedLb, striped: false }, { label: 'Committed', value: person.committedLb, striped: true }]).map(entry =>
          <div className="comparison-bar" key={entry.label}>
            <span>{entry.label}</span><WeightBar value={entry.value} max={maximum}
              color={chartInk(index, entry.striped ? 'light' : 'dark')} striped={entry.striped}
              label={`${person.name}, ${entry.label.toLowerCase()} weight, ${entry.value} lb`} />
            <strong><RollingValue value={entry.value} /> lb</strong>
          </div>)}
      </li>)}</ul>
    </figure>}
  </Card>
}

function RecentWeights({ person, index }: { person: Workload; index: number }) {
  const [table, setTable] = useState(false)
  const max = Math.max(0, ...person.recentWeights)
  const label = `${person.name}’s recent passenger weights`
  return <div className="workload-recent">
    <div className="workload-heading"><h4>Recent passenger weights</h4>
      {person.recentWeights.length > 0 && <ChartToggle table={table} label={label} onToggle={() => setTable(!table)} />}
    </div>
    {!person.recentWeights.length ? <p className="muted">No completed jumps today.</p> : table ? <DataTable aria-label={label}>
      <thead><tr><th scope="col">Jump</th><th scope="col">Weight (lb)</th></tr></thead>
      <tbody>{person.recentWeights.map((weight, jump) => <tr key={jump}><th scope="row">{jump === 0 ? 'Latest' : `Jump ${jump + 1}`}</th><td>{weight}</td></tr>)}</tbody>
    </DataTable> : <figure>
      <span className="sr-only" role="img" aria-label={`Recent passenger weights in pounds, latest first. ${person.recentWeights.join(', ')}.`} />
      <ol>{person.recentWeights.map((weight, jump) => <li key={jump} className="comparison-bar">
        <span>{jump === 0 ? 'Latest' : `Jump ${jump + 1}`}</span>
        <WeightBar value={weight} max={max} color={chartInk(index, 'dark')} label={`${person.name}, recent jump ${jump + 1}, ${weight} lb`} />
        <strong>{weight} lb</strong>
      </li>)}</ol>
    </figure>}
  </div>
}

function WorkloadOverview({ data }: { data: WorkloadView }) {
  const { jumps, weight, average, working, available } = workloadSummary(data.instructors)
  const recommendation = data.suggestion?.instructors[0]
  const top = data.instructors.find(person => person.id === recommendation?.id)
  return <div className="workload-overview" aria-label="Workload summary">
    {[
      { label: 'Completed jumps today', value: jumps, unit: '' },
      { label: 'Total passenger weight', value: weight, unit: ' lb' },
      { label: 'Average passenger weight', value: average, unit: ' lb per jump' },
    ].map(item => <Card key={item.label} variant="filled" className="workload-card">
      <h2>{item.label}</h2><p><strong><RollingValue value={numbers.format(item.value)} /></strong>{item.unit}</p>
    </Card>)}
    <Card variant="filled" className="workload-card">
      <h2>Instructors</h2><p><strong><RollingValue value={working} /></strong> working · <strong><RollingValue value={available} /></strong> available</p>
    </Card>
    <Card variant="filled" className="workload-card workload-top-suggestion">
      <h2>Top suggestion</h2>
      {top && recommendation ? <>
        <p><strong>{top.name}</strong> · Load {data.suggestion?.loadSequence}</p>
        <p>Tier {top.tier} · {top.completedLb + top.committedLb} lb and {top.completedCount + top.committedCount} {plural(top.completedCount + top.committedCount, 'jump')} across completed and committed workload.</p>
        <p>Waiting since <time dateTime={top.waitingSince}>{waitingTime.format(new Date(top.waitingSince))}</time>.</p>
        {recommendation.warnings.map(warning => <Badge key={warning} tone="warning" icon="warning">{warning}</Badge>)}
      </> : <p>{data.suggestion ? 'No eligible instructor for the next load.' : 'No editable load with an open seat.'}</p>}
    </Card>
  </div>
}

const waitingTime = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })

export function WorkloadPage({ live, now }: { live: LiveData; now: string }) {
  const { data, error, retry } = useWorkload(live, now)
  return <div className="workload-page">
    <PageHeader title="Workload" headingId="workload-page-title" />
    {(error || !data) && <ResourceMessage error={error} retry={retry} connected={live.connected} />}
    {data && <>
      <WorkloadOverview data={data} />
      {data.instructors.length ? <>
        <div className="workload-charts">
          <ShareChart instructors={data.instructors} />
          <ComparisonChart instructors={data.instructors} />
        </div>
        <section className="workload-roster" aria-labelledby="workload-roster-title">
          <h2 id="workload-roster-title">Instructor workload</h2>
          <div className="workload-instructors">
            {data.instructors.map((person, index) => {
              return <Card variant="outlined" className="workload-card instructor-profile" key={person.id} aria-labelledby={`profile-${person.id}`}>
                <div className="workload-heading"><h3 id={`profile-${person.id}`}>{person.name}</h3><InstructorStatus status={person.status} /></div>
                <p className="muted">Tier {person.tier}{person.tier === 3 && ' · Opt-in'}</p>
                <div className="profile-rank"><InstructorRank detail={data.rankDetails?.find(entry => entry.id === person.id)} /></div>
                <InstructorStats person={person} asOf={data.asOf} />
                <ul className="workload-tags" aria-hidden={person.restrictions.length === 0 && !data.openFlags.some(flag => flag.staffId === person.id) || undefined}>
                  {person.restrictions.map(rule => <li key={rule.id}><Badge tone="neutral" icon="info">{restrictionText(rule)}</Badge></li>)}
                  {data.openFlags.filter(flag => flag.staffId === person.id).map(flag => <li key={flag.id}>
                    <Badge tone="warning" icon="warning">Open flag · {flag.reason}</Badge>
                  </li>)}
                </ul>
                <RecentWeights person={person} index={index} />
              </Card>
            })}
          </div>
        </section>
      </> : <><ShareChart instructors={[]} /><EmptyMessage>No instructors in the roster.</EmptyMessage></>}
    </>}
  </div>
}
