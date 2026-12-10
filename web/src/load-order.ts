import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { DragEvent, KeyboardEvent, RefObject } from 'react'
import { editableLoad, stateLabels } from '../../shared/src/manifest.js'
import type { LoadOrderEntry, LoadOrderResult, ManifestLoad } from '../../shared/src/manifest.js'
import { plural } from '../../shared/src/plural.js'
import type { ManifestInteraction } from './manifest-interaction.js'
import { liftDragImage, spring, stopMotion } from './motion.js'

const loadDragType = 'application/x-canopy-load'
type Draft = {
  load: ManifestLoad
  before: LoadOrderEntry[]
  ids: string[]
}

export function openLoads(load: ManifestLoad, loads: ManifestLoad[]) {
  return loads.filter(other => other.aircraftId === load.aircraftId && editableLoad(other.state))
}

function atPosition(draft: Draft, position: number): Draft {
  if (draft.ids.indexOf(draft.load.id) === position) return draft
  const ids = draft.ids.filter(id => id !== draft.load.id)
  ids.splice(position, 0, draft.load.id)
  return { ...draft, ids }
}

function forLoad(load: ManifestLoad, loads: ManifestLoad[]): Draft {
  const before = openLoads(load, loads).map(({ id, version }) => ({ id, version }))
  return { load, before, ids: before.map(entry => entry.id) }
}

export function lockReason(load: ManifestLoad) {
  return `Load ${load.sequence} is ${stateLabels[load.state].toLowerCase()} and keeps its position.`
}

export function plannedTimeInversions(loads: ManifestLoad[]) {
  const affected = new Set<string>()
  loads.forEach((load, index) => {
    if (!load.plannedAt || load.state === 'canceled') return
    for (const later of loads.slice(index + 1)) {
      if (later.aircraftId === load.aircraftId && later.state !== 'canceled' && later.plannedAt && load.plannedAt > later.plannedAt) {
        affected.add(load.id)
        affected.add(later.id)
      }
    }
  })
  return affected
}

