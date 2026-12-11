import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { TrayPerson } from '../../shared/src/customers.js'

const preferenceKey = 'canopy.motion-mode'
const legacyKey = 'canopy.reduced-motion'
const motionQuery = '(prefers-reduced-motion: reduce)'
let movingScene: ViewTransition | undefined
export type MotionMode = 'system' | 'reduced' | 'full'

export function useMotionPreference() {
  const [mode, setMode] = useState<MotionMode>(() => {
    try {
      const saved = window.localStorage.getItem(preferenceKey)
      if (saved === 'full' || saved === 'reduced' || saved === 'system') return saved
      return window.localStorage.getItem(legacyKey) === 'true' ? 'reduced' : 'system'
    } catch { return 'system' }
  })
  useLayoutEffect(() => {
    const media = window.matchMedia(motionQuery)
    const apply = () => {
      const effective = media.matches || mode === 'reduced'
      document.documentElement.dataset.reducedMotion = String(effective)
      if (effective) {
        movingScene?.skipTransition()
        for (const animation of document.getAnimations()) {
          if (animation.id.startsWith('canopy-')) animation.cancel()
        }
      }
    }
    apply()
    media.addEventListener('change', apply)
    try {
      window.localStorage.setItem(preferenceKey, mode)
      window.localStorage.removeItem(legacyKey)
    } catch { /* Keep the setting for this session. */ }
    return () => media.removeEventListener('change', apply)
  }, [mode])
  return { mode, setMode }
}

export function reducedMotion() {
  return document.documentElement.dataset.reducedMotion === 'true' || window.matchMedia(motionQuery).matches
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

export function useTrayMotion(list: RefObject<HTMLUListElement | null>, people: object | undefined) {
  const previous = useRef<Map<string, TrayPosition> | null>(null)
  useLayoutEffect(() => {
    if (!people) return
    const listRect = list.current?.getBoundingClientRect()
    const next = new Map(Array.from(list.current?.querySelectorAll<HTMLElement>('[data-motion-block], [data-motion-cluster]') ?? [], node => {
      return [node.dataset.motionBlock ?? 'group:' + node.dataset.motionCluster, { node, rect: node.getBoundingClientRect() }]
    }))
    const before = previous.current
    previous.current = next
    if (!before || reducedMotion()) return

    for (const [id, { node, rect }] of next) {
      const old = before.get(id)
      if (!old) {
        tween(node, 'tray-enter', [{ opacity: 0, scale: '.9' }, { opacity: 1, scale: '1' }], 'short3', 'standard-decelerate')
      } else if (old.rect.left !== rect.left) {
        spring(node, 'tray-layout', [{ translate: `${old.rect.left - rect.left}px 0` },
          { translate: 'none' }], 'spatial-default', 'medium2')
      }
    }
    for (const [id, { node, rect }] of before) {
      if (!id.startsWith('group:') && node.closest('[data-motion-cluster]') &&
        !next.has('group:' + node.closest<HTMLElement>('[data-motion-cluster]')?.dataset.motionCluster)) continue
      if (next.has(id) || rect.bottom <= 0 || rect.top >= innerHeight) continue
      if (listRect && (rect.left >= listRect.right || rect.right <= listRect.left)) continue
      const clone = cloneAt(node, rect)
      clone.style.transformOrigin = 'left center'
      const animation = spring(clone, 'tray-exit', [{ opacity: 1, scale: '1 1' },
        { opacity: 0, scale: '0 1' }], 'spatial-default', 'medium1')
      if (animation) void animation.finished.then(() => clone.remove(), () => clone.remove())
      else clone.remove()
    }
  }, [list, people])
}

export function useSlowProgress(active: boolean) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    setSlow(false)
    if (!active) return
    const timer = window.setTimeout(() => setSlow(true), motionMs('short3'))
    return () => window.clearTimeout(timer)
  }, [active])
  return active && slow
}

