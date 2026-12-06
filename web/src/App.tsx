import { useState } from 'react'
import { hubTimeZone } from '../../shared/src/hub.js'
import { useHub } from './useHub.js'

const dateFormat = new Intl.DateTimeFormat('en-US', { timeZone: hubTimeZone, dateStyle: 'long' })
const dateTimeFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: hubTimeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  second: '2-digit', timeZoneName: 'short',
})
const sections = ['Today', 'Customers', 'Manifest', 'Workload', 'Admin']

export function App() {
  const { snapshot, connected, stale } = useHub()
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
          <ul aria-label="Planned navigation" className="placeholder-list flex flex-wrap gap-x-6 gap-y-2 px-5 py-3 text-sm sm:px-8">
            {sections.map(name => <li key={name}><strong>{name}</strong> <span>· Coming later</span></li>)}
          </ul>
        </div>
      </header>
      <main className="mx-auto max-w-[90rem] space-y-5 px-5 py-6 sm:px-8">
        {stale && <div className="notice rounded-r-md p-4" role="alert">
          <strong>Hub unreachable. Edits are disabled.</strong>
          <p>{snapshot ? <>Data is stale. Last updated <time dateTime={snapshot.asOf}>{dateTimeFormat.format(date)}</time>.</> : 'Waiting for the first update from the hub.'}</p>
        </div>}
        {hold?.active && <div className="notice rounded-r-md p-4" role="status">
          <strong>Weather hold active</strong>
          <p>{hold.reason} · Set by {hold.setBy}{hold.setAt && <> at <time dateTime={hold.setAt}>{dateTimeFormat.format(new Date(hold.setAt))}</time></>}</p>
        </div>}
        {signOutError && <p className="notice rounded-r-md p-4" role="alert">Could not sign out. Try again when the hub is connected.</p>}
        <section className="hub-card max-w-2xl rounded-xl px-6 py-6">
          <h1 className="text-2xl font-bold tracking-tight">Hub status</h1>
          <p className="mt-2">Signed in as drop zone manager.</p>
        </section>
      </main>
    </>
  )
}
