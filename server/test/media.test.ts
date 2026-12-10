import { expect, it } from 'vitest'
import { customerMediaLetter, mediaLetter } from '../../shared/src/media.js'
import { openDatabase } from '../src/db/connection.js'
import { migrate } from '../src/db/migrations.js'

it('derives package letters and enforces video for a flyer', () => {
  expect(mediaLetter()).toBe('N')
  expect(mediaLetter({ photos: false, video: false, flyer: false })).toBe('N')
  expect(customerMediaLetter('tandem', null)).toBe('N')
  expect(customerMediaLetter('tandem_passenger', null)).toBe('N')
  for (const type of ['fun_jumper', 'aff', 'instructor', 'media_flyer'] as const) {
    expect(customerMediaLetter(type, { photos: true, video: true, flyer: true })).toBeNull()
  }
  expect(mediaLetter({ photos: true, video: false, flyer: false })).toBe('P')
  expect(mediaLetter({ photos: false, video: true, flyer: false })).toBe('V')
  expect(mediaLetter({ photos: true, video: true, flyer: false })).toBe('B')
  expect(mediaLetter({ photos: false, video: true, flyer: true })).toBe('U')
  const db = openDatabase(':memory:')
  try {
    migrate(db)
    expect(() => db.exec("INSERT INTO packages(id,name,price_cents,flyer) VALUES ('test','Invalid',0,1)")).toThrow(/CHECK constraint/)
  } finally { db.close() }
})

it('releases standalone editable flyers without deleting historical assignments or completions', async () => {
  const { readFileSync } = await import('node:fs')
  const { migrationNames } = await import('../src/db/migrations.js')
  const db = openDatabase(':memory:')
  try {
    db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)')
    for (const name of migrationNames().slice(0, 6)) {
      db.exec(readFileSync(new URL(`../src/db/migrations/${name}`, import.meta.url), 'utf8'))
      db.prepare('INSERT INTO schema_migrations(name) VALUES (?)').run(name)
    }
    db.exec(`
      INSERT INTO aircraft(id,name,seat_capacity) VALUES ('plane','Fictional aircraft',5);
      INSERT INTO staff(id,name,is_media_flyer) VALUES ('staff','Fictional flyer',1);
      INSERT INTO loads(id,aircraft_id,sequence,state) VALUES ('open','plane',1,'created'),('history','plane',2,'completed');
      INSERT INTO assignments(id,load_id,staff_id,block_type,state) VALUES
        ('floating','open','staff','media_flyer','active'),('historical','history','staff','media_flyer','completed');
      INSERT INTO jump_completions(id,assignment_id,load_id,block_type,completed_at)
        VALUES ('record','historical','history','media_flyer','2026-12-09T12:00:00Z');
    `)
    migrate(db)
    expect(db.prepare("SELECT state,media_parent_id FROM assignments WHERE id='floating'").get())
      .toEqual({ state: 'canceled', media_parent_id: null })
    expect(db.prepare("SELECT state,media_parent_id FROM assignments WHERE id='historical'").get())
      .toEqual({ state: 'completed', media_parent_id: null })
    expect(db.prepare("SELECT id FROM jump_completions WHERE assignment_id='historical'").get()?.id).toBe('record')
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  } finally { db.close() }
})
