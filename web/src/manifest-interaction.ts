import { useEffect, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import type { BlockType, ManifestAssignment, ManifestLoad } from '../../shared/src/manifest.js'
import type { TrayPerson } from '../../shared/src/customers.js'
import { api, ApiError } from './data.js'
import type { LiveData } from './data.js'
import { clearDropTarget, liftDragImage, returnBlock } from './motion.js'
import type { Point } from './motion.js'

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

type WriteResult = { id?: string; releasedGroups?: number }

export function useManifestInteraction(live: LiveData, open: boolean) {
  const [picked, setPicked] = useState<Picked | null>(null)
  const [dragging, setDragging] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const busy = useRef(false)
  const dragSource = useRef<string | null>(null)
  const [settled, setSettled] = useState<{ id: string; nested: boolean; point?: Point } | null>(null)

  useEffect(() => {
    if (!open || !live.connected) {
      clearDropTarget()
      setPicked(null)
      setDragging(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        clearDropTarget()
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
    liftDragImage(event.currentTarget as HTMLElement, event.nativeEvent)
    dragSource.current = block.id
    setPicked(block)
    setDragging(true)
  }

  function end(event?: DragEvent) {
    clearDropTarget()
    if (dragSource.current && event?.dataTransfer.dropEffect === 'none' && event.clientX) {
      returnBlock(dragSource.current, { x: event.clientX, y: event.clientY })
    }
    dragSource.current = null
    setDragging(false)
    setPicked(null)
  }

  async function write<T = WriteResult>(path: string, body: object, options: {
    method?: 'PATCH' | 'POST'; block?: string; success: string | ((result: T) => string);
    done?: (result: T) => void; failed?: () => void; point?: Point; nested?: boolean; missingRouteMessage?: string
  }) {
    if (!live.connected || busy.current) return
    busy.current = true
    setSettled(null)
    setPending(options.block ?? 'load')
    setError('')
    setMessage('')
    try {
      const result = await api<T & WriteResult>(path, {
        method: options.method ?? 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5000),
      })
      if (result.id && options.nested !== undefined) setSettled({ id: result.id, nested: options.nested, point: options.point })
      setMessage(typeof options.success === 'function' ? options.success(result) : options.success)
      options.done?.(result)
    } catch (error) {
      options.failed?.()
      if (options.block) returnBlock(options.block, options.point)
      const missingRoute = error instanceof ApiError && error.status === 404 && error.code === 'REQUEST_FAILED'
      setError(missingRoute && options.missingRouteMessage ? options.missingRouteMessage
        : error instanceof ApiError ? error.message : 'The hub did not confirm the change. Check the refreshed board before retrying.')
    } finally {
      busy.current = false
      setPending(null)
      live.refresh()
    }
  }

  function place(block: Picked, load: ManifestLoad, type: BlockType, parentId: string | null, done?: () => void, point?: Point) {
    end()
    if (block.original) {
      return write(`/api/manifest/assignments/${block.id}/move`, {
        assignmentVersion: block.original.assignmentVersion, fromVersion: block.original.loadVersion,
        targetId: load.id, targetVersion: load.version, parentId, targetType: type,
      }, { block: block.id, success: 'Assignment moved.', done, point, nested: !!parentId })
    }
    return write(`/api/manifest/loads/${load.id}/assignments`, {
      personId: block.personId, blockType: type, version: load.version, parentId,
    }, { block: block.id, success: 'Assignment added.', done, point, nested: !!parentId })
  }

  function remove(block: Picked, point?: Point) {
    if (!block.original) return
    end()
    return write(`/api/manifest/assignments/${block.id}/remove`, {
      assignmentVersion: block.original.assignmentVersion, loadVersion: block.original.loadVersion,
    }, { block: block.id, success: 'Assignment removed.', point })
  }

  return { picked, dragging, pending, settled, error, message, pick, start, end, write, place, remove, enabled: open && live.connected && !pending }
}

export type ManifestInteraction = ReturnType<typeof useManifestInteraction>
