import { expect, it } from 'vitest'
import { mediaLetter } from '../../shared/src/media.js'
import { openDatabase } from '../src/db/connection.js'
import { migrate } from '../src/db/migrations.js'

it('derives package letters and enforces video for a flyer', () => {
  expect(mediaLetter()).toBeNull()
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
