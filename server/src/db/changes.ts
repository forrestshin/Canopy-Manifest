import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ChangeTopic } from '../../../shared/src/hub.js'
import { writeTransaction } from './connection.js'

type Summary = Readonly<Record<string, string | number | boolean | null | readonly Readonly<{ id: string; label: string; version: number }>[]>>

export class VersionConflict extends Error {
  constructor(readonly currentVersion: number) {
    super('This record changed. Refresh it and try again.')
  }
}

export function requireVersion(current: { version: number }, expectedVersion: number) {
  if (current.version !== expectedVersion) throw new VersionConflict(current.version)
}

export interface AuditEntry {
  action: string
  topic: ChangeTopic
  entityId: string
  before: Summary | null
  after: Summary | null
}

interface AuditChange<T> extends AuditEntry {
  result: T
  related?: AuditEntry[]
}

// Read and version-check inside write. Use allowlisted audit fields in the summaries.
export function createChangeWriter(db: DatabaseSync, publish: (topic: ChangeTopic) => void) {
  return function commitChange<T>(actorId: string, write: (now: string, groupId: string) => AuditChange<T> | { result: T; action?: undefined }): T {
    const change = writeTransaction(db, () => {
      const now = new Date().toISOString()
      const groupId = randomUUID()
      const change = write(now, groupId)
      if (change.action === undefined) return change
      const insert = db.prepare(`
        INSERT INTO audit_events
          (id, actor_id, occurred_at, action, entity, entity_id, before_summary, after_summary, created_at, updated_at, group_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      for (const entry of [change, ...(change.related ?? [])]) {
        insert.run(randomUUID(), actorId, now, entry.action, entry.topic, entry.entityId,
          entry.before && JSON.stringify(entry.before), entry.after && JSON.stringify(entry.after), now, now, groupId)
      }
      return change
    })
    if (change.action !== undefined) {
      for (const topic of new Set([change.topic, ...(change.related ?? []).map(entry => entry.topic)])) publish(topic)
    }
    return change.result
  }
}
