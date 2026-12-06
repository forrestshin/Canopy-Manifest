import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync('web/src/tokens.css', 'utf8')
const tokens = new Map([...source.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]))

function color(name: string): string {
  const value = tokens.get(name)
  if (!value) throw new Error(`Missing color token ${name}`)
  const reference = value.match(/^var\(--([\w-]+)\)$/)
  if (reference) return color(reference[1])
  if (!/^#[\da-f]{6}$/i.test(value)) throw new Error(`Expected a hex color for ${name}`)
  return value
}

function rgb(hex: string) {
  return hex.slice(1).match(/../g)!.map(part => parseInt(part, 16) / 255)
}

function luminance(hex: string) {
  return rgb(hex).map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
    .reduce((sum, channel, index) => sum + channel * [.2126, .7152, .0722][index], 0)
}

function contrast(a: string, b: string) {
  const [low, high] = [luminance(color(a)), luminance(color(b))].sort((left, right) => left - right)
  return (high + .05) / (low + .05)
}

const surfaces = ['surface', 'surface-low', 'surface-container', 'surface-high']
const blocks = ['instructor', 'tandem', 'media', 'fun', 'aff']

describe('Canopy design contrast', () => {
  const textPairs = [
    ['on-primary', 'primary'], ['on-primary-container', 'primary-container'],
    ['on-secondary', 'secondary'], ['on-tertiary', 'tertiary'],
    ['on-error', 'error'], ['on-error-container', 'error-container'],
    ['on-amber-container', 'amber-container'],
    ['on-primary', 'green-20'], ['green-90', 'green-20'], ['amber-container', 'green-20'],
    ...surfaces.flatMap(surface => [
      ['on-surface', surface], ['on-surface-variant', surface], ['primary', surface],
    ]),
    ['on-surface', 'primary-container'], ['on-surface-variant', 'primary-container'], ['primary', 'primary-container'],
    ...blocks.flatMap(type => [
      ['block-light-text', `block-${type}`], ['block-dark-text', `block-${type}-flagged`],
    ]),
  ]
  it.each(textPairs)('%s text on %s reaches 4.5:1', (foreground, background) => {
    expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5)
  })

  const boundaries = [
    ...surfaces.flatMap(surface => [['outline', surface], ['focus', surface]]),
    ['focus', 'focus-inner'], ['amber-outline', 'amber-container'], ['error', 'error-container'],
    ...blocks.flatMap(type => [
      ['focus', `block-${type}`], ['focus-inner', `block-${type}-flagged`],
      ['outline', `block-${type}`], ['surface-container', `block-${type}-flagged`],
      [`block-${type}`, `block-${type}-flagged`],
    ]),
  ]
  it.each(boundaries)('%s boundary against %s reaches 3:1', (boundary, adjacent) => {
    expect(contrast(boundary, adjacent)).toBeGreaterThanOrEqual(3)
  })

  it('keeps all five block families individually identifiable with text and distinct symbols', () => {
    const icons = readFileSync('web/src/block-design.ts', 'utf8')
    const names = [...icons.matchAll(/^  \w+: '(\w+)'/gm)].map(([, name]) => name)
    expect(new Set(names).size).toBe(5)
    for (const state of ['', '-flagged']) {
      const colors = blocks.map(type => rgb(color(`block-${type}${state}`)))
      for (const [index, first] of colors.entries()) {
        for (const second of colors.slice(index + 1)) {
          expect(Math.hypot(...first.map((channel, component) => channel - second[component]))).toBeGreaterThan(.06)
        }
      }
    }
  })
})
