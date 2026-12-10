import { useEffect, useState } from 'react'
import type { HubStatus } from '../../shared/src/hub.js'

export function useHub() {
  const [revision, setRevision] = useState(0)
  const invalidate = () => setRevision(value => value + 1)
  const [snapshot, setSnapshot] = useState<HubStatus | null>(null)
  const [reachability, setReachability] = useState<'checking' | 'reachable' | 'unreachable'>('checking')
  const [streamState, setStreamState] = useState<'connecting' | 'open' | 'closed'>('connecting')

  useEffect(() => {
    let pending: AbortController | undefined
    let streamOpen = false
    function refresh() {
      pending?.abort()
      const attempt = new AbortController()
      pending = attempt
      const timeout = window.setTimeout(() => {
        setReachability('unreachable')
        attempt.abort()
      }, 3000)

      void (async () => {
        try {
          const options = { cache: 'no-store' as const, signal: attempt.signal }
          const health = await fetch('/health', options)
          if (!health.ok || !(await health.json()).ok) throw new Error('Hub unavailable')
          const response = await fetch('/api/status', options)
          if (response.status === 401 || response.status === 403) {
            window.location.replace('/login')
            return
          }
          if (!response.ok) throw new Error('Status unavailable')
          const current: HubStatus = await response.json()
          if (attempt.signal.aborted) return
          if (streamOpen) setSnapshot(current)
          setReachability('reachable')
        } catch {
          if (!attempt.signal.aborted) setReachability('unreachable')
        } finally {
          window.clearTimeout(timeout)
        }
      })()
    }

    const events = new EventSource('/api/events')
    events.addEventListener('open', () => {
      streamOpen = true
      setStreamState('open')
      setReachability('checking')
      refresh()
    })
    events.addEventListener('error', () => {
      streamOpen = false
      setStreamState('closed')
      setReachability('unreachable')
      refresh()
    })
    events.addEventListener('change', () => {
      setRevision(value => value + 1)
      refresh()
    })
    refresh()
    const probe = window.setInterval(refresh, 5000)
    return () => {
      events.close()
      pending?.abort()
      window.clearInterval(probe)
    }
  }, [])

  const connected = reachability === 'reachable' && streamState === 'open'
  const stale = !connected && (snapshot !== null || reachability === 'unreachable' || streamState === 'closed')
  return { snapshot, connected, stale, revision, invalidate }
}
