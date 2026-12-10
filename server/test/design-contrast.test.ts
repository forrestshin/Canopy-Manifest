import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync('web/src/tokens.css', 'utf8')
const tokens = new Map([...source.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]))
const surfaces = ['surface', 'surface-dim', 'surface-bright', 'surface-container-lowest', 'surface-container-low',
  'surface-container', 'surface-container-high', 'surface-container-highest', ...Array.from({ length: 6 }, (_, i) => `tonal-${i}`)]
const types = ['instructor', 'tandem', 'media', 'fun', 'aff']
const solidRoles = ['primary', 'secondary', 'tertiary', 'error', 'success', 'warning', 'info']
const blocks = types.flatMap(type => [`block-${type}`, `block-${type}-flagged`])
const stateLayers = ['hover', 'focus', 'pressed', 'dragged'] as const

function rgb(name: string) {
  const value = tokens.get(name) ?? ''
  const reference = value.match(/^var\(--([\w-]+)\)$/)
  if (reference) return rgb(reference[1])
  if (!/^#[\da-f]{6}$/i.test(value)) throw new Error(`Expected a hex color for ${name}`)
  return value.slice(1).match(/../g)!.map(part => parseInt(part, 16) / 255)
}

function mix(overlay: number[], base: number[], opacity: number) {
  return base.map((channel, i) => channel * (1 - opacity) + overlay[i] * opacity)
}

function luminance(rgbValues: number[]) {
  return rgbValues.map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
    .reduce((sum, channel, index) => sum + channel * [.2126, .7152, .0722][index], 0)
}

function contrast(a: number[], b: number[]) {
  const [low, high] = [luminance(a), luminance(b)].sort((left, right) => left - right)
  return (high + .05) / (low + .05)
}

describe('Material 3 role and state contrast', () => {
  const pairs = [
    ...[...solidRoles, ...solidRoles.map(role => `${role}-container`), ...blocks].map(role => [`on-${role}`, role]),
    ['inverse-on-surface', 'inverse-surface'], ['inverse-primary', 'inverse-surface'],
    ...surfaces.flatMap(surface => ['on-surface', 'on-surface-variant', 'primary', 'error'].map(ink => [ink, surface])),
  ]

  it.each(pairs)('%s on %s stays above 4.5:1 through every state overlay', (ink, surface) => {
    const fg = rgb(ink)
    const bg = rgb(surface)
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5)
    for (const state of stateLayers) {
      const amount = parseFloat(tokens.get(`state-${state}`)!) / 100
      expect(contrast(fg, mix(fg, bg, amount)), state).toBeGreaterThanOrEqual(4.5)
    }
  })

  const boundaries = [
    ...surfaces.flatMap(surface => [['outline', surface], ['focus', surface]]),
    ['focus', 'focus-inner'], ['warning', 'warning-container'], ['error', 'error-container'], ['info', 'info-container'],
    ...types.flatMap(type => [
      [`block-${type}-accent`, `block-${type}`],
      ['focus', `block-${type}`], ['focus-inner', `block-${type}-flagged`],
      [`block-${type}`, `block-${type}-flagged`],
    ]),
  ]
  it.each(boundaries)('%s marks a 3:1 boundary on %s', (ink, surface) => {
    expect(contrast(rgb(ink), rgb(surface))).toBeGreaterThanOrEqual(3)
  })

  it('uses all four specified state strengths and the inactive-control tint', () => {
    expect(stateLayers.map(state => tokens.get(`state-${state}`))).toEqual(['8%', '10%', '10%', '16%'])
    expect(tokens.get('state-disabled')).toBe('38%')
  })

  it('distinguishes block families with tone, visible labels, and distinct symbols', () => {
    const icons = readFileSync('web/src/block-design.ts', 'utf8')
    const names = [...icons.matchAll(/^  \w+: '(\w+)'/gm)].map(([, name]) => name)
    expect(new Set(names).size).toBe(5)
    for (const state of ['', '-flagged']) {
      const colors = types.map(type => rgb(`block-${type}${state}`))
      for (const [index, first] of colors.entries()) {
        for (const second of colors.slice(index + 1)) {
          expect(Math.hypot(...first.map((channel, component) => channel - second[component]))).toBeGreaterThan(.06)
        }
      }
    }
  })
})
