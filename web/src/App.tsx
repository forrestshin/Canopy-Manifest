import type { GroupPlacementRequest } from './GroupPlacement.js'
import { AnimatedNotice, Badge, Button, IconLabel, Menu, NavigationRail, RailLink, Segmented, TopAppBar } from './ui/index.js'
import { lazy, Suspense, useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { hubTimeZone } from '../../shared/src/hub.js'
import { useHub } from './useHub.js'
import { denverDay } from '../../shared/src/denver-time.js'
import { BookingDetail, Customers, NewBooking } from './Customers.js'
import { Today, UnassignedTray } from './Operations.js'
import { Manifest } from './Manifest.js'
import { Admin } from './Admin.js'
import { useManifestInteraction } from './manifest-interaction.js'
import { elapsed } from './Workload.js'
import { WorkloadPage } from './WorkloadPage.js'
import { useHubTheme } from './Appearance.js'
import { WeatherControl } from './WeatherControl.js'
import { changeScene, useFeedback, useMotionPreference } from './motion.js'
import type { MotionMode } from './motion.js'

const Gallery = import.meta.env.VITE_CANOPY_DESIGN_GALLERY === '1' ? lazy(() => import('./DesignGallery.js')) : null

const dateFormat = new Intl.DateTimeFormat('en-US', { timeZone: hubTimeZone, dateStyle: 'long' })
const dateTimeFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: hubTimeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  second: '2-digit', timeZoneName: 'short',
})

