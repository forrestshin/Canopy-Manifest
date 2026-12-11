import { readFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { openDatabase, writeTransaction } from '../src/db/connection.js'
import { migrate } from '../src/db/migrations.js'
import { seed } from '../src/seed/seed.js'

let db: DatabaseSync

beforeEach(async () => {
  db = openDatabase(':memory:')
  migrate(db)
  await seed(db, 'bookings')
  db.exec(`
    INSERT INTO loads (id, aircraft_id, sequence) VALUES
      ('first', 'demo-aircraft', 1), ('second', 'demo-aircraft', 2);
    INSERT INTO customers (id, name, phone, jump_type, booking_type, scheduled_at) VALUES
      ('tandem-1', 'Demo One', '555-0101', 'tandem', 'reservation', '2026-12-05T20:00:00.000Z'),
      ('tandem-2', 'Demo Two', '555-0102', 'tandem', 'walk_in', '2026-12-05T20:00:00.000Z');
  `)
})

afterEach(() => db.close())

function instructor(id: string, load: string, staff = 'demo-instructor-1') {
  db.prepare("INSERT INTO assignments (id, load_id, staff_id, block_type) VALUES (?, ?, ?, 'instructor')").run(id, load, staff)
}

function tandem(id: string, load: string, parent: string | null, customer = 'tandem-1', state = 'active') {
  db.prepare(`
    INSERT INTO assignments (id, load_id, customer_id, block_type, parent_assignment_id, state)
    VALUES (?, ?, ?, 'tandem_passenger', ?, ?)
  `).run(id, load, customer, parent, state)
}

it('makes migrations and seed repeatable while preserving modified values and the original account', async () => {
  const account = db.prepare('SELECT id, password_hash, version FROM accounts').get()
  db.exec("UPDATE aircraft SET seat_capacity = 19 WHERE id = 'demo-aircraft'")
  migrate(db)
  await seed(db, 'bookings')
  expect(db.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get()?.count).toBe(12)
  expect(db.prepare('SELECT COUNT(*) AS count FROM staff').get()?.count).toBe(7)
  expect(db.prepare("SELECT COUNT(*) AS count FROM customers WHERE id LIKE 'demo-customer-%'").get()?.count).toBe(13)
  expect(db.prepare('SELECT id, password_hash, version FROM accounts').get()).toEqual(account)
  expect(db.prepare('SELECT seat_capacity FROM aircraft').get()?.seat_capacity).toBe(19)
  expect(db.prepare('SELECT overweight_limit_lb, turnaround_min_samples FROM settings').get()).toEqual({
    overweight_limit_lb: 220, turnaround_min_samples: 3,
  })
})

it('requires a tandem parent that is an instructor on the same load', () => {
  instructor('parent', 'first')
  expect(() => tandem('missing', 'first', null)).toThrow(/CHECK/)
  expect(() => tandem('other-load', 'second', 'parent')).toThrow(/FOREIGN KEY/)
  expect(() => tandem('absent', 'first', 'absent')).toThrow(/FOREIGN KEY/)
  tandem('child', 'first', 'parent')
  expect(() => tandem('nested-in-child', 'first', 'child', 'tandem-2')).toThrow(/FOREIGN KEY/)
  expect(() => tandem('second-child', 'first', 'parent', 'tandem-2')).toThrow(/UNIQUE/)
  for (const block of ['instructor', 'media_flyer', 'fun_jumper', 'aff']) {
    expect(() => db.prepare(`
      INSERT INTO assignments (id, load_id, staff_id, block_type, parent_assignment_id)
      VALUES ('wrong', 'first', 'demo-instructor-2', ?, 'parent')
    `).run(block)).toThrow(/CHECK|Media flyer requires/)
  }
  expect(() => db.exec("UPDATE assignments SET block_type = 'media_flyer' WHERE id = 'parent'")).toThrow(/FOREIGN KEY|Media flyer requires/)
  expect(() => db.exec("DELETE FROM assignments WHERE id = 'parent'")).toThrow(/FOREIGN KEY/)

  writeTransaction(db, () => {
    db.exec("UPDATE assignments SET load_id = 'second' WHERE id IN ('child', 'parent')")
  })
  expect(db.prepare("SELECT load_id FROM assignments WHERE id = 'child'").get()?.load_id).toBe('second')
})

it('prevents simultaneous active assignments for staff and customers across loads', () => {
  instructor('parent', 'first')
  expect(() => instructor('duplicate-staff', 'second')).toThrow(/UNIQUE/)
  instructor('other-parent', 'second', 'demo-instructor-2')
  tandem('child', 'first', 'parent')
  expect(() => tandem('duplicate-customer', 'second', 'other-parent')).toThrow(/UNIQUE/)
  expect(() => db.exec("UPDATE loads SET state = 'completed' WHERE id = 'first'")).toThrow(/Close active assignments/)
  writeTransaction(db, () => {
    db.exec("UPDATE assignments SET state = 'completed' WHERE load_id = 'first'; UPDATE loads SET state = 'completed' WHERE id = 'first'")
  })
  tandem('later-jump', 'second', 'other-parent')
  instructor('later-instructor', 'second')
  expect(() => instructor('closed-load', 'first', 'demo-instructor-3')).toThrow(/requires an active load/)
})

it('allows one completion per tandem assignment and per load and passenger', () => {
  instructor('parent', 'first')
  instructor('other-parent', 'first', 'demo-instructor-2')
  tandem('child', 'first', 'parent', 'tandem-1', 'completed')
  tandem('alternate-child', 'first', 'other-parent', 'tandem-1', 'completed')
  const record = db.prepare(`
    INSERT INTO jump_completions (id, assignment_id, load_id, customer_id, instructor_id, passenger_weight_lb, completed_at)
    VALUES (?, ?, 'first', 'tandem-1', 'demo-instructor-1', 190, '2026-12-05T20:00:00.000Z')
  `)
  record.run('jump-1', 'child')
  expect(() => record.run('retry', 'child')).toThrow(/UNIQUE/)
  expect(() => record.run('alternate', 'alternate-child')).toThrow(/UNIQUE/)
  expect(db.prepare('SELECT COUNT(*) AS count FROM jump_completions').get()?.count).toBe(1)
})

it('stores money and weights as integers in strict tables', () => {
  expect(() => db.exec("INSERT INTO packages (id, name, price_cents) VALUES ('demo', 'Demo Package', 12.25)")).toThrow(/INTEGER/)
  expect(() => db.exec("UPDATE customers SET weight_lb = 180.5, weighed_at = '2026-12-05T20:00:00.000Z'")).toThrow(/INTEGER/)
})


it('preserves older tandem completion records when upgrading the schema', () => {
  const legacy = openDatabase(':memory:')
  try {
    legacy.exec(`
      CREATE TABLE schema_migrations (
        name TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      ) STRICT;
    `)
    for (const name of ['001-foundation.sql', '002-customers.sql']) {
      legacy.exec(readFileSync(new URL(`../src/db/migrations/${name}`, import.meta.url), 'utf8'))
      legacy.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(name)
    }
    legacy.exec(`
      INSERT INTO staff (id, name) VALUES ('legacy-staff', 'Legacy instructor');
      INSERT INTO customers (id, name, phone, jump_type, booking_type, scheduled_at)
        VALUES ('legacy-customer', 'Legacy customer', '303-555-0198', 'tandem', 'reservation', '2026-12-05T17:00:00.000Z');
      INSERT INTO aircraft (id, name, seat_capacity) VALUES ('legacy-aircraft', 'Legacy aircraft', 18);
      INSERT INTO loads (id, aircraft_id, sequence, state) VALUES ('legacy-load', 'legacy-aircraft', 1, 'completed');
      INSERT INTO assignments (id, load_id, staff_id, block_type, state)
        VALUES ('legacy-instructor', 'legacy-load', 'legacy-staff', 'instructor', 'completed');
      INSERT INTO assignments (id, load_id, customer_id, block_type, parent_assignment_id, state)
        VALUES ('legacy-passenger', 'legacy-load', 'legacy-customer', 'tandem_passenger', 'legacy-instructor', 'completed');
      INSERT INTO jump_completions (id, assignment_id, load_id, customer_id, instructor_id, passenger_weight_lb, completed_at)
        VALUES ('legacy-jump', 'legacy-passenger', 'legacy-load', 'legacy-customer', 'legacy-staff', 167, '2026-12-05T17:30:00.000Z');
    `)
    migrate(legacy)
    migrate(legacy)
    expect(legacy.prepare('SELECT id, block_type, passenger_weight_lb, completed_at FROM jump_completions').all()).toEqual([
      { id: 'legacy-jump', block_type: 'tandem_passenger', passenger_weight_lb: 167, completed_at: '2026-12-05T17:30:00.000Z' },
    ])
    expect(legacy.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  } finally {
    legacy.close()
  }
})
