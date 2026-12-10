import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'
import { defaultThemeSeed, defaultThemeTokens, normalizeThemeSeed, themePalette } from '../../../shared/src/theme-palette.js'
import type { AppearanceSettings } from '../../../shared/src/theme-palette.js'
import { requireVersion } from '../db/changes.js'
import type { createChangeWriter } from '../db/changes.js'
import { ManifestError } from '../domain/manifest.js'
import { objectSchema, revision, text } from './validation.js'

export function appearanceStore(db: DatabaseSync) {
  const read = db.prepare("SELECT seed, version FROM appearance_settings WHERE id = 'current'")
  const write = db.prepare("UPDATE appearance_settings SET seed = ?, version = version + 1, updated_at = ? WHERE id = 'current'")
  let cached: { seed: string; css: string } | undefined
  const current = () => read.get() as unknown as AppearanceSettings
  return {
    current,
    update(seed: string, now: string) {
      write.run(seed, now)
      return current()
    },
    initialStyle() {
      const { seed } = current()
      if (cached?.seed !== seed) {
        const tokens = themePalette(seed)
        const declarations = Object.entries(tokens ?? defaultThemeTokens).map(([role, value]) => `--${role}:${value}`).join(';')
        cached = { seed: tokens ? seed : defaultThemeSeed, css: `html:root{${declarations}}` }
      }
      return cached
    },
  }
}

export function registerAppearance(
  app: FastifyInstance, appearance: ReturnType<typeof appearanceStore>, commit: ReturnType<typeof createChangeWriter>,
) {
  app.patch<{ Body: AppearanceSettings }>('/api/admin/appearance',
    { schema: { body: objectSchema({ seed: text(24), version: revision }) } }, request => {
      const seed = normalizeThemeSeed(request.body.seed)
      if (!seed) throw new ManifestError(400, 'INVALID_THEME_SEED', 'Enter a six-digit hex color such as #316347.')
      if (!themePalette(seed)) {
        throw new ManifestError(400, 'THEME_CONTRAST', 'This color does not meet WCAG AA contrast. Choose another color.')
      }
      return commit(request.session!.staffId, now => {
        const before = appearance.current()
        requireVersion(before, request.body.version)
        const result = appearance.update(seed, now)
        return { action: 'theme_changed', topic: 'settings', entityId: 'appearance', before: { seed: before.seed },
          after: { seed: result.seed }, result }
      })
    })
}
