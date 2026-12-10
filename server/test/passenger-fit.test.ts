import { expect, it } from 'vitest'
import { passengerFit } from '../src/domain/passenger-fit.js'

const roster = [100, 200, 300].map((completedLb, index) => ({
  id: String(index), completedLb, committedLb: 0, tier: 1 as const, availability: 'available' as const,
}))
const passengers = [140, 170, 200, 230].map((weightLb, index) => ({
  id: String(index), weightLb, waitingAt: String(index), warnings: index === 3 ? ['Weight warning'] : [],
}))

it('complements instructor load and keeps warnings separate', () => {
  expect(roster.map(person => passengerFit(person, roster, passengers)[0].weightLb)).toEqual([230, 170, 140])
  expect(passengerFit(roster[0], roster, passengers)[0]).toMatchObject({
    bestFit: true,
    reason: 'Heaviest available. This instructor has carried the least weight among peers today.',
    warnings: ['Weight warning'],
  })
})

it('handles equal peers and single instructors or customers', () => {
  const equal = roster.map(person => ({ ...person, completedLb: 100 }))
  expect(passengerFit(equal[0], equal, passengers)[0].weightLb).toBe(170)
  expect(passengerFit(roster[0], [], passengers)[0].weightLb).toBe(170)
  expect(passengerFit(roster[0], [], passengers.slice(0, 1))[0].bestFit).toBe(true)
})

it('uses wait and ID for equal fit, with equal weights sharing a percentile', () => {
  const same = passengers.map(person => ({ ...person, weightLb: 170, waitingAt: person.id === '0' ? 'later' : 'early' }))
  expect(passengerFit(roster[1], roster, same).map(person => person.id)).toEqual(['1', '2', '3', '0'])
  expect(passengerFit(roster[0], roster, passengers)[0].id).toBe('3')
})

it('excludes unavailable and opt-in peers but includes a Tier 3 slot instructor', () => {
  const optIn = { ...roster[2], tier: 3 as const }
  const away = { ...roster[0], availability: 'unavailable' as const }
  expect(passengerFit(roster[1], [away, roster[1], optIn], passengers)[0].weightLb).toBe(170)
  expect(passengerFit(optIn, roster, passengers)[0].weightLb).toBe(140)
})
