import { useEffect, useState } from 'react'
import { hubTimeZone } from '../../shared/src/hub.js'
import { useHub } from './useHub.js'
import { denverDay } from '../../shared/src/denver-time.js'
import { BookingDetail, Customers, NewBooking } from './Customers.js'
import { Today, UnassignedTray } from './Operations.js'
import { Manifest } from './Manifest.js'
import { useManifestInteraction } from './manifest-interaction.js'

const dateFormat = new Intl.DateTimeFormat('en-US', { timeZone: hubTimeZone, dateStyle: 'long' })
const dateTimeFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: hubTimeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  second: '2-digit', timeZoneName: 'short',
})
const futureSections = ['Workload', 'Admin']

export function App() {
  const { snapshot, connected, stale, revision, invalidate } = useHub()
  const [path, setPath] = useState(() => window.location.hash.slice(1))
  useEffect(() => {
    const sync = () => setPath(window.location.hash.slice(1))
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])
  const isManifest = path === 'manifest'
  const isCustomers = path === 'customers' || path.startsWith('customers/')
  const customerId = path.startsWith('customers/') ? path.slice('customers/'.length) : ''
  const live = { connected, revision: `${revision}:${snapshot ? denverDay(snapshot.asOf) : ''}`, refresh: invalidate }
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
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 sm:px-8">
            <span className="wordmark text-xl">Canopy Manifest</span>
            <div className="flex flex-wrap items-center gap-3">
              <time dateTime={date.toISOString()} className="text-sm font-semibold">{dateFormat.format(date)}</time>
              <span className={`status-pill ${stale ? 'status-warning' : ''}`}>
                <span aria-hidden="true">●</span><span>{connectionLabel}</span>
              </span>
              <span className={`status-pill ${hold?.active ? 'status-warning' : ''}`}>
                <span aria-hidden="true">{hold?.active ? '!' : '○'}</span>
                {hold?.active ? 'Weather hold active' : hold ? 'No weather hold' : 'Weather status unknown'}
              </span>
              <button type="button" disabled={!connected || signingOut} onClick={() => void signOut()}>
                {signingOut ? 'Signing out…' : 'Sign out'}
              </button>
            </div>
          </div>
          <nav aria-label="Main navigation">
            <ul className="main-nav">
              <li><a href="#today" aria-current={!isCustomers && !isManifest ? 'page' : undefined}>Today</a></li>
              <li><a href="#customers" aria-current={isCustomers ? 'page' : undefined}>Customers</a></li>
              <li><a href="#manifest" aria-current={isManifest ? 'page' : undefined}>Manifest</a></li>
              {futureSections.map(name => <li key={name} className="coming-later">{name} <span>· Coming later</span></li>)}
            </ul>
          </nav>
          <div className="header-notices">
            {stale && <div className="notice rounded-r-md p-4" role="alert">
              <strong>Hub unreachable. Edits are disabled.</strong>
              <p>{snapshot ? <>Data is stale. Last updated <time dateTime={snapshot.asOf}>{dateTimeFormat.format(date)}</time>.</> : 'Waiting for the first update from the hub.'}</p>
            </div>}
            {hold?.active && <div className="notice rounded-r-md p-4" role="status">
              <strong>Weather hold active</strong>
              <p>{hold.reason} · Set by {hold.setBy}{hold.setAt && <> at <time dateTime={hold.setAt}>{dateTimeFormat.format(new Date(hold.setAt))}</time></>}</p>
            </div>}
            {signOutError && <p className="notice rounded-r-md p-4" role="alert">Could not sign out. Try again when the hub is connected.</p>}
          </div>
        </div>
      </header>
      <UnassignedTray live={live} manifest={isManifest ? manifest : undefined} />
      <main className="screen-width main-content">
        {isManifest ? <Manifest live={live} action={manifest} now={date.toISOString()} />
          : customerId === 'new' ? <NewBooking live={live} now={date.toISOString()} />
          : customerId ? <BookingDetail key={customerId} id={customerId} live={live} />
          : isCustomers ? <Customers live={live} />
          : <Today live={live} />}
      </main>
    </>
  )
}
