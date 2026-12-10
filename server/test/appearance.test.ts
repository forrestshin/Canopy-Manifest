import { expect, it } from 'vitest'
import {
  defaultThemeSeed, defaultThemeTokens, fixedThemeTokens, normalizeThemeSeed, themeContrastFailures, themePalette, themePresets,
} from '../../shared/src/theme-palette.js'
import { createHub } from '../src/api/app.js'
import { openDatabase } from '../src/db/connection.js'
import { migrate } from '../src/db/migrations.js'
import { demoCredentials } from '../src/seed/demo.js'
import { seed } from '../src/seed/seed.js'

it.each(themePresets)('passes text, state, UI and chart contrast for $name', ({ seed }) => {
  const tokens = themePalette(seed)
  expect(tokens).not.toBeNull()
  expect(themeContrastFailures(tokens!)).toEqual([])
  expect(tokens).toMatchObject(fixedThemeTokens)
  expect(tokens!['chart-dark-0']).not.toBe(tokens!['chart-light-0'])
})

it('maps 1,024 custom RGB seeds to passing tones without reassigning semantic, block or media roles', () => {
  const levels = [0, 36, 73, 109, 146, 182, 219, 255]
  const grid = levels.flatMap(r => levels.flatMap(g => levels.map(b => (r << 16) + (g << 8) + b)))
  const seeds = [...grid, ...Array.from({ length: 512 }, (_, index) => Math.imul(index + 13, 0x9e3779b9) & 0xffffff)]
  for (const value of seeds) {
    const hex = `#${value.toString(16).padStart(6, '0')}`
    const palette = themePalette(hex)
    expect(palette, hex).not.toBeNull()
    expect(palette, hex).toMatchObject(fixedThemeTokens)
  }
})

it('adjusts light seeds to safe usable roles and detects a bad contrast pair', () => {
  const white = themePalette('#ffffff')!
  expect(white.primary).not.toBe('#ffffff')
  expect(themeContrastFailures(white)).toEqual([])
  const ocean = themePalette('#266190')!
  for (const role of ['primary', 'secondary', 'tertiary', 'surface-container', 'chart-dark-0']) {
    expect(ocean[role]).not.toBe(defaultThemeTokens[role])
  }
  expect(themeContrastFailures({ ...ocean, primary: ocean['on-primary'] })).toContain('on-primary on primary')
  expect(themeContrastFailures({ ...ocean, 'chart-light-0': ocean['chart-dark-0'] })).toContain('chart-dark-0 on chart-light-0')
  expect(normalizeThemeSeed(' #AA4433 ')).toBe('#aa4433')
  for (const malformed of ['', 'blue', '#fff', '#123456ff', '#12345z']) expect(themePalette(malformed)).toBeNull()
})

it('versions and audits theme saves and resets, rejects invalid or stale changes, and protects the write', async () => {
  const db = openDatabase(':memory:')
  migrate(db)
  await seed(db)
  const { app } = await createHub(db, false)
  try {
    const url = '/api/admin/appearance'
    const payload = { seed: '#266190', version: 1 }
    expect((await app.inject({ method: 'PATCH', url, payload })).statusCode).toBe(401)
    const login = await app.inject({ method: 'POST', url: '/login', payload: demoCredentials })
    const cookies = { canopy_session: login.cookies[0].value }
    const update = (seed: string, version: number) => app.inject({ method: 'PATCH', url, cookies, payload: { seed, version } })
    const current = async () => (await app.inject({ url: '/api/status', cookies })).json().appearance
    expect(await current()).toEqual({ seed: defaultThemeSeed, version: 1 })
    expect((await update('invalid', 1)).json().code).toBe('INVALID_THEME_SEED')
    expect((await update('#266190', 1)).json()).toEqual({ seed: '#266190', version: 2 })
    expect((await update('#954e38', 1)).json().code).toBe('VERSION_CONFLICT')
    expect(await current()).toEqual({ seed: '#266190', version: 2 })
    expect((await update(defaultThemeSeed, 2)).json()).toEqual({ seed: defaultThemeSeed, version: 3 })
    const audits = db.prepare("SELECT actor_id, before_summary, after_summary FROM audit_events WHERE action='theme_changed' ORDER BY rowid").all()
    expect(audits).toEqual([
      { actor_id: 'demo-dzm', before_summary: JSON.stringify({ seed: defaultThemeSeed }), after_summary: JSON.stringify({ seed: '#266190' }) },
      { actor_id: 'demo-dzm', before_summary: JSON.stringify({ seed: '#266190' }), after_summary: JSON.stringify({ seed: defaultThemeSeed }) },
    ])
    db.exec("INSERT INTO staff_roles(id,staff_id,role) VALUES('non-dzm','demo-dzm','pilot'); UPDATE accounts SET role='pilot'")
    expect((await update('#266190', 3)).statusCode).toBe(403)
  } finally {
    await app.close()
    db.close()
  }
})
