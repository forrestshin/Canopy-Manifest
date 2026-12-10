import { readFileSync, writeFileSync } from 'node:fs'
import { Hct, TonalPalette, argbFromHex, hexFromArgb } from '@material/material-color-utilities'

const seed = Hct.fromInt(argbFromHex('#316347'))
const palette = (hue, chroma) => {
  const tones = TonalPalette.fromHueAndChroma(hue, chroma)
  return tone => hexFromArgb(tones.tone(tone))
}
const green = palette(seed.hue, Math.max(seed.chroma, 36))
const neutral = palette(81, 10)
const secondary = palette(seed.hue, 16)
const tertiary = palette(75, 46)
const error = palette(25, 62)
const colors = {
  primary: green(31), 'on-primary': green(100), 'primary-container': green(90), 'on-primary-container': green(16),
  secondary: secondary(33), 'on-secondary': secondary(100), 'secondary-container': secondary(88), 'on-secondary-container': secondary(15),
  tertiary: tertiary(33), 'on-tertiary': tertiary(100), 'tertiary-container': tertiary(88), 'on-tertiary-container': tertiary(16),
  error: error(29), 'on-error': error(100), 'error-container': error(91), 'on-error-container': error(18),
  surface: neutral(97), 'surface-dim': neutral(86), 'surface-bright': neutral(99),
  'surface-container-lowest': neutral(100), 'surface-container-low': neutral(98), 'surface-container': neutral(94),
  'surface-container-high': neutral(91), 'surface-container-highest': neutral(88),
  'on-surface': neutral(12), 'on-surface-variant': neutral(28), outline: neutral(44), 'outline-variant': neutral(76),
  'inverse-surface': neutral(20), 'inverse-on-surface': neutral(96), 'inverse-primary': green(82),
  scrim: neutral(0), shadow: neutral(0), focus: green(26), 'focus-inner': neutral(100),
}
for (const tone of [10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 99]) colors[`green-${tone}`] = green(tone)
for (const [name, tone] of Object.entries({ success: green, warning: tertiary, info: palette(246, 35) })) {
  colors[name] = tone(32)
  colors[`on-${name}`] = tone(100)
  colors[`${name}-container`] = tone(90)
  colors[`on-${name}-container`] = tone(16)
}
for (const [name, hue, chroma, light] of [
  ['instructor', 250, 48, 88], ['tandem', seed.hue, 46, 91], ['media', 305, 52, 94],
  ['fun', 76, 62, 85], ['aff', 9, 54, 89],
]) {
  const tone = palette(hue, chroma)
  colors[`block-${name}`] = tone(light)
  colors[`on-block-${name}`] = tone(13)
  colors[`block-${name}-flagged`] = tone(32)
  colors[`on-block-${name}-flagged`] = tone(100)
  colors[`block-${name}-accent`] = tone(33)
}
const cents = n => `${n / 16}rem`
const ref = key => `var(--${key})`
const tokens = { ...colors, 'font-ui': "'Manrope', system-ui, sans-serif" }
const tailwind = Object.fromEntries(Object.keys(colors).map(key => [`color-${key}`, ref(key)]))
tailwind['font-sans'] = ref('font-ui')
const type = {
  display: [[57, 64, 500, '-.025em'], [45, 52, 500], [36, 44, 500]],
  headline: [[32, 40, 650], [28, 36, 650], [24, 32, 700]],
  title: [[22, 28, 650], [16, 24, 500, '.01em'], [14, 20, 500, '.007em']],
  body: [[16, 24, 500, '.03em'], [14, 20, 500, '.015em'], [12, 16, 500, '.025em']],
  label: [[14, 20, 500, '.007em'], [12, 16, 500, '.04em'], [11, 16, 500, '.04em']],
}
for (const [family, scale] of Object.entries(type)) {
  for (const [index, [size, leading, weight, tracking = '0em']] of scale.entries()) {
    const name = `${family}-${['lg', 'md', 'sm'][index]}`
    for (const [suffix, value, namespace] of [
      ['size', cents(size), ''], ['leading', cents(leading), '--line-height'],
      ['weight', weight, '--font-weight'], ['tracking', tracking, '--letter-spacing'],
    ]) {
      const key = `type-${name}-${suffix}`
      tokens[key] = value
      tailwind[`text-${name}${namespace}`] = ref(key)
    }
  }
}
for (const [key, value] of Object.entries({ xs: 4, sm: 8, md: 12, lg: 16, xl: 28, full: 9999 })) {
  tokens[`shape-${key}`] = cents(value)
  tailwind[`radius-${key}`] = ref(`shape-${key}`)
}
for (const value of [4, 8, 12, 16, 24, 32, 48, 64]) {
  tokens[`space-${value}px`] = cents(value)
  tailwind[`spacing-${value}px`] = ref(`space-${value}px`)
}
const elevations = ['none',
  '0 1px 2px rgb(0 0 0 / .24), 0 1px 3px 1px rgb(0 0 0 / .12)',
  '0 1px 2px rgb(0 0 0 / .26), 0 2px 6px 2px rgb(0 0 0 / .14)',
  '0 1px 3px rgb(0 0 0 / .30), 0 4px 8px 3px rgb(0 0 0 / .15)',
  '0 2px 4px rgb(0 0 0 / .30), 0 6px 12px 4px rgb(0 0 0 / .15)',
  '0 4px 6px rgb(0 0 0 / .30), 0 8px 16px 5px rgb(0 0 0 / .15)',
]
for (const [level, shadow] of elevations.entries()) {
  tokens[`elevation-${level}`] = shadow
  tokens[`tonal-${level}`] = neutral([97, 96, 94, 92, 90, 88][level])
  tailwind[`shadow-level-${level}`] = ref(`elevation-${level}`)
  tailwind[`color-tonal-${level}`] = ref(`tonal-${level}`)
}
for (const [name, value] of Object.entries({
  short1: 50, short2: 100, short3: 150, short4: 200, medium1: 250, medium2: 300, medium3: 350, medium4: 400, long1: 450, long2: 500,
})) {
  tokens[`duration-${name}`] = `${value}ms`
  tailwind[`transition-duration-${name}`] = ref(`duration-${name}`)
}
for (const [name, value] of Object.entries({
  standard: '.2, 0, 0, 1', 'standard-decelerate': '0, 0, 0, 1', 'standard-accelerate': '.3, 0, 1, 1',
  'emphasized-decelerate': '.05, .7, .1, 1', 'emphasized-accelerate': '.3, 0, .8, .15',
})) {
  tokens[`ease-${name}`] = `cubic-bezier(${value})`
  tailwind[`ease-${name}`] = ref(`ease-${name}`)
}
for (const [name, [stiffness, damping]] of Object.entries({
  'spatial-fast': [800, .6], 'spatial-default': [380, .8], 'spatial-slow': [200, .8],
  'effects-fast': [3800, 1], 'effects-default': [1600, 1], 'effects-slow': [800, 1],
})) {
  tokens[`spring-${name}-stiffness`] = stiffness
  tokens[`spring-${name}-damping`] = damping
  tailwind[`motion-${name}-stiffness`] = ref(`spring-${name}-stiffness`)
  tailwind[`motion-${name}-damping`] = ref(`spring-${name}-damping`)
}
Object.assign(tokens, {
  'spring-mass': 1, 'state-hover': '8%', 'state-focus': '10%', 'state-pressed': '10%', 'state-dragged': '16%',
  'state-disabled': '38%', 'control-height': '2.5rem', 'field-height': '3.5rem', 'app-bar-height': '4rem',
  'rail-width': '5rem', 'tray-height': '6rem', 'workload-width': '20rem', 'column-width': '18.75rem',
  'scrim-opacity': '32%', 'focus-width': '2px', 'focus-offset': '2px',
  // Existing pre-Pass B animations use these compatibility values.
  'motion-highlight': '600ms', 'motion-spinner': '1000ms', 'motion-stagger': '30ms', 'motion-page-out': '90ms', 'motion-page-in': '210ms', 'switch-travel': '1.25rem', 'motion-lift': 1.045, 'motion-offset': '0.5rem',
  'ease-spring': 'linear(0, .56 25%, .99 48%, 1.06 65%, 1 88%, 1)',
})
for (const [alias, key] of Object.entries({
  'surface-low': 'surface-container-lowest', 'surface-high': 'surface-container-high', amber: 'tertiary',
  'amber-container': 'tertiary-container', 'on-amber-container': 'on-tertiary-container', 'amber-outline': 'tertiary',
  canvas: 'surface', ink: 'on-surface', muted: 'on-surface-variant', line: 'outline-variant', accent: 'primary',
  'accent-soft': 'primary-container', 'warning-ink': 'on-warning-container', 'warning-surface': 'warning-container',
  'warning-line': 'warning', danger: 'error', 'screen-tray': 'surface-container',
  'elevation-flat': 'elevation-0', 'elevation-raised': 'elevation-1', 'elevation-floating': 'elevation-3',
  'elevation-dragging': 'elevation-4', 'motion-short': 'duration-short3', 'motion-medium': 'duration-short4',
  'motion-long': 'duration-medium2', 'ease-enter': 'ease-emphasized-decelerate', 'ease-exit': 'ease-emphasized-accelerate',
  'space-half': 'space-4px', 'space-1': 'space-8px', 'space-2': 'space-16px', 'space-3': 'space-24px',
  'space-4': 'space-32px', 'space-5': 'space-48px', 'space-6': 'space-48px',
})) tokens[alias] = ref(key)
for (const [family, name] of Object.entries({ display: 'display-lg', headline: 'headline-sm', title: 'title-md', body: 'body-md', label: 'label-lg' })) {
  for (const suffix of ['size', 'leading', 'weight']) tokens[`type-${family}-${suffix}`] = ref(`type-${name}-${suffix}`)
}

for (const [file, selector, values] of [
  ['web/src/tokens.css', ':root', { 'color-scheme': 'light', ...Object.fromEntries(Object.entries(tokens).map(([key,value]) => [`--${key}`,value])) }],
  ['web/src/tailwind-tokens.css', '@theme inline', Object.fromEntries(Object.entries(tailwind).map(([key,value]) => [`--${key}`,value]))],
]) {
  const output = `/* Generated by npm run design:tokens. */\n${selector} {\n${Object.entries(values).map(([key,value]) => `  ${key}: ${value};`).join('\n')}\n}\n`
  if (process.argv.includes('--check')) {
    if (readFileSync(file, 'utf8') !== output) throw new Error(`${file} is out of date. Run npm run design:tokens.`)
  } else writeFileSync(file, output)
}
