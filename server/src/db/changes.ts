import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ChangeTopic } from '../../../shared/src/hub.js'
import { writeTransaction } from './connection.js'

type Summary = Readonly<Record<string, string | number | boolean | null>>

export class VersionConflict extends Error {
  constructor(readonly currentVersion: number) {
    super('This record changed. Refresh it and try again.')
  }
}

export function requireVersion(current: { version: number }, expectedVersion: number) {
  if (current.version !== expectedVersion) throw new VersionConflict(current.version)
}

interface AuditChange<T> {
  action: string
  topic: ChangeTopic
  entityId: string
  before: Summary | null
  after: Summary | null
  result: T
}

// Read and version-check inside write. Use allowlisted audit fields in the summaries.
export function createChangeWriter(db: DatabaseSync, publish: (topic: ChangeTopic) => void) {
  return function commitChange<T>(actorId: string, write: (now: string) => AuditChange<T>): T {
    const change = writeTransaction(db, () => {
      const now = new Date().toISOString()
      const change = write(now)
      db.prepare(`
        INSERT INTO audit_events
          (id, actor_id, occurred_at, action, entity, entity_id, before_summary, after_summary, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(randomUUID(), actorId, now, change.action, change.topic, change.entityId,
        change.before && JSON.stringify(change.before), change.after && JSON.stringify(change.after), now, now)
      return change
    })
    publish(change.topic)
    return change.result
  }
}
