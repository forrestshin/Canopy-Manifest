import { expect, it } from 'vitest'
import { plural } from '../../shared/src/plural.js'

it('uses singular for one and supports explicit irregular plurals', () => {
  expect([0, 1, 2].map(value => plural(value, 'jump'))).toEqual(['jumps', 'jump', 'jumps'])
  expect(plural(2, 'person', 'people')).toBe('people')
})
