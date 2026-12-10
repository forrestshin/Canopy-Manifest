import { useEffect, useId, useRef, useState } from 'react'
import type { ComponentProps, ComponentPropsWithoutRef, CSSProperties, PointerEvent, ReactNode } from 'react'

type ButtonVariant = 'filled' | 'tonal' | 'outlined' | 'text' | 'icon' | 'fab' | 'extended-fab'

function ripple(event: PointerEvent<HTMLElement>) {
  const target = event.currentTarget
  const bounds = target.getBoundingClientRect()
  target.style.setProperty('--press-x', `${event.clientX - bounds.left}px`)
  target.style.setProperty('--press-y', `${event.clientY - bounds.top}px`)
}

export function Icon({ name, filled }: { name: string; filled?: boolean }) {
  return <span className="symbol" data-symbol={name} data-filled={filled || undefined} aria-hidden="true" />
}

export function Button({ className = '', icon, variant = 'filled', children, onPointerDown, ...props }:
ComponentProps<'button'> & { icon?: string; variant?: ButtonVariant }) {
  return <button className={`button state-layer ${className}`} data-variant={variant} {...props} onPointerDown={event => {
    ripple(event)
    onPointerDown?.(event)
  }}>{icon && <Icon name={icon} />}{children}</button>
}

export function ButtonLink({ icon, children, className = '', variant = 'filled', ...props }:
ComponentProps<'a'> & { icon?: string; variant?: ButtonVariant }) {
  return <a className={`button-link state-layer ${className}`} data-variant={variant} onPointerDown={ripple} {...props}>
    {icon && <Icon name={icon} />}{children}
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
  return <span className={`badge ${tone}`}><Icon name={icon} /><span>{children}</span></span>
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
  useEffect(() => { if (show) last.current = children }, [show, children])
  return <Notice {...props} hidden={!show}>{show ? children : last.current}</Notice>
}

export function Dialog({ title, children, onDismiss, busy, sheet = false }: {
  title: string; children: ReactNode; onDismiss: () => void; busy: boolean; sheet?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const trigger = document.activeElement
    element.showModal()
    element.querySelector<HTMLElement>('[data-initial-focus]')?.focus()
    return () => {
      element.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [])
  return <dialog ref={dialog} className={sheet ? "ui-dialog ui-side-sheet" : "ui-dialog"} aria-label={title} onCancel={event => {
    event.preventDefault()
    if (!busy) onDismiss()
  }}>
    <h2>{title}</h2>{children}
  </dialog>
}

export function Menu({ label, icon = 'tune', children }: { label: string; icon?: string; children: ReactNode }) {
  const trigger = useRef<HTMLElement>(null)
  const details = useRef<HTMLDetailsElement>(null)
  return <details ref={details} className="ui-menu" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
  }} onKeyDown={event => {
    if (event.key !== 'Escape' || !details.current?.open) return
    event.stopPropagation()
    details.current.open = false
    trigger.current?.focus()
  }}>
    <summary className="state-layer" onPointerDown={ripple} ref={trigger}><Icon name={icon} />{label}</summary>
    <div className="menu-surface">{children}</div>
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
  return <nav aria-label="Main navigation" className="navigation-rail"><ul>{children}</ul></nav>
}

export function TopAppBar({ title, children, raised }: { title: string; children: ReactNode; raised: boolean }) {
  return <header className="top-app-bar" data-raised={raised || undefined}>
    <div className="app-bar-title"><span className="app-mark"><Icon name="airplanemode_active" /></span>{title}</div>
    <div className="app-bar-actions">{children}</div>
  </header>
}

export function DataTable(props: ComponentProps<'table'>) {
  return <div className="table-scroll"><table className="customers-table" {...props} /></div>
}

export function EmptyMessage({ children }: { children: ReactNode }) {
  return <p className="muted empty-message">{children}</p>
}

export function TextField({ label, supporting, error, leading, trailing, id, className = '', onInvalid, onInput, ...props }:
ComponentProps<'input'> & { label: string; supporting?: string; error?: string; leading?: string; trailing?: ReactNode }) {
  const fallback = useId()
  const fieldId = id ?? fallback
  const [invalid, setInvalid] = useState('')
  const problem = error ?? invalid
  const description = problem || supporting
  return <div className={`text-field ${className}`} data-error={Boolean(problem) || undefined}>
    <div className="text-field-outline">
      {leading && <Icon name={leading} />}
      <Input {...props} id={fieldId} aria-invalid={problem ? true : props['aria-invalid']} onInvalid={event => {
        if (event.currentTarget.validationMessage) setInvalid(event.currentTarget.validationMessage)
        onInvalid?.(event)
      }} onInput={event => {
        if (invalid) setInvalid(event.currentTarget.validationMessage)
        onInput?.(event)
      }}
        aria-describedby={[props['aria-describedby'], description ? `${fieldId}-support` : ''].filter(Boolean).join(' ') || undefined}
        placeholder={props.placeholder ?? ' '} />
      <label htmlFor={fieldId}>{label}</label>
      {trailing && <span className="field-trailing">{trailing}</span>}
    </div>
    {description && <p id={`${fieldId}-support`} className="field-support">
      {problem && <Icon name="warning" />}{description}
    </p>}
  </div>
}

export function Card({ as: Element = 'section', variant = 'filled', className = '', ...props }:
ComponentPropsWithoutRef<'section'> & { as?: 'section' | 'article' | 'div'; variant?: 'filled' | 'elevated' | 'outlined' }) {
  return <Element className={`ui-card hub-card ${className}`} data-variant={variant} {...props} />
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
      <input id={`${id}-${option.value}`} type="radio" name={name} value={option.value} disabled={option.disabled}
        defaultChecked={value === undefined ? defaultValue === option.value : undefined}
        checked={value === undefined ? undefined : value === option.value} onChange={() => onChange?.(option.value)} />
      <span className="segment-label">{option.label}</span>
    </label>)}</div>
  </fieldset>
}

export function Choice({ kind, label, ...props }:
Omit<ComponentProps<'input'>, 'type'> & { kind: 'switch' | 'checkbox' | 'radio'; label: ReactNode }) {
  return <label className={`choice state-layer choice-${kind}`} onPointerDown={ripple}>
    <Input {...props} type={kind === 'radio' ? 'radio' : 'checkbox'} role={kind === 'switch' ? 'switch' : undefined} />
    {kind === 'switch' && <span className="switch-track" aria-hidden="true" />}{label}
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

export function TableRow(props: ComponentProps<'tr'>) { return <tr {...props} className="ui-table-row" /> }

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