export function useFeedback<T extends HTMLElement>(key: unknown, effect: 'roll' | 'fade' | 'success' | 'warning' | 'status') {
  const ref = useRef<T>(null)
  const last = useRef(key)
  useLayoutEffect(() => {
    const previous = last.current
    last.current = key
    const element = ref.current
    if (!element || previous === key) return
    if (reducedMotion()) {
      tween(element, 'feedback', [{ opacity: .72 }, { opacity: 1 }], 'short2')
    } else if (effect === 'roll') {
      tween(element, 'feedback', [{ translate: '0 .35em', opacity: .25 }, { translate: 'none', opacity: 1 }], 'short4')
    } else if (effect === 'success' || effect === 'warning') {
      const symbol = element.querySelector('.symbol')
      if (symbol && effect === 'success') {
        tween(symbol, 'draw-check', [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0)' }], 'short3')
      }
      const token = effect === 'success' ? '--success-container' : '--warning-container'
      tween(element, 'feedback', [{ backgroundColor: motionToken(token) }, { backgroundColor: 'transparent' }], 'medium1')
    } else {
      tween(element, 'feedback', [{ opacity: .5 }, { opacity: 1 }], effect === 'status' ? 'short4' : 'short3')
    }
  }, [key, effect])
  return ref
}

export function useMeter(value: number, maximum: number) {
  const ref = useRef<HTMLSpanElement>(null)
  const fraction = maximum ? Math.max(0, Math.min(1, value / maximum)) : 0
  const last = useRef(fraction)
  useLayoutEffect(() => {
    const node = ref.current
    const previous = last.current
    last.current = fraction
    if (!node || previous === fraction || reducedMotion()) return
    const active = node.getAnimations().some(animation => animation.id === 'canopy-meter')
    const start = active ? parseFloat(getComputedStyle(node).scale) : previous
    spring(node, 'meter', [{ scale: `${start} 1` }, { scale: `${fraction} 1` }], 'effects-default', 'short4')
  }, [fraction])
  return { ref, fraction }
}

export function useChartBar(fraction: number) {
  const ref = useRef<SVGRectElement>(null)
  const last = useRef(0)
  useLayoutEffect(() => {
    const node = ref.current
    const previous = last.current
    last.current = fraction
    if (!node || previous === fraction) return
    const active = node.getAnimations().some(animation => animation.id === 'canopy-chart-bar')
    const visible = active ? Number.parseFloat(getComputedStyle(node).scale) : previous
    spring(node, 'chart-bar', [{ scale: `${visible} 1` }, { scale: `${fraction} 1` }], 'effects-default', 'short4')
  }, [fraction])
  return ref
}

export function useChartSlice(length: number, offset: number) {
  const ref = useRef<SVGCircleElement>(null)
  const last = useRef({ length: 0, offset })
  useLayoutEffect(() => {
    const node = ref.current
    const previous = last.current
    last.current = { length, offset }
    if (!node || previous.length === length && previous.offset === offset) return
    const active = node.getAnimations().some(animation => animation.id === 'canopy-chart-slice')
    const style = active ? getComputedStyle(node) : null
    spring(node, 'chart-slice', [
      { strokeDasharray: style?.strokeDasharray ?? `${previous.length}px 1px`, strokeDashoffset: style?.strokeDashoffset ?? `${previous.offset}px` },
      { strokeDasharray: `${length}px 1px`, strokeDashoffset: `${offset}px` },
    ], 'effects-default', 'medium1')
  }, [length, offset])
  return ref
}

export function showResolution(element: HTMLElement, text: string, position = element.getBoundingClientRect()) {
  if (reducedMotion() || position.bottom < 0 || position.top > innerHeight || !position.width) return
  const ghost = document.createElement('div')
  ghost.className = 'motion-clone resolution-clone'
  ghost.setAttribute('aria-hidden', 'true')
  ghost.inert = true
  Object.assign(ghost.style, { left: `${position.left}px`, top: `${position.top}px`, width: `${position.width}px` })
  const icon = document.createElement('span')
  icon.className = 'symbol'
  icon.dataset.symbol = 'check'
  ghost.append(icon, text)
  document.body.append(ghost)
  tween(icon, 'draw-check', [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0)' }], 'short3')
  const exit = tween(ghost, 'resolved', [{ opacity: 1, scale: '1 1', offset: .55 }, { opacity: 0, scale: '1 0' }], 'medium1')
  void exit.finished.then(() => ghost.remove(), () => ghost.remove())
}

export function useResolutions(list: RefObject<HTMLElement | null>, identity: string | undefined, items: readonly unknown[] | undefined) {
  const before = useRef<{ identity?: string; nodes: Map<string, TrayPosition> }>({ nodes: new Map() })
  useLayoutEffect(() => {
    const next = new Map<string, TrayPosition>()
    for (const node of list.current?.querySelectorAll<HTMLElement>('[data-resolve-id]') ?? []) {
      next.set(node.dataset.resolveId!, { node, rect: node.getBoundingClientRect() })
    }
    if (identity === before.current.identity) {
      for (const [id, { node, rect }] of before.current.nodes) {
        if (!next.has(id)) showResolution(node, 'Blocker cleared', rect)
      }
    }
    before.current = { identity, nodes: next }
  }, [list, identity, items])
}

export function feedbackPress(target: HTMLElement, x: number, y: number) {
  if (reducedMotion() || target.matches(':disabled')) return
  const rect = target.getBoundingClientRect()
  const ripple = document.createElement('div')
  ripple.className = 'press-ripple-clip'
  ripple.inert = true
  ripple.setAttribute('aria-hidden', 'true')
  Object.assign(ripple.style, {
    left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`,
    color: getComputedStyle(target).color, borderRadius: getComputedStyle(target).borderRadius,
  })
  const wave = document.createElement('span')
  const radius = Math.hypot(rect.width, rect.height)
  Object.assign(wave.style, { width: `${radius * 2}px`, height: `${radius * 2}px`, left: `${x - rect.left - radius}px`, top: `${y - rect.top - radius}px` })
  ripple.append(wave)
  document.body.append(ripple)
  const effect = tween(wave, 'ripple', [{ scale: '0', opacity: .16 }, { scale: '1', opacity: 0 }], 'medium2', 'standard-decelerate')
  void effect.finished.then(() => ripple.remove(), () => ripple.remove())
}

export function pressShape(target: HTMLElement, pressed: boolean) {
  if (target.matches(':disabled') || target.classList.contains('secondary') || target.classList.contains('subtle') ||
    !target.matches('[data-variant="filled"],[data-variant="tonal"],[data-variant="fab"],[data-variant="extended-fab"]')) return
  const radius = motionToken(pressed ? '--shape-md'
    : target.matches('[data-variant="fab"],[data-variant="extended-fab"]') ? '--shape-lg' : '--shape-full')
  spring(target, 'shape', [{ borderRadius: getComputedStyle(target).borderRadius }, { borderRadius: radius }], 'spatial-fast', 'short4', true)
}

export function useRailMotion(root: RefObject<HTMLElement | null>) {
  const active = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const next = root.current?.querySelector<HTMLElement>('[aria-current="page"] .rail-indicator') ?? null
    const before = active.current
    active.current = next
    if (!before || !next || before === next || reducedMotion()) return
    const from = before.getBoundingClientRect()
    stopMotion(before, 'rail')
    const to = next.getBoundingClientRect()
    spring(next, 'rail', [{ translate: `${from.left - to.left}px ${from.top - to.top}px`,
      scale: `${from.width / to.width} ${from.height / to.height}` }, { translate: 'none', scale: 'none' }],
    'spatial-default', 'medium2')
  })
}

export function changeScene(update: () => void, mode: 'navigation' | 'theme' = 'navigation') {
  movingScene?.skipTransition()
  const root = document.documentElement
  root.toggleAttribute('data-theme-transition', mode === 'theme')
  if (reducedMotion() || !document.startViewTransition) {
    update()
    root.removeAttribute('data-theme-transition')
    return
  }
  const transition = document.startViewTransition(update)
  movingScene = transition
  const interrupt = () => transition.skipTransition()
  document.addEventListener('pointerdown', interrupt, true)
  document.addEventListener('keydown', interrupt, true)
  function clear() {
    document.removeEventListener('pointerdown', interrupt, true)
    document.removeEventListener('keydown', interrupt, true)
    if (movingScene === transition) {
      movingScene = undefined
      root.removeAttribute('data-theme-transition')
    }
  }
  void transition.ready.catch(() => { /* Interruption is expected. */ })
  void transition.finished.then(clear, clear)
}

export function leaveDialog(element: HTMLDialogElement) {
  if (reducedMotion() || !element.open) return
  const bounds = element.getBoundingClientRect()
  const snapshot = document.createElement('div')
  snapshot.className = `${element.className} motion-clone outgoing-dialog`
  snapshot.inert = true
  snapshot.setAttribute('aria-hidden', 'true')
  const content = element.cloneNode(true) as HTMLElement
  content.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'))
  snapshot.append(...content.childNodes)
  Object.assign(snapshot.style, { left: `${bounds.left}px`, top: `${bounds.top}px`, width: `${bounds.width}px`, height: `${bounds.height}px` })
  document.body.append(snapshot)
  const exit = tween(snapshot, 'dialog-out', [{ opacity: 1 }, { opacity: 0 }], 'short3', 'emphasized-accelerate')
  void exit.finished.then(() => snapshot.remove(), () => snapshot.remove())
}

export function toggleMotion(input: HTMLInputElement) {
  const element = input.closest('label')
  if (!element || reducedMotion()) return
  const thumb = element.querySelector('.switch-thumb')
  if (thumb) {
    const active = thumb.getAnimations().some(animation => animation.id === 'canopy-switch')
    const distance = motionToken('--switch-travel')
    const start = active ? getComputedStyle(thumb).translate : input.checked ? '0' : distance
    spring(thumb, 'switch', [{ translate: start }, { translate: input.checked ? distance : '0' }], 'spatial-fast', 'short4', true)
  } else {
    const check = element.querySelector('.choice-indicator, .segment-label') ?? element
    tween(check, 'selection', [{ opacity: .55 }, { opacity: 1 }], 'short3')
  }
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
