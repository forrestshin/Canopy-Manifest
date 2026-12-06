import type { DatabaseSync } from 'node:sqlite'
import { operatingDay } from '../domain/workload.js'

export function seedReadiness(db: DatabaseSync, clock: Date) {
  const now = clock.toISOString()
  const settings = db.prepare("SELECT operating_day_start AS start FROM settings WHERE id='default'").get()
  const start = Date.parse(operatingDay(now, String(settings?.start ?? '00:00')).start)
  const sinceStart = clock.getTime() - start
  const insert = db.prepare(`
    INSERT INTO readiness_entries
      (id, kind, aircraft_id, status, started_at, ready_at, actor_id, status_actor_id, status_at, created_at, updated_at)
    VALUES (?, ?, 'demo-aircraft', ?, ?, ?, 'demo-dzm', 'demo-dzm', ?, ?, ?)
  `)
  const time = (offset: number) => new Date(clock.getTime() - offset).toISOString()
  const recent = time(Math.min(60000, sinceStart / 10))
  if (!db.prepare("SELECT 1 FROM readiness_entries WHERE kind='aircraft' AND aircraft_id='demo-aircraft'").get()) {
    insert.run('demo-aircraft-fueling', 'aircraft', 'fueling', null, null, recent, recent, recent)
  }
  if (!db.prepare("SELECT 1 FROM readiness_entries WHERE kind='fueling' AND aircraft_id='demo-aircraft'").get()) {
    const unit = Math.min(60000, Math.floor(sinceStart / 30))
    for (let index = 1; index <= 3; index++) {
      const began = time((36 - index * 9) * unit)
      const finished = time((36 - index * 9 - (index + 2)) * unit)
      insert.run(`demo-fueling-history-${index}`, 'fueling', 'ready', began, finished, finished, began, finished)
    }
    insert.run('demo-fueling-current', 'fueling', 'in_progress', recent, null, recent, recent, recent)
  }
}
