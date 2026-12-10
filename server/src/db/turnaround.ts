import type { DatabaseSync } from 'node:sqlite'
import type { TurnaroundItem, TurnaroundView } from '../../../shared/src/turnaround.js'
import type { AuditEntry } from './changes.js'

export function turnaroundStore(db: DatabaseSync) {
  const cycle = () => db.prepare("SELECT version, reset_at AS resetAt, reset_load_id AS resetLoadId FROM turnaround_cycle WHERE id='current'")
    .get() as unknown as Omit<TurnaroundView, 'items'>
  const revision = () => db.prepare("UPDATE turnaround_cycle SET version=version+1 WHERE id='current'").run()
  const items = () => db.prepare('SELECT id,label,position,enabled,state,version FROM turnaround_items ORDER BY position,id')
    .all().map(row => ({ ...(row as unknown as TurnaroundItem), enabled: Boolean(row.enabled) }))
  const view = (): TurnaroundView => ({ ...cycle(), items: items() })

  function reset(now: string, loadId: string | null): AuditEntry {
    const before = cycle()
    db.prepare("UPDATE turnaround_items SET state='unchecked', version=version+1 WHERE state<>'unchecked'").run()
    db.prepare("UPDATE turnaround_cycle SET version=version+1, reset_at=?, reset_load_id=? WHERE id='current'").run(now, loadId)
    return { topic: 'turnaround', action: 'turnaround_reset', entityId: 'current',
      before: { ...before }, after: { ...cycle() } }
  }
  return { view, revision, reset }
}
