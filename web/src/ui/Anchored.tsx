import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentProps, ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Button, Icon } from './index.js'

export function AnchoredSurface({ anchor, id, open, onClose, children, className = '', role, label, portal = false, native = false, onOpen }:
  { anchor: RefObject<HTMLElement | null>; id: string; open: boolean; onClose: () => void; children: ReactNode;
    className?: string; role?: string; label?: string; portal?: boolean; native?: boolean; onOpen?: () => void }) {
  const surface = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const panel = surface.current
    const button = anchor.current
    if (!open || !panel || !button) return
    if (!native && !panel.matches(':popover-open')) panel.showPopover()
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
    const content = panel.firstElementChild
    if (content) resize.observe(content)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    if (!panel.contains(document.activeElement) && (!native || document.activeElement === button)) {
      panel.querySelector<HTMLElement>('[data-anchor-focus]')?.focus({ preventScroll: true })
    }
    return () => {
      resize.disconnect()
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      if (!native && panel.matches(':popover-open')) panel.hidePopover()
    }
  }, [open, anchor, native])
  if (!native && !open) return null
  const contents = <div ref={surface} id={id} popover="auto"
    className={`load-state-popover ${className}`} role={role} aria-label={label}
    onToggle={event => {
      if (event.currentTarget.matches(':popover-open')) onOpen?.()
      else onClose()
    }}
    onKeyDown={event => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      if (native && event.currentTarget.matches(':popover-open')) event.currentTarget.hidePopover()
      onClose()
      anchor.current?.focus({ preventScroll: true })
    }}><div className="anchored-content">{children}</div></div>
  return portal ? createPortal(contents, document.body) : contents
}

interface MenuOption {
  id: string
  label: string
  icon?: string
  content?: ReactNode
  reason?: string
}
export function AnchorMenu({ label, accessibleLabel, description, options, selected, active, onChoose, disabled, icon, buttonRef, triggerProps, menuClassName }:
  { label: ReactNode; accessibleLabel: string; description?: string; options: MenuOption[]; selected?: string;
    active?: boolean; onChoose: (id: string) => void; disabled?: boolean; icon?: string; buttonRef?: RefObject<HTMLButtonElement | null>; menuClassName?: string
    triggerProps?: Pick<ComponentProps<typeof Button>, 'className' | 'onPointerEnter' | 'onPointerLeave' | 'onFocus' | 'onBlur' | 'onClick' | 'onKeyDown'> }) {
  const id = useId()
  const internalAnchor = useRef<HTMLButtonElement>(null)
  const anchor = buttonRef ?? internalAnchor
  const [open, setOpen] = useState(false)
  const typed = useRef({ value: '', at: 0 })
  const selectedMenu = selected !== undefined
  const first = options.find(option => !option.reason)?.id
  function menu() { return document.getElementById(id) }
  function showSelection() {
    typed.current = { value: '', at: 0 }
    const panel = menu()
    // A light-dismiss can close the browser popover before React receives its toggle event.
    if (selectedMenu && panel && !panel.matches(':popover-open')) {
      panel.showPopover()
      panel.querySelector<HTMLElement>('[data-anchor-focus]')?.focus({ preventScroll: true })
    }
    setOpen(true)
  }
  function close() {
    const panel = menu()
    if (panel?.matches(':popover-open')) panel.hidePopover()
    setOpen(false)
  }
  return <>
    <Button {...triggerProps} ref={anchor} type="button" variant={active ? 'tonal' : 'outlined'} icon={icon} disabled={disabled}
      aria-label={accessibleLabel} aria-description={description} aria-expanded={open} aria-controls={id}
      aria-haspopup={selectedMenu ? 'menu' : undefined} popoverTarget={selectedMenu ? undefined : id}
      onClick={event => {
        triggerProps?.onClick?.(event)
        if (selectedMenu) menu()?.matches(':popover-open') ? close() : showSelection()
      }}
      onKeyDown={event => {
        triggerProps?.onKeyDown?.(event)
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        event.preventDefault()
        if (selectedMenu) {
          showSelection()
          return
        }
        const panel = menu()
        if (panel && !panel.matches(':popover-open')) panel.showPopover()
      }}>{label}<span className="state-chevron" aria-hidden="true" /></Button>
    <AnchoredSurface native={!selectedMenu} anchor={anchor} id={id} open={open} onClose={() => setOpen(false)}
      onOpen={selectedMenu ? undefined : showSelection}
      label={selectedMenu ? accessibleLabel : 'Load state options'}
      role={selectedMenu ? 'menu' : 'group'} className={`load-state-menu ${menuClassName ?? ''}`}>
      <div role={selectedMenu ? 'none' : undefined} className="anchored-menu-items" onKeyDown={event => {
        if (selectedMenu && event.key === 'Tab') { close(); anchor.current?.focus(); return }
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
          next = buttons.find(button => button.dataset.menuLabel?.toLocaleLowerCase().startsWith(value))
        }
        if (next) { event.preventDefault(); next.focus() }
      }}>
        {options.map(option => <div key={option.id} role={selectedMenu ? 'none' : undefined}>
          <Button type="button" variant="text" icon={option.icon} disabled={Boolean(option.reason)}
            role={selectedMenu ? 'menuitemradio' : undefined} aria-checked={selectedMenu ? selected === option.id : undefined}
            data-menu-label={option.label} data-anchor-focus={option.id === first ? '' : undefined} tabIndex={selectedMenu ? -1 : undefined}
            aria-describedby={option.reason ? `${id}-${option.id}` : undefined} onClick={() => {
              close()
              anchor.current?.focus({ preventScroll: true })
              onChoose(option.id)
            }}>{selectedMenu && <span className="menu-check">{selected === option.id && <Icon name="check" />}</span>}{option.content ?? option.label}</Button>
          {option.reason && <p id={`${id}-${option.id}`} className="muted">{option.reason}</p>}
        </div>)}
      </div>
    </AnchoredSurface>
  </>
}
