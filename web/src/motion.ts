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

export function reducedMotion() {
  return document.documentElement.dataset.reducedMotion === 'true' || window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function motionToken(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

function duration(name: string) {
  const value = motionToken(name)
  const amount = Number.parseFloat(value) || 0
  return value.endsWith('ms') ? amount : amount * 1000
}

type Duration = 'short1' | 'short2' | 'short3' | 'short4' | 'medium1' | 'medium2' | 'medium3' | 'medium4' | 'long1' | 'long2'
type Easing = 'standard' | 'standard-decelerate' | 'standard-accelerate' | 'emphasized-decelerate' | 'emphasized-accelerate'
type Spring = `${'spatial' | 'effects'}-${'fast' | 'default' | 'slow'}`

export const motionMs = (token: Duration) => duration(`--duration-${token}`)

const running = new WeakMap<Element, Map<string, Animation>>()
export function stopMotion(element: Element, channel: string) {
  running.get(element)?.get(channel)?.cancel()
}

export function playMotion(element: Element, channel: string, frames: Keyframe[], timing: KeyframeAnimationOptions) {
  stopMotion(element, channel)
  const active = running.get(element) ?? new Map<string, Animation>()
  running.set(element, active)
  const animation = element.animate(frames, timing)
  animation.id = `canopy-${channel}`
  active.set(channel, animation)
  function clear() {
    if (active.get(channel) === animation) active.delete(channel)
  }
  void animation.finished.then(clear, clear)
  return animation
}

export function tween(element: Element, channel: string, frames: Keyframe[], time: Duration, ease: Easing = 'standard') {
  return playMotion(element, channel, frames, { duration: motionMs(time), easing: motionToken(`--ease-${ease}`) })
}

// Build a discrete easing curve once per token set. The compositor plays it without a JS frame loop.
const springs = new Map<string, string>()
export function spring(element: Element, channel: string, frames: Keyframe[], preset: Spring, time: Duration, overshoot = false) {
  if (reducedMotion()) return
  const ms = motionMs(time)
  const stiffness = Number(motionToken(`--spring-${preset}-stiffness`))
  const ratio = Number(motionToken(`--spring-${preset}-damping`))
  const mass = Number(motionToken('--spring-mass'))
  const key = [ms, stiffness, ratio, mass, overshoot].join(':')
  let easing = springs.get(key)
  if (!easing) {
    const frequency = Math.sqrt(stiffness / mass)
    const damped = frequency * Math.sqrt(Math.max(0, 1 - ratio * ratio))
    const curve = Array.from({ length: 31 }, (_, index) => {
      if (index === 30) return 1
      const t = ms * index / 30000
      const envelope = Math.exp(-ratio * frequency * t)
      const response = damped
        ? Math.cos(damped * t) + ratio * frequency / damped * Math.sin(damped * t)
        : 1 + frequency * t
      const value = 1 - envelope * response
      return Number((overshoot && preset.startsWith('spatial') ? value : Math.max(0, Math.min(1, value))).toFixed(4))
    })
    easing = `linear(${curve.join(',')})`
    springs.set(key, easing)
  }
  return playMotion(element, channel, frames, { duration: ms, easing })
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
  if (!event.dataTransfer) return
  stopMotion(element, 'drop')
  const rect = element.getBoundingClientRect()
  const clone = cloneAt(element, rect)
  clone.classList.add('drag-ghost')
  if (!reducedMotion()) {
    clone.style.transform = 'scale(1.03)'
    const siblings = Array.from(element.parentElement?.children ?? [])
    for (const sibling of [siblings[siblings.indexOf(element) - 1], siblings[siblings.indexOf(element) + 1]]) {
      if (sibling instanceof HTMLElement && sibling.hasAttribute('data-motion-block')) {
        spring(sibling, 'drag-gap', [{ translate: '0 4px' }, { translate: 'none' }], 'spatial-default', 'medium1')
      }
    }
  }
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
  const animation = spring(clone, 'return', [
    { translate: `${point.x - rect.left - rect.width / 2}px ${point.y - rect.top - rect.height / 2}px` },
    { translate: 'none' },
  ], 'spatial-default', 'long1')
  if (animation) void animation.finished.then(() => clone.remove(), () => clone.remove())
  else clone.remove()
}

let dragTarget: HTMLElement | null = null
export function clearDropTarget() {
  const target = dragTarget
  dragTarget = null
  if (!target) return
  delete target.dataset.dropTarget
  delete target.dataset.dropReason
}

export function markDropTarget(target: HTMLElement, reason?: string) {
  if (dragTarget === target && target.dataset.dropReason === reason) return
  clearDropTarget()
  dragTarget = target
  target.dataset.dropTarget = reason ? 'invalid' : 'valid'
  if (reason) target.dataset.dropReason = reason
  const aperture = target.querySelector('[data-drop-aperture]')
  if (aperture && !reason) spring(aperture, 'aperture', [{ scale: '1 .3' }, { scale: '1 1' }], 'spatial-default', 'medium1')
}

export function leaveDropTarget(target: Element, next: EventTarget | null) {
  if (dragTarget === target && !(next instanceof Node && target.contains(next))) clearDropTarget()
}

export function settleBlock(element: HTMLElement, nested: boolean, point?: Point) {
  if (reducedMotion()) return
  const area = element.getBoundingClientRect()
  const offset = (distance: number) => Math.max(-32, Math.min(32, distance))
  const x = point ? offset(point.x - area.left - area.width / 2) : 0
  const y = point ? offset(point.y - area.top - area.height / 2) : 4
  return spring(element, 'drop', [
    { transform: `translate(${x}px, ${y}px) scale(${nested ? .96 : .98})` },
    { transform: 'none' },
  ], 'spatial-fast', 'medium2', true)
}

export function useLayoutSpring(root: RefObject<HTMLElement | null>, revision: unknown, selector: string) {
  const previous = useRef(new Map<string, Point>())
  useLayoutEffect(() => {
    const next = new Map<string, Point>()
    const children = Array.from(root.current?.children ?? []).flatMap(node => {
      if (!(node instanceof HTMLElement) || !node.matches(selector)) return []
      const key = node.dataset.motionBlock ?? node.dataset.motionColumn
      if (!key) return []
      const point = { x: node.offsetLeft, y: node.offsetTop }
      next.set(key, point)
      return [{ node, point, old: previous.current.get(key) }]
    })
    previous.current = next
    if (reducedMotion()) return
    for (const { node, point, old } of children) {
      if (old && (old.x !== point.x || old.y !== point.y)) {
        const current = getComputedStyle(node).translate
        const [runningX = 0, runningY = 0] = current.split(' ').map(value => parseFloat(value) || 0)
        spring(node, 'layout', [{ translate: `${old.x - point.x + runningX}px ${old.y - point.y + runningY}px` },
          { translate: 'none' }], 'spatial-default', 'medium2')
      }
    }
  }, [root, revision, selector])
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
        playMotion(node, 'tray', [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'translateY(0)' }], timing)
      } else if (old.rect.left !== rect.left) {
        playMotion(node, 'tray', [{ transform: `translateX(${old.rect.left - rect.left}px)` }, { transform: 'translateX(0)' }], timing)
      }
    }
    for (const [id, { node, rect }] of before) {
      if (next.has(id) || rect.bottom <= 0 || rect.top >= innerHeight) continue
      if (listRect && (rect.left >= listRect.right || rect.right <= listRect.left)) continue
      const clone = cloneAt(node, rect)
      const animation = playMotion(clone, 'tray-exit', [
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
  const [announcement, setAnnouncement] = useState({ sequence: 0, count: 0 })
  const [highlights, setHighlights] = useState<ReadonlySet<string>>(new Set())
  useLayoutEffect(() => {
    const before = previous.current
    previous.current = snapshot
    const changed = before.size ? [...snapshot].filter(([id, value]) => id !== localId && before.get(id) !== value) : []
    if (!changed.length) return
    setAnnouncement(current => ({ sequence: current.sequence + 1, count: changed.length }))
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
  return { highlights, announcement }
}
