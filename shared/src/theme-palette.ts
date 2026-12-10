import { Hct, TonalPalette, argbFromHex, hexFromArgb } from '@material/material-color-utilities'

export const defaultThemeSeed = '#316347'
export const themePresets = [
  { name: 'Canopy green', seed: defaultThemeSeed },
  { name: 'Forest', seed: '#44632f' },
  { name: 'Teal', seed: '#006b62' },
  { name: 'Ocean', seed: '#266190' },
  { name: 'Indigo', seed: '#4d5099' },
  { name: 'Plum', seed: '#754c81' },
  { name: 'Clay', seed: '#954e38' },
  { name: 'Ochre', seed: '#806018' },
] as const

export const chartColorCount = 8
export const themeStateLayers = { hover: .08, focus: .1, pressed: .1, dragged: .16 } as const
const stateStrengths = new Set(Object.values(themeStateLayers))

export interface AppearanceSettings { seed: string; version: number }
export type ThemeTokens = Readonly<Record<string, string>>

export function normalizeThemeSeed(input: string) {
  const value = input.trim().toLowerCase()
  return /^#[a-f0-9]{6}$/.test(value) ? value : null
}

const role = (hue: number, chroma: number) => {
  const palette = TonalPalette.fromHueAndChroma((hue + 360) % 360, chroma)
  return (tone: number) => hexFromArgb(palette.tone(tone))
}
const fixedSeed = Hct.fromInt(argbFromHex(defaultThemeSeed))
const fixedGreen = role(fixedSeed.hue, Math.max(fixedSeed.chroma, 36))
const fixedAmber = role(75, 46)
const fixedError = role(25, 62)
const fixedColors: Record<string, string> = {
  error: fixedError(29), 'on-error': fixedError(100), 'error-container': fixedError(91), 'on-error-container': fixedError(18),
}
for (const [name, tone] of Object.entries({ success: fixedGreen, warning: fixedAmber, info: role(246, 35) })) {
  fixedColors[name] = tone(32)
  fixedColors[`on-${name}`] = tone(100)
  fixedColors[`${name}-container`] = tone(90)
  fixedColors[`on-${name}-container`] = tone(16)
}
const families = ['instructor', 'tandem', 'media', 'fun', 'aff']
const blockInputs: [number, number, number][] = [
  [250, 48, 88], [fixedSeed.hue, 46, 91], [305, 52, 94], [76, 62, 85], [9, 54, 89],
]
families.forEach((family, index) => {
  const [hue, chroma, light] = blockInputs[index]
  const tone = role(hue, chroma)
  fixedColors[`block-${family}`] = tone(light)
  fixedColors[`on-block-${family}`] = tone(13)
  fixedColors[`block-${family}-flagged`] = tone(32)
  fixedColors[`on-block-${family}-flagged`] = tone(100)
  fixedColors[`block-${family}-accent`] = tone(33)
})
export const fixedThemeTokens: ThemeTokens = Object.freeze(fixedColors)

function generatePalette(seed: string): ThemeTokens {
  const hct = Hct.fromInt(argbFromHex(seed))
  const turn = (hct.hue - fixedSeed.hue + 540) % 360 - 180
  const primary = role(hct.hue, Math.max(hct.chroma, 36))
  const neutral = role(81 + turn * .25, 10)
  const secondary = role(hct.hue, 16)
  const tertiary = role(75 + turn, 46)
  const colors: Record<string, string> = {
    primary: primary(31), 'on-primary': primary(100), 'primary-container': primary(90), 'on-primary-container': primary(16),
    secondary: secondary(33), 'on-secondary': secondary(100), 'secondary-container': secondary(88), 'on-secondary-container': secondary(15),
    tertiary: tertiary(33), 'on-tertiary': tertiary(100), 'tertiary-container': tertiary(88), 'on-tertiary-container': tertiary(16),
    surface: neutral(97), 'surface-dim': neutral(86), 'surface-bright': neutral(99),
    'surface-container-lowest': neutral(100), 'surface-container-low': neutral(98), 'surface-container': neutral(94),
    'surface-container-high': neutral(91), 'surface-container-highest': neutral(88),
    'on-surface': neutral(12), 'on-surface-variant': neutral(28), outline: neutral(44), 'outline-variant': neutral(76),
    'inverse-surface': neutral(20), 'inverse-on-surface': neutral(96), 'inverse-primary': primary(82),
    scrim: neutral(0), shadow: neutral(0), focus: primary(26), 'focus-inner': neutral(100),
  }
  for (const tone of [10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 99]) colors[`green-${tone}`] = primary(tone)
  for (const [level, tone] of [97, 96, 94, 92, 90, 88].entries()) colors[`tonal-${level}`] = neutral(tone)
  for (let index = 0; index < chartColorCount; index++) {
    const series = role(hct.hue + index * 137.508 % 360, 48)
    colors[`chart-dark-${index}`] = series(13)
    colors[`chart-light-${index}`] = series(49)
  }
  return { ...colors, ...fixedThemeTokens }
}

