import { useState } from 'react'
import { Button, Dialog, Input, Notice } from '../../shared/src/ui.js'
import type { HubStatus } from '../../shared/src/hub.js'
import type { LiveData } from './data.js'
import { useOperationalMutation } from './operational-mutation.js'

export function WeatherControl({ hold, live }: { hold: HubStatus['weatherHold'] | undefined; live: LiveData }) {
  const [change, setChange] = useState<{ active: boolean; version: number } | null>(null)
  const action = useOperationalMutation(live)
  const label = hold?.active ? 'Lift weather hold' : 'Set weather hold'
  const close = () => {
    action.reset()
    setChange(null)
  }
  return <>
    <Button className="secondary" icon={hold?.active ? 'check' : 'pause'} type="button"
      disabled={!hold || action.disabled} onClick={() => hold && setChange({ active: !hold.active, version: hold.version })}>
      {label}
    </Button>
    {change && <Dialog title={change.active ? 'Set weather hold' : 'Lift weather hold'} busy={action.busy} onDismiss={close}>
      <form className="weather-dialog-form" onSubmit={event => {
        event.preventDefault()
        const reason = String(new FormData(event.currentTarget).get('reason') ?? '')
        void action.write('/api/weather-hold', 'PATCH', { ...change, ...(change.active ? { reason } : {}) },
          change.active ? 'Weather hold set.' : 'Weather hold lifted.').then(saved => { if (saved) close() })
      }}>
        <p>{change.active ? 'The hold blocks boarding and airborne transitions across the whole operation.'
          : 'Lifting the hold re-enables boarding and airborne transitions. Other transition rules still apply.'}</p>
        {action.error && <Notice role="alert" tone="error" icon="error">{action.error}</Notice>}
        {change.active && <label className="manifest-field">Weather hold reason
          <Input autoFocus name="reason" maxLength={140} required disabled={action.disabled} />
        </label>}
        <div className="readiness-controls">
          <Button type="submit" disabled={action.disabled}>{change.active ? 'Confirm weather hold' : 'Confirm lift'}</Button>
          <Button className="secondary" type="button" disabled={action.busy} onClick={close}>Cancel</Button>
        </div>
      </form>
    </Dialog>}
  </>
}
