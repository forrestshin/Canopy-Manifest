import { useId, useRef, useState } from 'react'
import { mediaChangeRestriction } from '../../shared/src/customers.js'
import type { Package, PackageChangeCustomer } from '../../shared/src/customers.js'
import { mediaLabels, mediaLetter } from '../../shared/src/media.js'
import { formatPrice } from '../../shared/src/money.js'
import { api, ApiError } from './data.js'
import type { LiveData } from './data.js'
import { AnchorMenu, AnchoredSurface } from './ui/Anchored.js'
import { Button, FormField, FormRowActions, Notice, Select } from './ui/index.js'

export function MediaPackageMenu({ customer, packages, live, compact = false }:
  { customer: PackageChangeCustomer; packages: Package[]; live: LiveData; compact?: boolean }) {
  const anchor = useRef<HTMLButtonElement>(null)
  const confirmation = useId()
  const [change, setChange] = useState<{ previous: PackageChangeCustomer; next: Package } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const letter = mediaLetter(customer.media)
  const difference = change ? change.next.priceCents - (change.previous.priceCents ?? 0) : 0

  function close() {
    setChange(null)
    anchor.current?.focus({ preventScroll: true })
  }

  return <>
    <AnchorMenu buttonRef={anchor} label={compact && letter ? <span className="media-badge">{letter}</span> : 'Media package'}
      accessibleLabel="Media package" description={letter ? mediaLabels[letter] : customer.packageName ?? 'No current package'}
      selected={customer.packageId ?? ''} disabled={!live.connected || busy || !packages.length}
      options={packages.map(item => ({
        id: item.id, label: item.name,
        reason: item.id === customer.packageId ? 'Current package.' : mediaChangeRestriction(customer.packagePolicy, item.flyer),
      }))} onChoose={id => {
        const next = packages.find(item => item.id === id)
        if (!next) return
        setMessage('')
        setError('')
        setChange({ previous: customer, next })
      }} />
    <span className="sr-only" aria-live="polite">{message}</span>
    <AnchoredSurface anchor={anchor} id={confirmation} open={Boolean(change)} label="Confirm media package"
      role="dialog" className="package-confirmation" portal onClose={() => setChange(null)}>
      {change && <form onSubmit={async event => {
        event.preventDefault()
        if (busy || !live.connected) return
        const paymentStatus = new FormData(event.currentTarget).get('paymentStatus')
        setBusy(true)
        setError('')
        try {
          await api(`/api/customers/${encodeURIComponent(change.previous.id)}/media-package`, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ packageId: change.next.id, version: change.previous.version, paymentStatus }),
            signal: AbortSignal.timeout(5000),
          })
          setMessage('Media package updated.')
          live.refresh()
          close()
        } catch (failure) {
          setError(failure instanceof ApiError ? failure.message : 'The hub did not confirm the package change.')
          live.refresh()
        } finally { setBusy(false) }
      }}>
        <h2>Confirm media package</h2>
        <p>{change.previous.packageName ?? 'No package'} → {change.next.name}</p>
        <p>Price difference <strong className="tabular">{difference > 0 ? '+' : difference < 0 ? '−' : ''}{formatPrice(Math.abs(difference))}</strong></p>
        <FormField label="Paid status"><Select name="paymentStatus" data-anchor-focus
          defaultValue={difference > 0 && change.previous.paymentStatus === 'paid' ? 'owes' : change.previous.paymentStatus}>
          <option value="paid">Paid</option><option value="owes">Owes</option>
        </Select></FormField>
        {error && <Notice icon="error" tone="error" role="alert">{error}</Notice>}
        <FormRowActions>
          <Button type="submit" disabled={busy || !live.connected || customer.version !== change.previous.version}>
            {busy ? 'Saving…' : 'Confirm package'}
          </Button>
          <Button type="button" variant="text" onClick={close}>Cancel</Button>
        </FormRowActions>
        {customer.version !== change.previous.version && <p role="status">The booking changed. Reopen the menu to review it.</p>}
      </form>}
    </AnchoredSurface>
  </>
}
