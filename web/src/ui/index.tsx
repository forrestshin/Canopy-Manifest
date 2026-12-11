import { cloneElement, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentProps, ComponentPropsWithoutRef, CSSProperties, PointerEvent, ReactElement, ReactNode } from 'react'

import { feedbackPress, leaveDialog, motionMs, pressShape, toggleMotion, useFeedback, useMeter, useRailMotion } from '../motion.js'

type ButtonVariant = 'filled' | 'tonal' | 'outlined' | 'text' | 'icon' | 'fab' | 'extended-fab'

function ripple(event: PointerEvent<HTMLElement>) {
  const target = event.currentTarget
  const bounds = target.getBoundingClientRect()
  target.style.setProperty('--press-x', `${event.clientX - bounds.left}px`)
  target.style.setProperty('--press-y', `${event.clientY - bounds.top}px`)
  feedbackPress(target, event.clientX, event.clientY)
}

export function Icon({ name, filled }: { name: string; filled?: boolean }) {
  return <span className="symbol" data-symbol={name} data-filled={filled || undefined} aria-hidden="true" />
}

export function IconLabel({ icon, children, className = '' }:
  { icon: string; children: ReactNode; className?: string }) {
  return <span className={`icon-label ${className}`}><Icon name={icon} /><span>{children}</span></span>
}

export function Button({ className = '', icon, variant = 'filled', children, onPointerDown, onPointerUp, onPointerCancel, onPointerLeave, ...props }:
ComponentProps<'button'> & { icon?: string; variant?: ButtonVariant }) {
  return <button className={`button state-layer ${className}`} data-variant={variant} {...props} onPointerDown={event => {
    ripple(event)
    pressShape(event.currentTarget, true)
    onPointerDown?.(event)
  }} onPointerUp={event => {
    pressShape(event.currentTarget, false)
    onPointerUp?.(event)
  }} onPointerCancel={event => {
    pressShape(event.currentTarget, false)
    onPointerCancel?.(event)
  }} onPointerLeave={event => {
    if (event.buttons) pressShape(event.currentTarget, false)
    onPointerLeave?.(event)
  }}>{icon && <Icon name={icon} />}{children}</button>
}

export function ButtonLink({ icon, children, className = '', variant = 'filled', ...props }:
ComponentProps<'a'> & { icon?: string; variant?: ButtonVariant }) {
  return <a className={`button-link state-layer ${className}`} data-variant={variant}
    onPointerDown={event => { ripple(event); pressShape(event.currentTarget, true) }}
    onPointerUp={event => pressShape(event.currentTarget, false)}
    onPointerCancel={event => pressShape(event.currentTarget, false)} {...props}>
    {icon && <Icon name={icon} />}{variant === 'extended-fab' ? <span className="fab-label">{children}</span> : children}
  </a>
}

export function Input({ className = '', type, ...props }: ComponentProps<'input'>) {
  return <input className={`${type === 'checkbox' ? 'checkbox' : 'input'} ${className}`} type={type} {...props} />
}

export function Select({ className = '', ...props }: ComponentProps<'select'>) {
  return <select className={`input ${className}`} {...props} />
}

export function Badge({ icon, tone = 'good', children }: {
  icon: string; tone?: 'good' | 'neutral' | 'warning' | 'error'; children: ReactNode
}) {
  return <IconLabel className={`badge ${tone}`} icon={icon}>{children}</IconLabel>
}

export function Notice({ children, icon = 'warning', tone = 'warning', role, hidden }: {
  children: ReactNode; icon?: string; tone?: 'warning' | 'error' | 'success' | 'neutral'
  role?: 'alert' | 'status'; hidden?: boolean
}) {
  const isToast = tone === 'success' || tone === 'neutral'
  return <div className={`${isToast ? 'toast' : 'banner'} ${tone}`}
    data-notice-visible={hidden ? 'false' : 'true'} aria-hidden={hidden || undefined} role={role}>
    <Icon name={icon} /><div className="notice-content">{children}</div>
  </div>
}

export function AnimatedNotice({ show, children, ...props }: ComponentProps<typeof Notice> & { show: boolean }) {
  const last = useRef<ReactNode>(null)
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    setExpired(false)
    if (!show) return
    last.current = children
    if (props.tone !== 'success') return
    const timer = window.setTimeout(() => setExpired(true), motionMs('long2') * 10)
    return () => window.clearTimeout(timer)
  }, [show, children, props.tone])
  return <Notice {...props} hidden={!show || expired}>{show ? children : last.current}</Notice>
}

