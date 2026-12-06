import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'
import { fromDenverLocal } from '../../../shared/src/denver-time.js'
import { aircraftStatuses } from '../../../shared/src/readiness.js'
import type { AircraftStatus, ReadinessKind } from '../../../shared/src/readiness.js'
import { readinessStore } from '../db/readiness.js'
import type { createChangeWriter } from '../db/changes.js'
import { ManifestError } from '../domain/manifest.js'
import { identifier, integer, objectSchema } from './validation.js'

interface Token { entryId: string | null; version: number }
type Params = { id: string }
const params = objectSchema({ id: identifier })
const token = { entryId: { ...identifier, type: ['string', 'null'] }, version: integer(0, Number.MAX_SAFE_INTEGER) }
const local = { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$' }

export function registerReadiness(app: FastifyInstance, db: DatabaseSync, commit: ReturnType<typeof createChangeWriter>) {
  const store = readinessStore(db)
  app.get('/api/readiness', () => store.view(new Date().toISOString()))

  app.patch<{ Params: Params; Body: Token & { status: AircraftStatus } }>('/api/readiness/aircraft/:id/status',
    { schema: { params, body: objectSchema({ ...token, status: { enum: aircraftStatuses } }) } },
    request => commit(request.session!.staffId, now => store.update({ kind: 'aircraft', id: request.params.id },
      request.body, { status: request.body.status }, request.session!.staffId, now)))

  app.post<{ Params: Params; Body: Token & { action: 'start' | 'finish' } }>('/api/readiness/fueling/:id/event',
    { schema: { params, body: objectSchema({ ...token, action: { enum: ['start', 'finish'] } }) } },
    request => commit(request.session!.staffId, now => store.update({ kind: 'fueling', id: request.params.id },
      request.body, { fuel: request.body.action }, request.session!.staffId, now)))

  app.post<{ Params: Params; Body: Token }>('/api/readiness/instructor/:id/ready',
    { schema: { params, body: objectSchema(token) } },
    request => commit(request.session!.staffId, now => store.update({ kind: 'instructor', id: request.params.id },
      request.body, { status: 'ready' }, request.session!.staffId, now)))

  app.patch<{ Params: Params & { kind: ReadinessKind }; Body: Token & { estimatedLocal: string | null } }>('/api/readiness/:kind/:id/estimate', {
    schema: { params: objectSchema({ id: identifier, kind: { enum: ['aircraft', 'fueling', 'instructor'] } }),
      body: objectSchema({ ...token, estimatedLocal: local }) },
  }, request => commit(request.session!.staffId, now => {
    const { estimatedLocal } = request.body
    const estimatedAt = estimatedLocal === null ? null : fromDenverLocal(estimatedLocal)
    if (estimatedLocal && !estimatedAt) throw new ManifestError(400, 'INVALID_ESTIMATE', 'Choose a real Denver date and time.')
    return store.update({ kind: request.params.kind, id: request.params.id }, request.body, { estimatedAt }, request.session!.staffId, now)
  }))
}