export function useLoadOrder(board: RefObject<HTMLDivElement | null>, loads: ManifestLoad[], action: ManifestInteraction) {
  const [preview, setPreview] = useState<Draft | null>(null)
  const [notice, setNotice] = useState('')
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [settled, setSettled] = useState<{ id: string; version: number } | null>(null)
  const [receipt, setReceipt] = useState<{ aircraftId: string; movedId: string; response: LoadOrderResult } | null>(null)
  const [hoverReason, setHoverReason] = useState('')
  const current = useRef<Draft | null>(null)
  const dragging = useRef(false)
  const pointer = useRef<number | null>(null)
  const frame = useRef(0)
  const dropAllowed = useRef(false)
  const shifted = useRef(new Map<HTMLElement, number>())
  const focusAfter = useRef<string | null>(null)
  const nodes = () => [...board.current?.querySelectorAll<HTMLElement>(':scope > [data-motion-column]') ?? []]
  const column = (id: string) => board.current?.querySelector<HTMLElement>(`[data-motion-column="${CSS.escape(id)}"]`)

  function show(draft: Draft | null) {
    current.current = draft
    setPreview(draft)
  }

  function position(draft: Draft, index: number) {
    const next = atPosition(draft, index)
    if (next === draft) return
    show(next)
    setNotice(`Load ${draft.load.sequence} moved to position ${index + 1} of ${draft.ids.length}.`)
  }

  function reset() {
    dragging.current = false
    pointer.current = null
    dropAllowed.current = false
    cancelAnimationFrame(frame.current)
    show(null)
    setHoverReason('')
  }

  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  useLayoutEffect(() => {
    const next = new Map<HTMLElement, number>()
    const offsets = nodes()
    if (preview) {
      const positions = new Map(offsets.map(node => [node.dataset.motionColumn, node.offsetLeft]))
      preview.ids.forEach((id, index) => {
        const node = offsets.find(candidate => candidate.dataset.motionColumn === id)
        const slot = positions.get(preview.before[index].id)
        if (node && slot !== undefined && id !== preview.load.id) next.set(node, slot - node.offsetLeft)
      })
    }
    for (const node of new Set([...shifted.current.keys(), ...next.keys()])) {
      const target = next.get(node) ?? 0
      if ((shifted.current.get(node) ?? 0) === target) continue
      const at = Number.parseFloat(getComputedStyle(node).translate) || 0
      stopMotion(node, 'load-order-preview')
      node.style.translate = target ? `${target}px 0` : ''
      spring(node, 'load-order-preview', [{ translate: `${at}px 0` }, { translate: `${target}px 0` }],
        'spatial-default', 'medium2')
    }
    shifted.current = next
  }, [board, preview])

  useLayoutEffect(() => {
    if (!settled || loads.find(load => load.id === settled.id)?.version !== settled.version) return
    const node = column(settled.id)
    if (!node) return
    spring(node, 'load-order-settle', [{ scale: '.985' }, { scale: '1' }], 'spatial-fast', 'medium1', true)
    if (focusAfter.current === settled.id) {
      node.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      node.querySelector<HTMLElement>('.load-order-handle')?.focus({ preventScroll: true })
      focusAfter.current = null
    }
    const timer = window.setTimeout(() => setSettled(null), 900)
    return () => window.clearTimeout(timer)
  }, [loads, settled])

  function persist(aircraftId: string, order: LoadOrderEntry[], movedId: string, undoId?: string) {
    if (!action.enabled) return
    setReceipt(null)
    setPendingId(movedId)
    void action.write<LoadOrderResult>(`/api/manifest/aircraft/${encodeURIComponent(aircraftId)}/load-order`, { order, undoId }, {
      success: '',
      missingRouteMessage: 'This hub does not support load reordering yet. Restart the hub from the current checkout, then reload this page.',
      done: response => {
        setPendingId(null)
        if (!response.undoId) return
        const moved = response.order.find(load => load.id === movedId)
        if (moved) setSettled({ id: movedId, version: moved.version })
        setNotice(moved ? `Load order saved. The moved load is now Load ${moved.sequence}.` : 'Load order saved.')
        if (!undoId) setReceipt({ aircraftId, movedId, response })
        else setReceipt({ aircraftId, movedId, response: { ...response, undoId: null } })
      },
      failed: () => {
        focusAfter.current = null
        setPendingId(null)
        setNotice('The load returned to its original position.')
        const node = column(movedId)
        if (node) spring(node, 'load-order-return', [{ scale: '1.025' }, { scale: '1' }], 'spatial-default', 'medium1')
      },
    })
  }

  function finish(draft: Draft, byKeyboard = false) {
    reset()
    const source = draft.before.findIndex(entry => entry.id === draft.load.id)
    if (draft.ids.indexOf(draft.load.id) === source) {
      setNotice('Load order unchanged.')
      return
    }
    if (byKeyboard) focusAfter.current = draft.load.id
    const versions = new Map(draft.before.map(entry => [entry.id, entry.version]))
    persist(draft.load.aircraftId, draft.ids.map(id => ({ id, version: versions.get(id)! })), draft.load.id)
  }

  function toggle(load: ManifestLoad) {
    if (!action.enabled || dragging.current) return
    const draft = current.current
    if (draft?.load.id === load.id) {
      finish(draft, true)
      return
    }
    show(forLoad(load, loads))
    setNotice(`Picked up Load ${load.sequence}. Use Left or Right to move, Space or Enter to drop, or Escape to cancel.`)
  }

  function keyboard(event: KeyboardEvent<HTMLButtonElement>, load: ManifestLoad) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (!event.repeat) toggle(load)
      return
    }
    const draft = current.current
    if (!draft || draft.load.id !== load.id || dragging.current) return
    if (event.key === 'Tab' || event.key === 'Escape') {
      if (event.key === 'Escape') event.preventDefault()
      reset()
      setNotice('Load reorder canceled.')
      return
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      const next = draft.ids.indexOf(load.id) + (event.key === 'ArrowLeft' ? -1 : 1)
      if (next >= 0 && next < draft.ids.length) position(draft, next)
    }
  }

  function findTarget(x: number) {
    const root = board.current
    const draft = current.current
    if (!root || !draft) return false
    const localX = x - root.getBoundingClientRect().left - root.clientLeft + root.scrollLeft
    const target = nodes().find(node => localX >= node.offsetLeft && localX < node.offsetLeft + node.offsetWidth)
    const load = loads.find(load => load.id === target?.dataset.motionColumn)
    if (!load) { setHoverReason(''); return false }
    if (!editableLoad(load.state) || load.aircraftId !== draft.load.aircraftId) {
      setHoverReason(!editableLoad(load.state) ? lockReason(load) : 'Choose an open load on the same aircraft.')
      return false
    }
    const slot = draft.before.findIndex(entry => entry.id === load.id)
    if (slot < 0) return false
    setHoverReason('')
    position(draft, slot)
    return true
  }

  function autoScroll() {
    const root = board.current
    const x = pointer.current
    if (!dragging.current) return
    if (root && x !== null) {
      const { left, right } = root.getBoundingClientRect()
      const margin = 48
      const speed = x < left + margin ? -Math.min(18, (left + margin - x) / 3)
        : x > right - margin ? Math.min(18, (x - right + margin) / 3) : 0
      if (speed) {
        const before = root.scrollLeft
        root.scrollLeft += speed
        if (before !== root.scrollLeft) dropAllowed.current = findTarget(x)
      }
    }
    frame.current = requestAnimationFrame(autoScroll)
  }

  function start(event: DragEvent<HTMLButtonElement>, load: ManifestLoad) {
    const node = column(load.id)
    if (!node || !action.enabled || action.dragging) { event.preventDefault(); return }
    event.stopPropagation()
    event.dataTransfer.setData(loadDragType, load.id)
    event.dataTransfer.effectAllowed = 'move'
    liftDragImage(node, event.nativeEvent)
    dragging.current = true
    show(forLoad(load, loads))
    setNotice(`Picked up Load ${load.sequence}.`)
    frame.current = requestAnimationFrame(autoScroll)
  }

  function over(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes(loadDragType)) return
    event.stopPropagation()
    pointer.current = event.clientX
    dropAllowed.current = findTarget(event.clientX)
    // Keep receiving drag events over gaps and locked columns for explanations and autoscroll.
    event.preventDefault()
    event.dataTransfer.dropEffect = dropAllowed.current ? 'move' : 'none'
  }

  function leave(event: DragEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
      pointer.current = null
      dropAllowed.current = false
      setHoverReason('')
    }
  }

  function drop(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes(loadDragType)) return
    event.preventDefault()
    event.stopPropagation()
    if (current.current && dropAllowed.current) finish(current.current)
    else end()
  }

  function end() {
    if (!dragging.current) return
    reset()
    setNotice('Load reorder canceled.')
  }

  function move(load: ManifestLoad, by: number) {
    const draft = forLoad(load, loads)
    const next = draft.ids.indexOf(load.id) + by
    if (next >= 0 && next < draft.ids.length) finish(atPosition(draft, next), true)
  }

  function undo() {
    if (!receipt?.response.undoId) return
    const versions = new Map(receipt.response.order.map(entry => [entry.id, entry.version]))
    persist(receipt.aircraftId, receipt.response.previous.map(entry => ({ id: entry.id, version: versions.get(entry.id)! })),
      receipt.movedId, receipt.response.undoId)
  }

  const snackbar = receipt && (receipt.response.undoId
    ? 'Loads reordered.' + (receipt.response.newBackToBackFlags
      ? ` ${receipt.response.newBackToBackFlags} new back-to-back ${plural(receipt.response.newBackToBackFlags, 'flag')}.` : '')
    : 'Previous load order restored.')
  return { preview, notice, pendingId, settled, hoverReason, snackbar, canUndo: Boolean(receipt?.response.undoId),
    toggle, keyboard, start, over, leave, drop, end, move, undo }
}

export type LoadOrderInteraction = ReturnType<typeof useLoadOrder>