export function Dialog({ title, children, onDismiss, busy, sheet = false, anchor, className = '' }: {
  title: string; children: ReactNode; onDismiss: () => void; busy: boolean; sheet?: boolean; anchor?: HTMLElement | null; className?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const trigger = document.activeElement
    element.showModal()
    element.querySelector<HTMLElement>('[data-initial-focus]')?.focus()
    return () => {
      leaveDialog(element)
      element.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [])
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (!anchor?.isConnected) {
      element.style.removeProperty('inset-inline-start')
      element.style.removeProperty('inset-inline-end')
      element.style.removeProperty('margin-inline')
      return
    }
    const align = () => {
      if (!anchor?.isConnected) return
      const width = element.offsetWidth
      const { left, right } = anchor.getBoundingClientRect()
      const edge = Math.min(innerWidth - width - 16, Math.max(16, (left + right - width) / 2))
      element.style.insetInlineStart = Math.max(0, edge) + 'px'
      element.style.insetInlineEnd = 'auto'
      element.style.marginInline = '0'
    }
    align()
    window.addEventListener('resize', align)
    return () => window.removeEventListener('resize', align)
  }, [anchor])
  return <dialog ref={dialog} className={`ui-dialog${sheet ? ' ui-side-sheet' : ''} ${className}`} aria-label={title} onCancel={event => {
    event.preventDefault()
    if (!busy) onDismiss()
  }}>
    <h2>{title}</h2>{children}
  </dialog>
}

export function Menu({ label, icon = 'tune', children, accessibleLabel, mountOnOpen = false }:
{ label: string; icon?: string; children: ReactNode; accessibleLabel?: string; mountOnOpen?: boolean }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLElement>(null)
  const details = useRef<HTMLDetailsElement>(null)
  return <details ref={details} className="ui-menu" onToggle={event => setOpen(event.currentTarget.open)} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
  }} onKeyDown={event => {
    if (event.key !== 'Escape' || !details.current?.open) return
    event.stopPropagation()
    details.current.open = false
    trigger.current?.focus()
  }}>
    <summary aria-label={accessibleLabel} className="state-layer" onPointerDown={ripple} ref={trigger}><Icon name={icon} />{label}</summary>
    <div className="menu-surface">{(!mountOnOpen || open) && children}</div>
  </details>
}

export function AutofillList({ choices, disabled, onChoose }: {
  choices: { id: string; label: string }[]; disabled: boolean; onChoose: (id: string) => void
}) {
  return <ul className="candidate-list">
    {choices.map(choice => <li key={choice.id}>
      <Button type="button" className="secondary" disabled={disabled}
        onClick={() => onChoose(choice.id)}>{choice.label}</Button>
    </li>)}
  </ul>
}

export function RailLink({ children, href, selected, icon }: {
  children: ReactNode; href: string; selected: boolean; icon: string
}) {
  return <a className="rail-link state-layer" href={href} onPointerDown={ripple} aria-current={selected ? 'page' : undefined}>
    <span className="rail-indicator"><Icon name={icon} filled={selected} /></span><span>{children}</span>
  </a>
}

export function NavigationRail({ children }: { children: ReactNode }) {
  const rail = useRef<HTMLElement>(null)
  useRailMotion(rail)
  return <nav ref={rail} aria-label="Main navigation" className="navigation-rail"><ul>{children}</ul></nav>
}

export function TopAppBar({ title, children, raised }: { title: string; children: ReactNode; raised: boolean }) {
  const bar = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const node = bar.current
    if (!node) return
    const root = document.documentElement
    const measure = () => root.style.setProperty('--app-bar-actual', `${node.offsetHeight}px`)
    const observer = new ResizeObserver(measure)
    measure()
    observer.observe(node)
    return () => { observer.disconnect(); root.style.removeProperty('--app-bar-actual') }
  }, [])
  return <header ref={bar} className="top-app-bar" data-raised={raised || undefined}>
    <div className="app-bar-title"><span className="app-mark"><Icon name="airplanemode_active" /></span>{title}</div>
    <div className="app-bar-actions">{children}</div>
  </header>
}

export function DataTable({ className, ...props }: ComponentProps<'table'>) {
  return <div className="table-scroll"><table className={`customers-table ${className ?? ''}`} {...props} /></div>
}