export function App() {
  const { snapshot, connected, stale, revision, invalidate } = useHub()
  const [location, setPath] = useState(() => window.location.hash.slice(1))
  useEffect(() => {
    const sync = (event: HashChangeEvent) => {
      const next = window.location.hash.slice(1)
      const oldRoute = new URL(event.oldURL).hash.slice(1).split('?')[0]
      if (oldRoute === next.split('?')[0]) setPath(next)
      else changeScene(() => flushSync(() => setPath(next)))
    }
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])
  const [path, query = ''] = location.split('?')
  const isManifest = path === 'manifest'
  const [placement, setPlacement] = useState<GroupPlacementRequest | null>(null)
  function placeGroup(groupId: string) {
    setPlacement({ groupId })
    if (!isManifest) window.location.hash = 'manifest'
  }
  const isWorkload = path === 'workload'
  const isAdmin = path === 'admin'
  const isGallery = path === 'design-gallery' && Gallery !== null
  const [raised, setRaised] = useState(false)
  useEffect(() => {
    const update = () => setRaised(window.scrollY > 0)
    update()
    window.addEventListener('scroll', update, { passive: true })
    return () => window.removeEventListener('scroll', update)
  }, [])
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0 })
    if (path === 'workload') document.getElementById('workload-page-title')?.focus({ preventScroll: true })
  }, [path])
  const isCustomers = path === 'customers' || path.startsWith('customers/')
  const customerId = path.startsWith('customers/') ? path.slice('customers/'.length) : ''
  const live = { connected, revision: `${revision}:${snapshot ? denverDay(snapshot.asOf) : ''}`, refresh: invalidate }
  const motion = useMotionPreference()
  useHubTheme(snapshot?.appearance)
  const manifest = useManifestInteraction(live, isManifest)
  // Other sessions may observe the commit while this browser is still awaiting its HTTP receipt.
  const manifestLive = { ...live, awaitingAcknowledgment: manifest.pending !== null }
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState(false)
  const hold = snapshot?.weatherHold
  const weatherChip = useFeedback<HTMLSpanElement>(hold?.active === true, hold?.active ? 'warning' : 'status')
  const date = snapshot ? new Date(snapshot.asOf) : new Date()
  const connectionLabel = connected ? 'Hub connected' : stale ? 'Hub unreachable' : 'Connecting to hub'

  async function signOut() {
    if (!connected || signingOut) return
    setSigningOut(true)
    setSignOutError(false)
    try {
      const response = await fetch('/logout', { method: 'POST', signal: AbortSignal.timeout(5000) })
      if (response.status === 401 || (response.ok && response.redirected)) {
        window.location.replace('/login')
        return
      }
      setSignOutError(true)
    } catch {
      setSignOutError(true)
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <div className="app-shell">
      <TopAppBar title="Canopy" raised={raised}>
        <time className="hub-date" dateTime={date.toISOString()}><IconLabel icon="schedule">{dateFormat.format(date)}</IconLabel></time>
        <Badge icon={stale ? 'cloud_off' : connected ? 'cloud_done' : 'schedule'}
          tone={stale ? 'error' : connected ? 'good' : 'neutral'}>{connectionLabel}</Badge>
        <span ref={weatherChip} className="weather-chip"><Badge icon={hold?.active ? 'pause' : 'wb_sunny'} tone={hold?.active ? 'error' : 'neutral'}>
          {hold?.active ? 'Weather hold active' : hold ? 'No weather hold' : 'Weather status unknown'}
        </Badge></span>
        <WeatherControl hold={hold} live={live} />
        <Menu label="DZM" icon="groups">
          <Segmented label="Motion" name="motion-mode" value={motion.mode}
            options={[{ value: 'system', label: 'System' }, { value: 'reduced', label: 'Reduced' }, { value: 'full', label: 'Full' }]}
            onChange={value => motion.setMode(value as MotionMode)} />
          <p>Your device’s reduced-motion setting takes priority.</p>
          <Button variant="text" icon="logout" type="button" disabled={!connected || signingOut} onClick={() => void signOut()}>
            {signingOut ? 'Signing out…' : 'Sign out'}
          </Button>
        </Menu>
      </TopAppBar>
      <NavigationRail>
        <li><RailLink href="#today" icon="schedule" selected={!isCustomers && !isManifest && !isWorkload && !isAdmin && !isGallery}>Today</RailLink></li>
        <li><RailLink href="#customers" icon="groups" selected={isCustomers}>Customers</RailLink></li>
        <li><RailLink href="#manifest" icon="view_kanban" selected={path === 'manifest'}>Manifest</RailLink></li>
        <li><RailLink href="#workload" icon="inventory_2" selected={path === 'workload'}>Workload</RailLink></li>
        <li><RailLink href="#admin" icon="tune" selected={isAdmin}>Admin</RailLink></li>
      </NavigationRail>
      <div className="app-content">
          <div className="header-notices">
            <AnimatedNotice show={stale} tone="error" icon="cloud_off" role="alert">
              <strong>Hub unreachable. Edits are disabled.</strong>
              <p>{snapshot ? <>Data is stale. Last updated <time dateTime={snapshot.asOf}>{dateTimeFormat.format(date)}</time>.</> : 'Waiting for the first update from the hub.'}</p>
            </AnimatedNotice>
            <AnimatedNotice show={Boolean(hold?.active)} icon="pause" role="status">
              <strong>Weather hold active</strong>
              <p>{hold?.reason} · Set by {hold?.setBy}{hold?.setAt && <>
                {' at '}<time dateTime={hold.setAt}>{dateTimeFormat.format(new Date(hold.setAt))}</time>
                {' · Active for '}{elapsed(hold.setAt, date.toISOString()).toLowerCase()}
              </>}</p>
            </AnimatedNotice>
            <AnimatedNotice show={signOutError} tone="error" icon="error" role="alert">Could not sign out. Try again when the hub is connected.</AnimatedNotice>
          </div>
      {!isGallery && <UnassignedTray live={isManifest ? manifestLive : live} manifest={isManifest ? manifest : undefined} placeGroup={placeGroup} />}
      <main key={isManifest ? 'manifest' : path} className="screen-width main-content route-enter">
        {isGallery && Gallery ? <Suspense fallback={<p>Loading gallery…</p>}><Gallery /></Suspense>
          : isManifest ? <Manifest live={manifestLive} action={manifest} now={date.toISOString()} activeHold={!!hold?.active} placement={placement} setPlacement={setPlacement} />
          : isWorkload ? <WorkloadPage live={live} now={date.toISOString()} />
          : isAdmin ? <Admin live={live} appearance={snapshot?.appearance} />
          : customerId === 'new' ? <NewBooking live={live} now={date.toISOString()} />
          : customerId ? <BookingDetail key={customerId} id={customerId} live={live} />
          : isCustomers ? <Customers live={live} query={query} />
          : <Today live={live} now={date.toISOString()} activeHold={!!hold?.active} />}
      </main>
      </div>
    </div>
  )
}