const surfaces = ['surface', 'surface-dim', 'surface-bright', 'surface-container-lowest', 'surface-container-low',
  'surface-container', 'surface-container-high', 'surface-container-highest', ...Array.from({ length: 6 }, (_, i) => `tonal-${i}`)]
const solid = ['primary', 'secondary', 'tertiary', 'error', 'success', 'warning', 'info']
const containers = solid.map(name => `${name}-container`)
const blockTones = families.flatMap(family => [`block-${family}`, `block-${family}-flagged`])
const textPairs = [
  ...[...solid, ...containers, ...blockTones].map(name => [`on-${name}`, name]),
  ['inverse-on-surface', 'inverse-surface'], ['inverse-primary', 'inverse-surface'],
  ...surfaces.flatMap(surface => ['on-surface', 'on-surface-variant', 'primary', 'error'].map(ink => [ink, surface])),
  ...containers.flatMap(container => ['on-surface', 'on-surface-variant'].map(ink => [ink, container])),
]
const series = Array.from({ length: chartColorCount }, (_, index) => [`chart-dark-${index}`, `chart-light-${index}`])
const boundaryPairs = [
  ...surfaces.flatMap(surface => ['outline', 'focus', ...solid, ...series.flat()].map(ink => [ink, surface])),
  ['focus', 'focus-inner'], ...['success', 'warning', 'error', 'info'].map(name => [name, `${name}-container`]),
  ...containers.flatMap(container => [['outline', container], ['focus', container]]),
  ...families.flatMap(family => [
    [`block-${family}-accent`, `block-${family}`], ['focus', `block-${family}`],
    ['focus-inner', `block-${family}-flagged`], [`block-${family}`, `block-${family}-flagged`],
    ...surfaces.map(surface => [`block-${family}-accent`, surface]),
  ]),
  ...series.flatMap(([dark]) => series.map(([, light]) => [dark, light])),
]

function channels(hex: string) {
  return [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255)
}

function luminance(rgb: number[]) {
  return rgb.reduce((sum, channel, index) => sum + [.2126, .7152, .0722][index] *
    (channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4), 0)
}

function ratio(first: number, second: number) {
  return (Math.max(first, second) + .05) / (Math.min(first, second) + .05)
}

export function themeContrastFailures(tokens: ThemeTokens): string[] {
  const rgb = Object.fromEntries(Object.entries(tokens).map(([key, hex]) => [key, channels(hex)]))
  const levels = Object.fromEntries(Object.entries(rgb).map(([key, color]) => [key, luminance(color)]))
  const failures = new Set<string>()
  for (const [ink, surface] of textPairs) {
    if (!(ratio(levels[ink], levels[surface]) >= 4.5)) failures.add(`${ink} on ${surface}`)
    for (const alpha of stateStrengths) {
      const tinted = rgb[surface]?.map((channel, index) => channel * (1 - alpha) + rgb[ink]?.[index] * alpha) ?? []
      if (!(ratio(levels[ink], luminance(tinted)) >= 4.5)) failures.add(`${ink} on ${surface} with a state layer`)
    }
  }
  for (const [ink, surface] of boundaryPairs) {
    if (!(ratio(levels[ink], levels[surface]) >= 3)) failures.add(`${ink} on ${surface}`)
  }
  return [...failures]
}

export const defaultThemeTokens = generatePalette(defaultThemeSeed)

export function themePalette(input: string): ThemeTokens | null {
  const seed = normalizeThemeSeed(input)
  if (!seed) return null
  const tokens = seed === defaultThemeSeed ? defaultThemeTokens : generatePalette(seed)
  return themeContrastFailures(tokens).length ? null : tokens
}