export function EmptyMessage({ children }: { children: ReactNode }) {
  return <p className="muted empty-message">{children}</p>
}

export function Toolbar({ className = '', ...props }: ComponentProps<'div'>) {
  return <div className={`toolbar ${className}`} {...props} />
}

export function PageHeader({ title, actions, back, headingId }: {
  title: ReactNode; actions?: ReactNode; back?: ReactNode; headingId?: string
}) {
  return <header className="page-heading">
    <div>{back}<h1 id={headingId} tabIndex={headingId ? -1 : undefined}>{title}</h1></div>
    {actions && <Toolbar className="page-header-actions">{actions}</Toolbar>}
  </header>
}

export function FormRow({ children }: { children: ReactNode }) {
  return <div className="form-row">{children}</div>
}

export function FormRowActions({ children }: { children: ReactNode }) {
  return <div className="form-row-actions"><Toolbar>{children}</Toolbar></div>
}

type FieldDetails = { label: ReactNode; supporting?: string; error?: string; leading?: string; trailing?: ReactNode }
type LabeledControl = Pick<ComponentProps<'input'>, 'id' | 'aria-describedby' | 'aria-invalid'>

export function FormField({ label, supporting, error, leading, trailing, children, className = '' }:
FieldDetails & { children: ReactElement<LabeledControl>; className?: string }) {
  const fallbackId = useId()
  const id = children.props.id ?? fallbackId
  const description = error || supporting
  return <div className={`form-field ${className}`} data-error={Boolean(error) || undefined}>
    <label htmlFor={id} className="field-label">{label}</label>
    <div className="text-field-outline">
      {leading && <Icon name={leading} />}
      {cloneElement(children, { id, 'aria-invalid': error ? true : children.props['aria-invalid'],
        'aria-describedby': [children.props['aria-describedby'], description ? `${id}-support` : ''].filter(Boolean).join(' ') || undefined })}
      {trailing && <span className="field-trailing">{trailing}</span>}
    </div>
    {description && <p id={`${id}-support`} className="field-support">
      {error && <Icon name="warning" />}{description}
    </p>}
  </div>
}

export function TextField({ label, supporting, error, leading, trailing, className, onInvalid, onInput, ...props }:
ComponentProps<'input'> & FieldDetails) {
  const [invalid, setInvalid] = useState('')
  return <FormField label={label} supporting={supporting} error={error ?? invalid} leading={leading} trailing={trailing} className={className}>
    <Input {...props} onInvalid={event => {
      if (event.currentTarget.validationMessage) setInvalid(event.currentTarget.validationMessage)
      onInvalid?.(event)
    }} onInput={event => {
      if (invalid) setInvalid(event.currentTarget.validationMessage)
      onInput?.(event)
    }} />
  </FormField>
}

export function Card({ as: Element = 'section', variant = 'filled', className = '', ...props }:
ComponentPropsWithoutRef<'section'> & { as?: 'section' | 'article' | 'div'; variant?: 'filled' | 'elevated' | 'outlined' }) {
  return <Element className={`ui-card hub-card ${className}`} data-variant={variant} {...props} />
}

export function SectionCard({ className = '', ...props }: ComponentProps<typeof Card>) {
  return <Card variant="outlined" className={`section-card ${className}`} {...props} />
}

export function Chip({ kind, pressed, icon, children, ...props }:
ComponentProps<'button'> & { kind: 'assist' | 'filter' | 'input' | 'suggestion'; pressed?: boolean; icon?: string }) {
  return <Button {...props} type={props.type ?? 'button'} variant="outlined" className={`chip chip-${kind}`}
    icon={icon} aria-pressed={pressed}>{children}</Button>
}

export function Segmented({ name, label, options, defaultValue, value, disabled, onChange }: {
  name: string; label: string; options: readonly { value: string; label: string; disabled?: boolean }[]
  defaultValue?: string; value?: string; disabled?: boolean; onChange?: (value: string) => void
}) {
  const id = useId()
  return <fieldset className="segmented" disabled={disabled}>
    <legend>{label}</legend>
    <div>{options.map(option => <label key={option.value} className="segment state-layer" onPointerDown={ripple}>
      <input id={`${id}-${option.value}`} type="radio" name={name} value={option.value} aria-label={option.label} disabled={option.disabled}
        defaultChecked={value === undefined ? defaultValue === option.value : undefined}
        checked={value === undefined ? undefined : value === option.value} onChange={event => { toggleMotion(event.currentTarget); onChange?.(option.value) }} />
      <span className="segment-label">{option.label}</span>
    </label>)}</div>
  </fieldset>
}

