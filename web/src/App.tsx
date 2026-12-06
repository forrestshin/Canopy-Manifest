import { AnimatedNotice, Badge, Button, Icon, Input, Menu, TabLink } from '../../shared/src/ui.js'
import { useEffect, useState } from 'react'
import { hubTimeZone } from '../../shared/src/hub.js'
import { useHub } from './useHub.js'
import { denverDay } from '../../shared/src/denver-time.js'
import { BookingDetail, Customers, NewBooking } from './Customers.js'
import { Today, UnassignedTray } from './Operations.js'
import { Manifest } from './Manifest.js'
import { Admin } from './Admin.js'
import { useManifestInteraction } from './manifest-interaction.js'
import { elapsed } from './Workload.js'
import { WeatherControl } from './WeatherControl.js'
import { useMotionPreference } from './motion.js'

const dateFormat = new Intl.DateTimeFormat('en-US', { timeZone: hubTimeZone, dateStyle: 'long' })
const dateTimeFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: hubTimeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  second: '2-digit', timeZoneName: 'short',
})

export function App() {
  const { snapshot, connected, stale, revision, invalidate } = useHub()
  const [path, setPath] = useState(() => window.location.hash.slice(1))
  useEffect(() => {
    const sync = () => setPath(window.location.hash.slice(1))
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])
  const isManifest = path === 'manifest' || path === 'workload'
  const isAdmin = path === 'admin'
  useEffect(() => {
    if (path === 'workload') document.getElementById('workload-title')?.focus()
  }, [path])
  const isCustomers = path === 'customers' || path.startsWith('customers/')
  const customerId = path.startsWith('customers/') ? path.slice('customers/'.length) : ''
  const live = { connected, revision: `${revision}:${snapshot ? denverDay(snapshot.asOf) : ''}`, refresh: invalidate }
  const motion = useMotionPreference()
  const manifest = useManifestInteraction(live, isManifest)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState(false)
  const hold = snapshot?.weatherHold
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
    <>
      <header className="hub-header">
        <div className="header-inner">
          <div className="hub-topline">
            <div className="hub-brand"><span className="hub-emblem"><Icon name="airplanemode_active" /></span><span className="wordmark">Canopy Manifest</span></div>
            <div className="hub-status">
              <time className="hub-date" dateTime={date.toISOString()}><Icon name="schedule" />{dateFormat.format(date)}</time>
              <Badge icon={stale ? 'cloud_off' : connected ? 'cloud_done' : 'schedule'}
                tone={stale ? 'error' : connected ? 'good' : 'neutral'}>{connectionLabel}</Badge>
              <Badge icon={hold?.active ? 'pause' : 'wb_sunny'} tone={hold?.active ? 'warning' : 'neutral'}>
                {hold?.active ? 'Weather hold active' : hold ? 'No weather hold' : 'Weather status unknown'}
              </Badge>
              <WeatherControl hold={hold} live={live} />
              <Menu label="Display">
                <label className="motion-toggle"><Input type="checkbox" checked={motion.reduced}
                  onChange={event => motion.setReduced(event.target.checked)} /> <Icon name="motion_photos_off" /> Reduce motion</label>
                <p>Canopy also follows your system preference.</p>
              </Menu>
              <Button className="secondary" icon="logout" type="button" disabled={!connected || signingOut} onClick={() => void signOut()}>
                {signingOut ? 'Signing out…' : 'Sign out'}
              </Button>
            </div>
          </div>
          <nav aria-label="Main navigation">
            <ul className="main-nav">
              <li><TabLink href="#today" icon="schedule" selected={!isCustomers && !isManifest && !isAdmin}>Today</TabLink></li>
              <li><TabLink href="#customers" icon="groups" selected={isCustomers}>Customers</TabLink></li>
              <li><TabLink href="#manifest" icon="view_kanban" selected={path === 'manifest'}>Manifest</TabLink></li>
              <li><TabLink href="#workload" icon="groups" selected={path === 'workload'}>Workload</TabLink></li>
              <li><TabLink href="#admin" icon="tune" selected={isAdmin}>Admin</TabLink></li>
            </ul>
          </nav>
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
        </div>
      </header>
      <UnassignedTray live={live} manifest={isManifest ? manifest : undefined} />
      <main key={isManifest ? 'manifest' : path} className="screen-width main-content route-enter">
        {isManifest ? <Manifest live={live} action={manifest} now={date.toISOString()} activeHold={!!hold?.active} />
          : isAdmin ? <Admin live={live} />
          : customerId === 'new' ? <NewBooking live={live} now={date.toISOString()} />
          : customerId ? <BookingDetail key={customerId} id={customerId} live={live} />
          : isCustomers ? <Customers live={live} />
          : <Today live={live} now={date.toISOString()} activeHold={!!hold?.active} />}
      </main>
    </>
  )
}
