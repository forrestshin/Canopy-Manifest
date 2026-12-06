import { hubTimeZone } from './hub.js'

const wallClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: hubTimeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export function denverLocal(value: string | Date) {
  const parts = Object.fromEntries(wallClock.formatToParts(new Date(value)).map(({ type, value }) => [type, value]))
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}

export function denverDay(value: string | Date) {
  return denverLocal(value).slice(0, 10)
}

export function fromDenverLocal(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || value < '1900') return null
  const wallAsUtc = Date.parse(`${value}Z`)
  if (!Number.isFinite(wallAsUtc)) return null

  // Sample either side of a possible offset transition, then round-trip candidates.
  const dayMs = 86_400_000
  const candidates = new Set<number>()
  for (const sample of [wallAsUtc - dayMs, wallAsUtc + dayMs]) {
    const offset = Date.parse(`${denverLocal(new Date(sample))}Z`) - sample
    const candidate = wallAsUtc - offset
    if (denverLocal(new Date(candidate)) === value) candidates.add(candidate)
  }
  return candidates.size > 0 ? new Date(Math.min(...candidates)).toISOString() : null
}

export function denverDayRange(day: string) {
  const start = fromDenverLocal(`${day}T00:00`)
  if (!start) return null
  const nextDay = new Date(Date.parse(`${day}T00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  const end = fromDenverLocal(`${nextDay}T00:00`)
  return end ? { start, end } : null
}