export function Choice({ kind, label, onChange, ...props }:
Omit<ComponentProps<'input'>, 'type'> & { kind: 'switch' | 'checkbox' | 'radio'; label: ReactNode }) {
  return <label className={`choice state-layer choice-${kind}`} onPointerDown={ripple}>
    <Input {...props} type={kind === 'radio' ? 'radio' : 'checkbox'} role={kind === 'switch' ? 'switch' : undefined}
      onChange={event => { toggleMotion(event.currentTarget); onChange?.(event) }} />
    {kind === 'switch' ? <span className="switch-track" aria-hidden="true"><span className="switch-thumb" /></span>
      : <span className="choice-indicator" aria-hidden="true"><Icon name="check" /></span>}
    <span className="choice-label">{label}</span>
  </label>
}

export function SwatchChoice({ name, value, label, checked, onChange }:
  { name: string; value: string; label: string; checked: boolean; onChange: (value: string) => void }) {
  return <label className="choice swatch-choice state-layer">
    <Input type="radio" name={name} value={value} checked={checked}
      onChange={event => { toggleMotion(event.currentTarget); onChange(value) }} />
    <span className="swatch-sample" style={{ backgroundColor: value }} aria-hidden="true">
      {checked && <Icon name="check" />}
    </span>
    <span className="choice-label">{label}</span>
  </label>
}

export function TabLink({ children, href, selected }: { children: ReactNode; href: string; selected: boolean }) {
  return <a href={href} className="ui-tab state-layer" aria-current={selected ? 'page' : undefined} onPointerDown={ripple}>{children}</a>
}

export function ListItem({ children, onClick, disabled }: { children: ReactNode; onClick?: () => void; disabled?: boolean }) {
  return <li className="ui-list-item">{onClick
    ? <Button type="button" variant="text" disabled={disabled} onClick={onClick}>{children}</Button>
    : children}</li>
}

export function TableRow({ onPointerDown, ...props }: ComponentProps<'tr'>) {
  return <tr {...props} className="ui-table-row" onPointerDown={event => { ripple(event); onPointerDown?.(event) }} />
}

export function SideSheet(props: Omit<ComponentProps<typeof Dialog>, 'sheet'>) { return <Dialog {...props} sheet /> }

export function Snackbar({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <div className="ui-snackbar" role="status"><Icon name="check" /><span>{children}</span>{action}</div>
}

export function Tooltip({ label, details, icon = 'info' }: { label: string; details: string; icon?: string }) {
  const id = useId()
  const [dismissed, setDismissed] = useState(false)
  return <span className="ui-tooltip" data-dismissed={dismissed || undefined}
    onBlur={() => setDismissed(false)} onPointerLeave={() => setDismissed(false)}
    onKeyDown={event => { if (event.key === 'Escape') setDismissed(true) }}>
    <Button type="button" variant="icon" icon={icon} aria-label={label} aria-describedby={id} />
    <span role="tooltip" id={id}>{details}</span>
  </span>
}

export function Progress({ label, value, max = 100, circular = false, critical = false }:
{ label: string; value?: number; max?: number; circular?: boolean; critical?: boolean }) {
  const circle = circular && value !== undefined && max > 0
  return <progress aria-label={label} className={circular ? 'ui-progress circular' : 'ui-progress'}
    data-critical={critical || undefined} data-determinate={circle || undefined}
    style={circle ? { '--progress-percent': `${Math.max(0, Math.min(value / max, 1)) * 100}%` } as CSSProperties : undefined}
    value={value} max={max} />
}

export function Skeleton() { return <span className="ui-skeleton" aria-hidden="true" /> }

export function RollingValue({ value }: { value: number | string }) {
  const ref = useFeedback<HTMLSpanElement>(value, 'roll')
  return <span className="rolling-value" ref={ref}>{value}</span>
}

export function Meter({ label, value, max, critical }: { label: string; value: number; max: number; critical?: boolean }) {
  const { ref, fraction } = useMeter(value, max)
  return <div className="motion-meter" data-critical={critical || undefined}>
    <progress className="sr-only" aria-label={label} value={value} max={max} />
    <span ref={ref} style={{ '--meter-fraction': fraction } as CSSProperties} aria-hidden="true" />
  </div>
}
