import { useEffect, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import type { BlockType, ManifestAssignment, ManifestLoad } from '../../shared/src/manifest.js'
import type { TrayPerson } from '../../shared/src/customers.js'
import { api, ApiError } from './data.js'
import type { LiveData } from './data.js'

type Picked = {
  id: string
  name: string
  personId: string
  blockType: BlockType
  original?: { loadId: string; loadVersion: number; assignmentVersion: number }
}

export function fromTray(person: TrayPerson): Picked {
  return { id: person.id, name: person.name, personId: person.id, blockType: person.blockType }
}

export function fromLoad(block: ManifestAssignment, load: ManifestLoad): Picked {
  return {
    id: block.id, name: block.name, personId: block.personId, blockType: block.blockType,
    original: { loadId: load.id, loadVersion: load.version, assignmentVersion: block.version },
  }
}

export function useManifestInteraction(live: LiveData, open: boolean) {
  const [picked, setPicked] = useState<Picked | null>(null)
  const [dragging, setDragging] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const busy = useRef(false)

  useEffect(() => {
    if (!open || !live.connected) {
      setPicked(null)
      setDragging(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPicked(null)
        setDragging(false)
      }
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [open, live.connected])

  function pick(block: Picked) {
    if (!live.connected || busy.current) return
    setPicked(picked?.id === block.id ? null : block)
    setMessage('')
    setError('')
  }

  function start(event: DragEvent, block: Picked) {
    if (!live.connected || busy.current) {
      event.preventDefault()
      return
    }
    event.stopPropagation()
    event.dataTransfer.setData('text/plain', block.id)
    event.dataTransfer.effectAllowed = 'move'
    setPicked(block)
    setDragging(true)
  }

  function end() {
    setDragging(false)
    setPicked(null)
  }

  async function write(path: string, body: object, options: {
    method?: 'PATCH' | 'POST'; block?: string; success: string; done?: () => void
  }) {
    if (!live.connected || busy.current) return
    busy.current = true
    setPending(options.block ?? 'load')
    setError('')
    setMessage('')
    try {
      await api(path, {
        method: options.method ?? 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5000),
      })
      setMessage(options.success)
      options.done?.()
    } catch (error) {
      setError(error instanceof ApiError ? error.message : 'The hub did not confirm the change. Check the refreshed board before retrying.')
    } finally {
      busy.current = false
      setPending(null)
      live.refresh()
    }
  }

  function place(block: Picked, load: ManifestLoad, type: BlockType, parentId: string | null, done?: () => void) {
    end()
    if (block.original) {
      return write(`/api/manifest/assignments/${block.id}/move`, {
        assignmentVersion: block.original.assignmentVersion, fromVersion: block.original.loadVersion,
        targetId: load.id, targetVersion: load.version, parentId, targetType: type,
      }, { block: block.id, success: 'Assignment moved.', done })
    }
    return write(`/api/manifest/loads/${load.id}/assignments`, {
      personId: block.personId, blockType: type, version: load.version, parentId,
    }, { block: block.id, success: 'Assignment added.', done })
  }

  function remove(block: Picked) {
    if (!block.original) return
    end()
    return write(`/api/manifest/assignments/${block.id}/remove`, {
      assignmentVersion: block.original.assignmentVersion, loadVersion: block.original.loadVersion,
    }, { block: block.id, success: 'Assignment removed.' })
  }

  return { picked, dragging, pending, error, message, pick, start, end, write, place, remove, enabled: open && live.connected && !pending }
}

export type ManifestInteraction = ReturnType<typeof useManifestInteraction>
