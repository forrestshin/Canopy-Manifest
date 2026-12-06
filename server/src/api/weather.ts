import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'
import type { HubStatus } from '../../../shared/src/hub.js'
import type { createChangeWriter } from '../db/changes.js'
import { requireVersion } from '../db/changes.js'
import { ManifestError } from '../domain/manifest.js'
import type { TransitionGuard } from '../domain/manifest.js'
import { operationalText } from '../domain/operational-text.js'
import { objectSchema, revision } from './validation.js'

export function weatherStore(db: DatabaseSync) {
  const hold = db.prepare(`
    SELECT w.active, w.reason, s.name AS setBy, w.set_at AS setAt, w.version
    FROM weather_holds w LEFT JOIN staff s ON s.id = w.set_by WHERE w.id = 'current'
  `)
  function status(): HubStatus['weatherHold'] {
    const row = hold.get() as { active: number; reason: string | null; setBy: string | null; setAt: string | null; version: number }
    return { ...row, active: row.active === 1 }
  }
  const guard: TransitionGuard = (_load, next) => {
    if ((next === 'boarding' || next === 'airborne') && status().active) {
      throw new ManifestError(409, 'WEATHER_HOLD', 'Lift the weather hold before boarding or going airborne.')
    }
  }
  return { status, guard }
}

export function registerWeather(app: FastifyInstance, db: DatabaseSync, commit: ReturnType<typeof createChangeWriter>) {
  const weather = weatherStore(db)
  app.patch<{ Body: { version: number; active: boolean; reason?: string } }>('/api/weather-hold', {
    schema: { body: objectSchema({ version: revision, active: { type: 'boolean' }, reason: { type: 'string', maxLength: 140 } }, ['version', 'active']) },
  }, request => commit(request.session!.staffId, now => {
    const before = weather.status()
    requireVersion(before, request.body.version)
    if (before.active === request.body.active) {
      throw new ManifestError(409, 'HOLD_UNCHANGED', before.active ? 'The weather hold is already active.' : 'There is no active weather hold.')
    }
    if (request.body.active) {
      const reason = operationalText(db, request.body.reason, 140)
      if (!reason) throw new ManifestError(400, 'HOLD_REASON_REQUIRED', 'Enter the reason for the weather hold.')
      db.prepare(`
        UPDATE weather_holds SET active=1, reason=?, set_by=?, set_at=?, updated_at=?, version=version+1 WHERE id='current'
      `).run(reason, request.session!.staffId, now, now)
    } else {
      db.prepare("UPDATE weather_holds SET active=0, updated_at=?, version=version+1 WHERE id='current'").run(now)
    }
    const result = weather.status()
    const summary = (state: typeof before) => ({ active: state.active, setAt: state.setAt, reasonRecorded: !!state.reason })
    return { action: result.active ? 'weather_hold_set' : 'weather_hold_lifted', topic: 'weather',
      entityId: 'current', before: summary(before), after: summary(result), result }
  }))
}
