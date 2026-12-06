import React, { useEffect, useRef } from 'react'
import type { ComponentProps, ReactNode } from 'react'

export function Icon({ name }: { name: string }) {
  return <span className="symbol" data-symbol={name} aria-hidden="true" />
}

export function Button({ className = '', icon, children, ...props }: ComponentProps<'button'> & { icon?: string }) {
  return <button className={`button ${className}`} {...props}>{icon && <Icon name={icon} />}{children}</button>
}

export function ButtonLink({ icon, children, ...props }: ComponentProps<'a'> & { icon?: string }) {
  return <a className="button-link" {...props}>{icon && <Icon name={icon} />}{children}</a>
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

export function Dialog({ title, children, onDismiss, busy }: {
  title: string; children: ReactNode; onDismiss: () => void; busy: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    element.showModal()
    element.querySelector<HTMLElement>('[data-initial-focus]')?.focus()
    return () => element.close()
  }, [])
  return <dialog ref={dialog} className="ui-dialog" aria-label={title} onCancel={event => {
    event.preventDefault()
    if (!busy) onDismiss()
  }}>
    <h2>{title}</h2>{children}
  </dialog>
}

export function Menu({ label, children }: { label: string; children: ReactNode }) {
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
    <summary ref={trigger}><Icon name="tune" />{label}</summary>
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

export function TabLink({ children, href, selected, icon }: {
  children: ReactNode; href: string; selected: boolean; icon: string
}) {
  return <a href={href} aria-current={selected ? 'page' : undefined}><Icon name={icon} />{children}</a>
}

export function DataTable(props: ComponentProps<'table'>) {
  return <div className="table-scroll"><table className="customers-table" {...props} /></div>
}

export function EmptyMessage({ children }: { children: ReactNode }) {
  return <p className="muted empty-message">{children}</p>
}
