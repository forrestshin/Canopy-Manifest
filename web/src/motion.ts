import { useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { TrayPerson } from '../../shared/src/customers.js'

const preferenceKey = 'canopy.reduced-motion'

export function useMotionPreference() {
  const [reduced, setReduced] = useState(() => {
    try { return window.localStorage.getItem(preferenceKey) === 'true' } catch { return false }
  })
  useLayoutEffect(() => {
    document.documentElement.dataset.reducedMotion = String(reduced)
    try { window.localStorage.setItem(preferenceKey, String(reduced)) } catch { /* Keep the setting for this session. */ }
  }, [reduced])
  return { reduced, setReduced }
}

function reducedMotion() {
  return document.documentElement.dataset.reducedMotion === 'true' || window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function motionToken(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

function duration(name: string) {
  const value = motionToken(name)
  const amount = Number.parseFloat(value) || 0
  return value.endsWith('ms') ? amount : amount * 1000
}

function cloneAt(element: HTMLElement, rect: DOMRect) {
  const clone = element.cloneNode(true) as HTMLElement
  clone.removeAttribute('id')
  clone.querySelectorAll('[id]').forEach(child => child.removeAttribute('id'))
  clone.classList.add('motion-clone')
  clone.setAttribute('aria-hidden', 'true')
  clone.inert = true
  Object.assign(clone.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` })
  document.body.append(clone)
  return clone
}

export function liftDragImage(element: HTMLElement, event: DragEvent) {
  if (reducedMotion() || !event.dataTransfer) return
  const rect = element.getBoundingClientRect()
  const clone = cloneAt(element, rect)
  clone.classList.add('drag-ghost')
  event.dataTransfer.setDragImage(clone, event.clientX - rect.left, event.clientY - rect.top)
  requestAnimationFrame(() => clone.remove())
}

export type Point = { x: number; y: number }

export function returnBlock(id: string, point?: Point) {
  if (!point || reducedMotion()) return
  const element = document.querySelector<HTMLElement>(`[data-motion-block="${CSS.escape(id)}"]`)
  if (!element) return
  const rect = element.getBoundingClientRect()
  const clone = cloneAt(element, rect)
  clone.dataset.motionReturn = 'true'
  const animation = clone.animate([
    { transform: `translate(${point.x - rect.left - rect.width / 2}px, ${point.y - rect.top - rect.height / 2}px) scale(.99)`, opacity: .88 },
    { transform: 'translate(0, 0) scale(1)', opacity: .25 },
  ], { duration: duration('--motion-long'), easing: motionToken('--ease-standard') })
  void animation.finished.then(() => clone.remove(), () => clone.remove())
}

interface TrayPosition { node: HTMLElement; rect: DOMRect }

export function useTrayMotion(list: RefObject<HTMLUListElement | null>, people: TrayPerson[] | undefined) {
  const previous = useRef<Map<string, TrayPosition> | null>(null)
  useLayoutEffect(() => {
    if (!people) return
    const listRect = list.current?.getBoundingClientRect()
    const next = new Map(Array.from(list.current?.children ?? [], element => {
      const node = element as HTMLElement
      return [node.dataset.motionBlock!, { node, rect: node.getBoundingClientRect() }]
    }))
    const before = previous.current
    previous.current = next
    if (!before || reducedMotion()) return

    const timing = { duration: duration('--motion-medium'), easing: motionToken('--ease-standard') }
    for (const [id, { node, rect }] of next) {
      const old = before.get(id)
      if (!old) {
        node.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'translateY(0)' }], timing)
      } else if (old.rect.left !== rect.left) {
        node.animate([{ transform: `translateX(${old.rect.left - rect.left}px)` }, { transform: 'translateX(0)' }], timing)
      }
    }
    for (const [id, { node, rect }] of before) {
      if (next.has(id) || rect.bottom <= 0 || rect.top >= innerHeight) continue
      if (listRect && (rect.left >= listRect.right || rect.right <= listRect.left)) continue
      const clone = cloneAt(node, rect)
      const animation = clone.animate([
        { opacity: 1, transform: 'scaleX(1)' },
        { opacity: 0, transform: 'scaleX(.78) translateY(-4px)' },
      ], { duration: duration('--motion-short'), easing: motionToken('--ease-exit') })
      void animation.finished.then(() => clone.remove(), () => clone.remove())
    }
  }, [list, people])
}

export function useLiveHighlights(snapshot: Map<string, string>, localId?: string) {
  const previous = useRef(snapshot)
  const expirations = useRef(new Map<string, number>())
  const [highlights, setHighlights] = useState<ReadonlySet<string>>(new Set())
  useLayoutEffect(() => {
    const before = previous.current
    previous.current = snapshot
    const changed = before.size ? [...snapshot].filter(([id, value]) => id !== localId && before.get(id) !== value) : []
    if (!changed.length) return
    setHighlights(current => new Set([...current, ...changed.map(([id]) => id)]))
    for (const [id] of changed) {
      window.clearTimeout(expirations.current.get(id))
      expirations.current.set(id, window.setTimeout(() => {
        expirations.current.delete(id)
        setHighlights(current => new Set([...current].filter(item => item !== id)))
      }, duration('--motion-highlight')))
    }
  }, [snapshot, localId])
  useLayoutEffect(() => () => {
    for (const timer of expirations.current.values()) window.clearTimeout(timer)
  }, [])
  return highlights
}
