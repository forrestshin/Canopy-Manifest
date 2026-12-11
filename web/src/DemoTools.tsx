import { useState } from 'react'
import { plural } from '../../shared/src/plural.js'
import { api, ApiError, useResource } from './data.js'
import type { LiveData } from './data.js'
import { Button, Choice, FormRow, FormRowActions, Notice, SectionCard, Snackbar, TextField } from './ui/index.js'

type Auto = { enabled: boolean; minutes: number }
const base = '/api/admin/demo-tools'

export function DemoTools({ live }: { live: LiveData }) {
  const { data } = useResource<Auto>(base, live)
  const [interval, setIntervalDraft] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const disabled = !live.connected || busy || !data
  const minutes = interval ?? data?.minutes ?? 5
  const validInterval = Number.isInteger(minutes) && minutes >= 2 && minutes <= 10

  async function write<T>(path: string, method: string, value: object, done: (result: T) => void) {
    if (disabled) return
    setBusy(true)
    setMessage('')
    setError('')
    try {
      done(await api<T>(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
        signal: AbortSignal.timeout(5000) }))
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'Could not confirm the demo change.')
    } finally {
      setBusy(false)
      live.refresh()
    }
  }

  const setAuto = (enabled: boolean) => void write<Auto>('/auto', 'PATCH',
    { enabled, minutes: enabled ? minutes : data?.minutes ?? 5 }, result => {
      setIntervalDraft(null)
      setMessage(result.enabled ? 'Auto-arrivals are on.' : 'Auto-arrivals are off.')
    })

  return <SectionCard aria-labelledby="admin-demo-tools">
    <h2 id="admin-demo-tools">Demo tools</h2>
    <form onSubmit={event => {
      event.preventDefault()
      const count = Number(new FormData(event.currentTarget).get('count'))
      void write<{ count: number }>('/arrivals', 'POST', { count }, result =>
        setMessage(`Added ${result.count} demo ${plural(result.count, 'arrival')}.`))
    }}>
      <FormRow>
        <TextField label="Arrival count" name="count" type="number" min={1} max={20} defaultValue={6} required disabled={disabled} />
        <FormRowActions><Button type="submit" disabled={disabled}>Add demo arrivals</Button></FormRowActions>
      </FormRow>
    </form>
    <form onSubmit={event => {
      event.preventDefault()
      const count = Number(new FormData(event.currentTarget).get('size'))
      void write<{ count: number }>('/groups', 'POST', { count }, result => setMessage(`Added a demo group of ${result.count}.`))
    }}>
      <FormRow>
        <TextField label="Demo group size" name="size" type="number" min={2} max={8} defaultValue={5} required disabled={disabled} />
        <FormRowActions><Button type="submit" disabled={disabled}>Add demo group</Button></FormRowActions>
      </FormRow>
    </form>
    <FormRow>
      <TextField label="Interval (minutes)" type="number" min={2} max={10} value={Number.isFinite(minutes) ? minutes : ''}
        onChange={event => setIntervalDraft(event.currentTarget.valueAsNumber)} disabled={disabled} />
      <FormRowActions>
        <Choice kind="switch" label="Auto-arrivals" checked={Boolean(data?.enabled)} disabled={disabled || !data?.enabled && !validInterval}
          onChange={event => setAuto(event.currentTarget.checked)} />
        {data?.enabled && interval !== null && <Button type="button" variant="outlined" disabled={disabled || !validInterval}
          onClick={() => setAuto(true)}>Update interval</Button>}
      </FormRowActions>
    </FormRow>
    {data && <p role="status">{data.enabled ? `Auto-arrivals on · every ${data.minutes} minutes` : 'Auto-arrivals off'}</p>}
    {error && <Notice role="alert" tone="error">{error}</Notice>}
    {message && <Snackbar>{message}</Snackbar>}
  </SectionCard>
}
