import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Button, Icon } from './index.js'

export function AnchoredSurface({ anchor, id, open, onClose, children, className = '', role, label, portal = false }:
  { anchor: RefObject<HTMLElement | null>; id: string; open: boolean; onClose: () => void; children: ReactNode;
    className?: string; role?: string; label?: string; portal?: boolean }) {
  const surface = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const panel = surface.current
    const button = anchor.current
    if (!open || !panel || !button) return
    panel.showPopover()
    const position = () => {
      const rect = button.getBoundingClientRect()
      const gap = 8
      const below = window.innerHeight - rect.bottom - gap * 2
      const above = rect.top - gap * 2
      const height = Math.min(panel.scrollHeight + 2, window.innerHeight * .75, Math.max(gap, below, above))
      const width = panel.offsetWidth
      const flip = below < height && above > below
      panel.style.maxHeight = `${height}px`
      panel.style.left = `${Math.max(gap, Math.min(rect.left, window.innerWidth - width - gap))}px`
      panel.style.top = `${flip ? Math.max(gap, rect.top - height - gap) : rect.bottom + gap}px`
      panel.dataset.side = flip ? 'above' : 'below'
      panel.dataset.positioned = 'true'
    }
    position()
    const resize = new ResizeObserver(position)
    resize.observe(panel)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    panel.querySelector<HTMLElement>('[data-anchor-focus]')?.focus({ preventScroll: true })
    return () => {
      resize.disconnect()
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      if (panel.matches(':popover-open')) panel.hidePopover()
    }
  }, [open, anchor])
  if (!open) return null
  const contents = <div ref={surface} id={id} popover="auto"
    className={`load-state-popover ${className}`} role={role} aria-label={label}
    onToggle={event => { if (!event.currentTarget.matches(':popover-open')) onClose() }}
    onKeyDown={event => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
      anchor.current?.focus({ preventScroll: true })
    }}>{children}</div>
  return portal ? createPortal(contents, document.body) : contents
}

interface MenuOption {
  id: string
  label: string
  icon?: string
  reason?: string
}
export function AnchorMenu({ label, accessibleLabel, description, options, selected, active, onChoose, disabled, icon, buttonRef }:
  { label: ReactNode; accessibleLabel: string; description?: string; options: MenuOption[]; selected?: string;
    active?: boolean; onChoose: (id: string) => void; disabled?: boolean; icon?: string; buttonRef?: RefObject<HTMLButtonElement | null> }) {
  const id = useId()
  const internalAnchor = useRef<HTMLButtonElement>(null)
  const anchor = buttonRef ?? internalAnchor
  const [open, setOpen] = useState(false)
  const typed = useRef({ value: '', at: 0 })
  const selectedMenu = selected !== undefined
  const first = options.find(option => !option.reason)?.id
  function show() {
    typed.current = { value: '', at: 0 }
    setOpen(true)
  }
  return <>
    <Button ref={anchor} type="button" variant={active ? 'tonal' : 'outlined'} icon={icon} disabled={disabled}
      aria-label={accessibleLabel} aria-description={description} aria-expanded={open} aria-controls={open ? id : undefined}
      aria-haspopup={selectedMenu ? 'menu' : undefined} onClick={() => open ? setOpen(false) : show()}
      onKeyDown={event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); show() }
      }}>{label}<span className="state-chevron" aria-hidden="true" /></Button>
    <AnchoredSurface anchor={anchor} id={id} open={open} onClose={() => setOpen(false)} label={accessibleLabel}
      role={selectedMenu ? 'menu' : 'group'} className="load-state-menu">
      <div role={selectedMenu ? 'none' : undefined} className="anchored-menu-items" onKeyDown={event => {
        if (event.key === 'Tab') { setOpen(false); anchor.current?.focus(); return }
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
        if (!buttons.length) return
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
        let next: HTMLButtonElement | undefined
        if (event.key === 'ArrowDown') next = buttons[(index + 1) % buttons.length]
        else if (event.key === 'ArrowUp') next = buttons[(index + buttons.length - 1) % buttons.length]
        else if (event.key === 'Home') next = buttons[0]
        else if (event.key === 'End') next = buttons.at(-1)
        else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
          const now = performance.now()
          const value = (now - typed.current.at < 500 ? typed.current.value : '') + event.key.toLocaleLowerCase()
          typed.current = { value, at: now }
          next = buttons.find(button => button.textContent?.trim().toLocaleLowerCase().startsWith(value))
        }
        if (next) { event.preventDefault(); next.focus() }
      }}>
        {options.map(option => <div key={option.id} role={selectedMenu ? 'none' : undefined}>
          <Button type="button" variant="text" icon={option.icon} disabled={Boolean(option.reason)}
            role={selectedMenu ? 'menuitemradio' : undefined} aria-checked={selectedMenu ? selected === option.id : undefined}
            data-anchor-focus={option.id === first ? '' : undefined} tabIndex={-1}
            aria-describedby={option.reason ? `${id}-${option.id}` : undefined} onClick={() => {
              setOpen(false)
              anchor.current?.focus({ preventScroll: true })
              onChoose(option.id)
            }}>{selectedMenu && <span className="menu-check">{selected === option.id && <Icon name="check" />}</span>}{option.label}</Button>
          {option.reason && <p id={`${id}-${option.id}`} className="muted">{option.reason}</p>}
        </div>)}
      </div>
    </AnchoredSurface>
  </>
}
