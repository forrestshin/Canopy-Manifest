import { expect, it } from 'vitest'
import { formatPrice, parsePriceDollars } from '../../shared/src/money.js'

it('parses dollar amounts exactly with an inclusive maximum', () => {
  for (const [value, cents] of [['249', 24900], ['249.5', 24950], ['249.50', 24950], ['$249.00', 24900],
    ['0.29', 29], ['$1,000,000.00', 100000000]] as const) expect(parsePriceDollars(value)).toBe(cents)
  for (const value of ['-1', '2.001', '1e3', '2,00', '1000000.01', '$']) expect(parsePriceDollars(value)).toBeNull()
  expect(formatPrice(24950)).toBe('$249.50')
})
