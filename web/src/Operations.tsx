import type { GroupCluster } from '../../shared/src/groups.js'
import { GroupChip } from './GroupChip.js'
import { MediaBadge } from './Media.js'
import { blockIcons } from './block-design.js'
import { useLayoutEffect, useRef } from 'react'
import { Button, ButtonLink, PageHeader, Card, EmptyMessage, Icon, IconLabel, Notice, Progress, Skeleton } from './ui/index.js'
import { blockLabels } from '../../shared/src/customers.js'
import type { Customer, TodayView, TrayPerson } from '../../shared/src/customers.js'
import { arrivalTimeFormat, CustomerState } from './customer-display.js'
import { useResource } from './data.js'
import type { LiveData } from './data.js'
import { TodayReadiness } from './Readiness.js'
import { useSlowProgress, useTrayMotion, liftDragImage } from './motion.js'
import { fromTray } from './manifest-interaction.js'
import type { ManifestInteraction } from './manifest-interaction.js'

export const groupDragType = 'application/x-canopy-preference-group'

export function ResourceMessage({ error, retry, connected }: { error?: string; retry: () => void; connected: boolean }) {
  const slow = useSlowProgress(connected && !error)
  if (error) return <Notice role="alert" tone="error" icon="error">
    {error} {connected && <Button className="secondary" type="button" onClick={retry}>Retry</Button>}
  </Notice>
  return <div className="resource-progress">
    <p className="muted loading-message" aria-live="polite"><Icon name="schedule" />{connected ? 'Loading from the hub…' : 'Waiting for the hub…'}</p>
    {connected && <div className="resource-progress-track"><Progress label="Loading from the hub" />{slow && <Skeleton />}</div>}
  </div>
}

export function UnassignedTray({ live, manifest, placeGroup }: {
  live: LiveData; manifest?: ManifestInteraction; placeGroup?: (id: string) => void
}) {
  const { data, error, retry } = useResource<{ people: TrayPerson[]; clusters?: GroupCluster[] }>('/api/tray', live)
  const list = useRef<HTMLUListElement>(null)
  const tray = useRef<HTMLElement>(null)
  const isManifest = Boolean(manifest)
  useLayoutEffect(() => {
    const node = tray.current
    if (!isManifest || !node) return
    const measure = () => document.documentElement.style.setProperty('--manifest-tray-height', `${node.offsetHeight}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => {
      observer.disconnect()
      document.documentElement.style.removeProperty('--manifest-tray-height')
    }
  }, [isManifest])
  useTrayMotion(list, data)
  const people = data?.people ?? []
  const clusters = data?.clusters ?? []
  const grouped = new Set(clusters.flatMap(cluster => cluster.readyIds))
  const staff = people.filter(person => person.source === 'staff')
  const entries = [
    ...people.filter(person => person.source === 'customer' && !grouped.has(person.id))
      .map(person => ({ time: person.scheduledAt ?? '', person })),
    ...clusters.map(cluster => ({ time: cluster.earliest, cluster })),
  ].sort((first, second) => first.time.localeCompare(second.time))
  function card(person: TrayPerson) {
    return (<li key={person.id} data-motion-block={person.id} data-dragging={manifest?.dragging && manifest.picked?.id === person.id} className={`person-block block-${person.blockType}${person.overweight ? ' block-flagged' : ''}${manifest?.pending === person.id ? ' block-pending' : ''}`}
                  draggable={manifest?.enabled ?? false} onDragStart={manifest ? event => manifest.start(event, fromTray(person)) : undefined}
                  onDragEnd={manifest?.end}>
                  <span className="tray-identity">{person.groupMark && <GroupChip mark={person.groupMark} short />}<span className="block-title" title={person.name}>{person.name}</span> <MediaBadge type={person.blockType} media={person.media} /></span>
                  <span className="block-type"><Icon name={blockIcons[person.blockType]} /> {blockLabels[person.blockType]}</span>
                  <span className="block-state">
                    {manifest?.pending === person.id ? <><Progress circular label="Saving assignment" /> Saving assignment</>
                      : <><Icon name={person.overweight ? 'warning' : 'check'} />
                        {person.overweight ? 'Ready · Overweight' : person.source === 'customer' ? 'Ready' : 'Available'}
                        {person.weightLb !== null && ` · ${person.weightLb} lb`}</>}
                  </span>
                  {manifest && <Button type="button" icon="drag_indicator" className="subtle tray-pick" disabled={!manifest.enabled}
                    aria-pressed={manifest.picked?.id === person.id} aria-label={`Pick ${person.name}`}
                    onClick={() => manifest.pick(fromTray(person))}>{manifest.pending === person.id ? 'Saving…' : 'Pick'}</Button>}
                </li>)
  }
  return (
    <section ref={tray} className={`unassigned-tray${manifest ? ' manifest-tray' : ''}${manifest?.dragging && manifest.picked?.original ? ' drop-highlight' : ''}`}
      aria-labelledby="tray-title"
      onDragOver={event => { if (manifest?.enabled && manifest.dragging && manifest.picked?.original) event.preventDefault() }}
      onDrop={event => {
        if (!manifest?.enabled || !manifest.dragging || !manifest.picked?.original) return
        event.preventDefault()
        void manifest.remove(manifest.picked, { x: event.clientX, y: event.clientY })
      }}>
      <div className="screen-width tray-inner">
        <div className="tray-heading">
          <h2 id="tray-title"><Icon name="inventory_2" /> Unassigned tray</h2>
          {data && <span className="tray-total">{data.people.length} available</span>}
          {manifest?.picked?.original && !manifest.dragging && <Button type="button" className="secondary" disabled={!manifest.enabled}
            onClick={() => manifest.picked && void manifest.remove(manifest.picked)}>Return picked block to tray</Button>}
        </div>
        {error && data && <ResourceMessage error={error} retry={retry} connected={live.connected} />}
        {!data ? <ResourceMessage error={error} retry={retry} connected={live.connected} />
          : people.length === 0 && clusters.length === 0 ? <EmptyMessage>Nobody is ready and unassigned.</EmptyMessage>
          : <ul ref={list} className="tray-list" aria-label="Unassigned people" tabIndex={0}>
              {staff.map(card)}
              {entries.map(entry => 'person' in entry ? card(entry.person) : (
                <li key={entry.cluster.id} className="tray-cluster" data-motion-cluster={entry.cluster.id}>
                  <section aria-label={entry.cluster.name}>
                    <header className="tray-cluster-header" draggable={!!manifest?.enabled && entry.cluster.readyIds.length > 0}
                      title={manifest ? 'Drag the group header to an open load to review placement.' : undefined}
                      onDragStart={event => {
                        if (event.target !== event.currentTarget) return
                        event.dataTransfer.setData(groupDragType, entry.cluster.id)
                        event.dataTransfer.effectAllowed = 'move'
                        liftDragImage(event.currentTarget, event.nativeEvent)
                      }}>
                      <GroupChip mark={entry.cluster} />
                      {placeGroup && <Button type="button" variant="tonal"
                        className="place-group-button" disabled={!live.connected || manifest?.enabled === false || !entry.cluster.readyIds.length}
                        onClick={() => placeGroup(entry.cluster.id)}>Place group</Button>}
                      <span className="tray-cluster-status"><span>{entry.cluster.readyIds.length} of {entry.cluster.total} ready</span>
                        {entry.cluster.notReady > 0 && <> · <a className="text-link tray-cluster-details"
                          href={`#customers/${entry.cluster.detailId}`}>{entry.cluster.notReady} not ready</a></>}</span>
                    </header>
                    {entry.cluster.readyIds.length > 0 && <ul className="tray-cluster-people" aria-label={`Ready members of ${entry.cluster.name}`} tabIndex={0}>
                      {people.filter(person => entry.cluster.readyIds.includes(person.id)).map(card)}
                    </ul>}
                  </section>
                </li>
              ))}
            </ul>}
      </div>
    </section>
  )
}

