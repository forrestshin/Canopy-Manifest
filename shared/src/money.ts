export const maximumPriceCents = 100_000_000

export function parsePriceDollars(input: string): number | null {
  const match = /^\$?(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/.exec(input.trim())
  if (!match) return null
  const cents = Number(match[1].replaceAll(',', '') + (match[2] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(cents) && cents <= maximumPriceCents ? cents : null
}

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
export const formatPrice = (cents: number) => dollars.format(cents / 100)
