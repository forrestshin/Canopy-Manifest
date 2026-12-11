import { useEffect, useState } from 'react'

export class ApiError extends Error {
  constructor(readonly code: string, message: string, readonly status?: number) {
    super(message)
  }
}

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', ...options })
  if (response.status === 401 || response.status === 403) {
    window.location.replace('/login')
    throw new ApiError('AUTH_REQUIRED', 'Sign in to continue.')
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new ApiError(body?.code ?? 'REQUEST_FAILED', body?.message ?? 'The hub could not complete the request.', response.status)
  }
  return response.json()
}

interface ResourceState<T> {
  path: string
  data?: T
  error?: string
}

export interface LiveData {
  connected: boolean
  revision: string
  refresh: () => void
  awaitingAcknowledgment?: boolean
}

export function useResource<T>(path: string, { connected, revision, awaitingAcknowledgment }: LiveData) {
  const [state, setState] = useState<ResourceState<T>>({ path })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!path || !connected || awaitingAcknowledgment) return
    const controller = new AbortController()
    const timeout = window.setTimeout(() => {
      controller.abort()
      setState(previous => ({
        path, data: previous.path === path ? previous.data : undefined,
        error: 'The hub did not return this view in time.',
      }))
    }, 5000)

    api<T>(path, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setState({ path, data })
    }).catch(error => {
      if (controller.signal.aborted) return
      setState(previous => ({
        path, data: previous.path === path ? previous.data : undefined,
        error: error instanceof ApiError ? error.message : 'Could not load this view from the hub.',
      }))
    }).finally(() => window.clearTimeout(timeout))

    return () => {
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [path, connected, revision, attempt, awaitingAcknowledgment])

  return {
    data: state.path === path ? state.data : undefined,
    error: state.path === path ? state.error : undefined,
    retry: () => setAttempt(value => value + 1),
  }
}