function TodaySection({ title, customers, empty, icon }: { title: string; customers: Customer[]; empty: string; icon: string }) {
  return <Card variant="outlined" className="panel today-section">
    <div className="section-heading"><h2><IconLabel icon={icon}>{title}</IconLabel></h2><span className="count">{customers.length}</span></div>
    {customers.length ? <ul className="today-arrivals">
      {customers.map(customer => <li key={customer.id}>
        <div className="arrival-row">
          <span className="arrival-customer"><a className="text-link" href={`#customers/${customer.id}`}>{customer.name}</a>
            <MediaBadge type={customer.jumpType} media={customer.media} /></span>
          <time dateTime={customer.scheduledAt}>{arrivalTimeFormat.format(new Date(customer.scheduledAt))}</time>
        </div>
        <CustomerState customer={customer} />
      </li>)}
    </ul> : <div className="panel-message"><EmptyMessage>{empty}</EmptyMessage></div>}
  </Card>
}

export function Today({ live, now, activeHold }: { live: LiveData; now: string; activeHold: boolean }) {
  const { data, error, retry } = useResource<TodayView>('/api/today', live)
  const customers = data?.customers ?? []
  return (
    <>
      <PageHeader title="Today" actions={live.connected &&
        <ButtonLink icon="add" variant="extended-fab" href="#customers/new">New booking</ButtonLink>} />
      <TodayReadiness live={live} now={now} activeHold={activeHold} />
      {(error || !data) && <ResourceMessage error={error} retry={retry} connected={live.connected} />}
      {data && <div className="today-grid">
        {!!data.groups?.length && <Card variant="outlined" className="panel today-section">
          <div className="section-heading"><h2><IconLabel icon="groups">Groups today</IconLabel></h2></div>
          <ul className="today-arrivals">{data.groups.map(group => <li key={group.id}>
            <a className="text-link" href={`#customers/${group.detailId}`}>
              {group.total >= 2 ? <GroupChip mark={group} /> : group.name}
            </a>
            <span className="state-detail">{group.readyIds.length} of {group.total} ready · {group.unnamed} unnamed</span>
          </li>)}</ul>
        </Card>}
        <TodaySection icon="schedule" title="Expected arrivals" customers={customers.filter(c => c.arrivalStatus === 'expected')} empty="No more arrivals expected today." />
        <TodaySection icon="warning" title="Needs check-in" customers={customers.filter(c => c.arrivalStatus === 'arrived' && !c.eligible)} empty="Everyone who has arrived is checked in." />
          <TodaySection icon="inventory_2" title="Waiting for a load" customers={customers.filter(c => c.eligible && !c.hasActiveAssignment)} empty="Nobody is waiting for a load." />
          {customers.some(c => c.arrivalStatus === 'canceled') && <TodaySection icon="close" title="Canceled today"
            customers={customers.filter(c => c.arrivalStatus === 'canceled')} empty="No bookings are canceled." />}
      </div>}
    </>
  )
}
