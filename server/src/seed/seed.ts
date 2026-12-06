import type { DatabaseSync } from 'node:sqlite'
import { hashPassword } from '../api/auth.js'
import { writeTransaction } from '../db/connection.js'
import { demoCredentials } from './demo.js'
import { seedCustomers } from './customers.js'
import { seedReadiness } from './readiness.js'
import { seedManifest } from './manifest.js'

export async function seed(db: DatabaseSync, includeManifest = true) {
  const passwordHash = await hashPassword(demoCredentials.password)
  writeTransaction(db, () => {
    const insertStaff = db.prepare(`
      INSERT INTO staff (id, name, priority_tier)
      VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING
    `)
    const insertRole = db.prepare(`
      INSERT INTO staff_roles (id, staff_id, role)
      VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING
    `)
    insertStaff.run('demo-dzm', 'Morgan Vale', null)
    insertRole.run('demo-dzm-role', 'demo-dzm', 'dzm')
    for (const [id, name, tier] of [
      ['demo-instructor-1', 'Ellis Hart', 1],
      ['demo-instructor-2', 'Avery Moss', 2],
      ['demo-instructor-3', 'Rowan Finch', 3],
      ['demo-instructor-4', 'Drew Bishop', 1],
    ] as const) {
      insertStaff.run(id, name, tier)
      insertRole.run(`${id}-role`, id, 'instructor')
    }
    db.exec(`
      INSERT INTO staff (id, name, is_media_flyer) VALUES
        ('demo-media-1', 'Jules North', 1), ('demo-media-2', 'Sam Mercer', 1)
      ON CONFLICT(id) DO NOTHING
    `)
    const clock = new Date()
    seedCustomers(db, clock)
    db.prepare(`
      INSERT INTO accounts (id, username, password_hash, staff_id, role)
      VALUES ('demo-account', ?, ?, 'demo-dzm', 'dzm') ON CONFLICT(id) DO NOTHING
    `).run(demoCredentials.username, passwordHash)
    db.exec(`
      INSERT INTO aircraft (id, name, seat_capacity)
      VALUES ('demo-aircraft', 'Demo Aircraft', 18) ON CONFLICT(id) DO NOTHING;
      INSERT INTO settings (id) VALUES ('default') ON CONFLICT(id) DO NOTHING;
      INSERT INTO weather_holds (id) VALUES ('current') ON CONFLICT(id) DO NOTHING;
    `)
    db.exec(`
      INSERT INTO restrictions (id, staff_id, kind, weight_limit_lb) VALUES
        ('demo-back-to-back','demo-instructor-1','no_back_to_back',NULL),
        ('demo-max-passenger','demo-instructor-2','max_passenger_weight',205)
      ON CONFLICT(id) DO NOTHING
    `)
    if (includeManifest) {
      seedManifest(db, clock)
      seedReadiness(db, clock)
    }
  })
}
