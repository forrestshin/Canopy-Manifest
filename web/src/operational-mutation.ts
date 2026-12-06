import { useRef, useState } from 'react'
import { api, ApiError } from './data.js'
import type { LiveData } from './data.js'

export function useOperationalMutation(live: LiveData) {
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  async function write(path: string, method: 'POST' | 'PATCH', data: object, success: string) {
    if (pending.current || !live.connected) return false
    pending.current = true
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await api(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
        signal: AbortSignal.timeout(5000) })
      setMessage(success)
      return true
    } catch (error) {
      setError(error instanceof ApiError ? error.message : 'The hub did not confirm this change. Check its status and try again.')
      return false
    } finally {
      pending.current = false
      setBusy(false)
      live.refresh()
    }
  }

  return { write, error, message, busy, disabled: busy || !live.connected, reset: () => { setError(''); setMessage('') } }
}

export type OperationalMutation = ReturnType<typeof useOperationalMutation>
