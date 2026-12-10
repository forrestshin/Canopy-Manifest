import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'
import { turnaroundStates } from '../../../shared/src/turnaround.js'
import type { TurnaroundState } from '../../../shared/src/turnaround.js'
import { createChangeWriter, requireVersion } from '../db/changes.js'
import { turnaroundStore } from '../db/turnaround.js'
import { ManifestError } from '../domain/manifest.js'
import { operationalText } from '../domain/operational-text.js'
import { identifier, integer, objectSchema, revision, text } from './validation.js'

type Configuration = { label: string; position: number; enabled: boolean; version: number }
export function registerTurnaround(app: FastifyInstance, db: DatabaseSync, commit: ReturnType<typeof createChangeWriter>) {
  const store = turnaroundStore(db)
  const params = objectSchema({ id: identifier })
  const config = objectSchema({ label: text(80), position: integer(1, 1000), enabled: { type: 'boolean' }, version: revision })

  app.get('/api/turnaround', () => store.view())
  app.patch<{ Params: { id: string }; Body: { version: number; state: TurnaroundState } }>('/api/turnaround/items/:id', {
    schema: { params, body: objectSchema({ version: revision, state: { enum: turnaroundStates } }) },
  }, request => commit(request.session!.staffId, () => {
    const current = store.view()
    requireVersion(current, request.body.version)
    const item = current.items.find(value => value.id === request.params.id && value.enabled)
    if (!item) throw new ManifestError(404, 'TURNAROUND_ITEM_NOT_FOUND', 'This checklist item is no longer enabled.')
    db.prepare('UPDATE turnaround_items SET state=?,version=version+1 WHERE id=?').run(request.body.state, item.id)
    store.revision()
    return { topic: 'turnaround', action: 'turnaround_item_changed', entityId: item.id,
      before: { state: item.state }, after: { state: request.body.state }, result: store.view() }
  }))
  app.post<{ Body: { version: number } }>('/api/turnaround/reset', {
    schema: { body: objectSchema({ version: revision }) },
  }, request => commit(request.session!.staffId, now => {
    requireVersion(store.view(), request.body.version)
    const audit = store.reset(now, null)
    return { ...audit, result: store.view() }
  }))

  function configure(actor: string, input: Configuration, existing?: string) {
    return commit(actor, () => {
      const current = store.view()
      requireVersion(current, input.version)
      const label = operationalText(db, input.label, 80)
      if (!label) throw new ManifestError(400, 'INVALID_TURNAROUND_LABEL', 'Enter an operational checklist label.')
      const before = current.items.find(item => item.id === existing)
      if (existing && !before) throw new ManifestError(404, 'TURNAROUND_ITEM_NOT_FOUND', 'This checklist item could not be found.')
      const id = existing ?? randomUUID()
      db.prepare(`
        INSERT INTO turnaround_items(id,label,position,enabled) VALUES(?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET label=excluded.label, position=excluded.position, enabled=excluded.enabled,
          state=CASE WHEN excluded.enabled=0 THEN 'unchecked' ELSE turnaround_items.state END,
          version=turnaround_items.version+1
      `).run(id, label, input.position, Number(input.enabled))
      store.revision()
      return { topic: 'turnaround', action: existing ? 'turnaround_item_configured' : 'turnaround_item_added', entityId: id,
        before: before ? { enabled: before.enabled, position: before.position, state: before.state } : null,
        after: { enabled: input.enabled, position: input.position, labelChanged: label !== before?.label }, result: store.view() }
    })
  }
  app.post<{ Body: Configuration }>('/api/admin/turnaround', { schema: { body: config } },
    request => configure(request.session!.staffId, request.body))
  app.patch<{ Params: { id: string }; Body: Configuration }>('/api/admin/turnaround/:id', { schema: { params, body: config } },
    request => configure(request.session!.staffId, request.body, request.params.id))
}
