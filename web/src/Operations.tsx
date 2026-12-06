import { blockLabels } from '../../shared/src/customers.js'
import type { Customer, TodayView, TrayPerson } from '../../shared/src/customers.js'
import { CustomerTable } from './customer-display.js'
import { useResource } from './data.js'
import type { LiveData } from './data.js'

export function ResourceMessage({ error, retry, connected }: { error?: string; retry: () => void; connected: boolean }) {
  if (error) return <div className="notice resource-message" role="alert">
    {error} {connected && <button className="secondary" type="button" onClick={retry}>Retry</button>}
  </div>
  return <p className="muted">{connected ? 'Loading from the hub…' : 'Waiting for the hub…'}</p>
}

export function UnassignedTray({ live }: { live: LiveData }) {
  const { data, error, retry } = useResource<{ people: TrayPerson[] }>('/api/tray', live)
  return (
    <section className="unassigned-tray" aria-labelledby="tray-title">
      <div className="screen-width tray-inner">
        <div className="tray-heading">
          <h2 id="tray-title">Unassigned tray</h2>
          {data && <span className="muted">{data.people.length} available</span>}
        </div>
        {error && data && <ResourceMessage error={error} retry={retry} connected={live.connected} />}
        {!data ? <ResourceMessage error={error} retry={retry} connected={live.connected} />
          : data.people.length === 0 ? <p className="muted">Nobody is ready and unassigned.</p>
          : <ul className="tray-list" aria-label="Unassigned people" tabIndex={0}>
              {data.people.map(person => (
                <li key={person.id} className={`person-block block-${person.blockType}${person.overweight ? ' block-flagged' : ''}`}>
                  <span className="block-title">{person.name}</span>
                  <span>{blockLabels[person.blockType]}{person.weightLb !== null && ` · ${person.weightLb} lb`}</span>
                  <span className="block-state"><span aria-hidden="true">{person.overweight ? '!' : '✓'}</span>
                    {' '}{person.overweight ? 'Ready · Overweight' : person.source === 'customer' ? 'Ready' : 'Available'}
                  </span>
                </li>
              ))}
            </ul>}
      </div>
    </section>
  )
}

function TodaySection({ title, customers, empty }: { title: string; customers: Customer[]; empty: string }) {
  return <section className="hub-card panel">
    <div className="section-heading"><h2>{title}</h2><span className="count">{customers.length}</span></div>
    {customers.length ? <CustomerTable customers={customers} /> : <p className="muted panel-message">{empty}</p>}
  </section>
}

export function Today({ live }: { live: LiveData }) {
  const { data, error, retry } = useResource<TodayView>('/api/today', live)
  const customers = data?.customers ?? []
  return (
    <>
      <div className="page-heading">
        <h1>Today</h1>
        {live.connected && <a className="button-link" href="#customers/new">New booking</a>}
      </div>
      {(error || !data) && <ResourceMessage error={error} retry={retry} connected={live.connected} />}
      {data && <div className="today-grid">
        <TodaySection title="Expected arrivals" customers={customers.filter(c => c.arrivalStatus === 'expected')} empty="No more arrivals expected today." />
        <TodaySection title="Needs check-in" customers={customers.filter(c => c.arrivalStatus === 'arrived' && !c.eligible)} empty="Everyone who has arrived is checked in." />
        <TodaySection title="Waiting for a load" customers={customers.filter(c => c.eligible && !c.hasActiveAssignment)} empty="Nobody is waiting for a load." />
        {customers.some(c => c.arrivalStatus === 'canceled') && <TodaySection title="Canceled today"
          customers={customers.filter(c => c.arrivalStatus === 'canceled')} empty="No bookings are canceled." />}
      </div>}
    </>
  )
}
