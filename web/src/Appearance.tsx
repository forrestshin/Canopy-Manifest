import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { defaultThemeSeed, normalizeThemeSeed, themePalette, themePresets } from '../../shared/src/theme-palette.js'
import type { AppearanceSettings } from '../../shared/src/theme-palette.js'
import type { LiveData } from './data.js'
import { changeScene } from './motion.js'
import { useOperationalMutation } from './operational-mutation.js'
import { Badge, Button, Card, Choice, Input, Notice, TextField } from './ui/index.js'

export function useHubTheme(appearance?: AppearanceSettings) {
  const applied = useRef(document.getElementById('canopy-initial-theme')?.dataset.seed ?? defaultThemeSeed)
  const seed = appearance?.seed
  useLayoutEffect(() => {
    if (!seed || seed === applied.current) return
    const tokens = themePalette(seed)
    if (!tokens) return
    applied.current = seed
    changeScene(() => {
      if (applied.current !== seed) return
      for (const [role, value] of Object.entries(tokens)) document.documentElement.style.setProperty(`--${role}`, value)
    }, 'theme')
  }, [seed])
}

export function Appearance({ current, live }: { current: AppearanceSettings; live: LiveData }) {
  const action = useOperationalMutation(live)
  const picker = useId()
  const [draft, setDraft] = useState<AppearanceSettings | null>(null)
  const input = draft?.seed ?? current.seed
  const seed = normalizeThemeSeed(input)
  const palette = useMemo(() => seed ? themePalette(seed) : null, [seed])
  const conflict = draft !== null && draft.version !== current.version
  const problem = !seed ? 'Enter a six-digit hex color such as #316347.'
    : !palette ? 'This color does not meet WCAG AA contrast. Choose another color.' : undefined

  function preview(value: string) {
    action.reset()
    setDraft(previous => ({ seed: value, version: conflict ? current.version : previous?.version ?? current.version }))
  }

  async function save(value: string, version: number) {
    if (await action.write('/api/admin/appearance', 'PATCH', { seed: value, version }, 'Theme saved for the hub.')) {
      setDraft(previous => previous?.seed === input ? null : previous)
    }
  }

  const previewStyle = palette && Object.fromEntries(Object.entries(palette)
    .map(([role, color]) => [`--${role}`, color])) as CSSProperties | null

  return <Card variant="outlined" className="editor-panel appearance-settings" aria-labelledby="appearance-title">
    <h2 id="appearance-title">Appearance</h2>
    <p className="muted">Preview a light theme before saving it for every browser on the hub.</p>
    {action.message && <Notice tone="success" icon="check" role="status">{action.message}</Notice>}
    {action.error && <Notice tone="error" icon="error" role="alert">{action.error}</Notice>}
    {conflict && <Notice tone="warning" role="status">The hub theme changed. Pick or edit a color to apply your choice to the new version.</Notice>}
    <form onSubmit={event => {
      event.preventDefault()
      if (seed && palette && !conflict && seed !== current.seed) void save(seed, draft?.version ?? current.version)
    }}>
      <fieldset className="appearance-presets" disabled={action.disabled}>
        <legend>Theme presets</legend>
        <div>{themePresets.map(preset => <Choice kind="radio" key={preset.seed} name="theme-preset" value={preset.seed}
          checked={seed === preset.seed} onChange={event => preview(event.currentTarget.value)} label={<>
            <span className="appearance-swatch" style={{ backgroundColor: preset.seed }} aria-hidden="true" />{preset.name}
          </>} />)}</div>
      </fieldset>
      <div className="appearance-custom">
        <label htmlFor={picker}>Custom color <Input id={picker} type="color" value={seed ?? current.seed}
          disabled={action.disabled} onChange={event => preview(event.currentTarget.value)} /></label>
        <TextField label="Hex color" value={input} autoComplete="off" spellCheck={false} maxLength={24} disabled={action.disabled}
          error={problem} onChange={event => preview(event.currentTarget.value)} />
      </div>
      <section className="appearance-preview" aria-label="Theme preview" style={previewStyle ?? undefined}>
        <h3>Theme preview</h3>
        <div className="appearance-samples">
          <span className="appearance-primary">Primary action</span>
          <span className="appearance-secondary">Selected item</span>
          <span className="appearance-tertiary">Recent change</span>
          <Badge tone="warning" icon="warning">Warning</Badge>
        </div>
        <div role="status" aria-live="polite">
          {palette ? <Badge tone="good" icon="check">WCAG AA contrast passed</Badge>
            : <Badge tone="error" icon="error">Preview unavailable for this color</Badge>}
        </div>
      </section>
      <div className="form-actions">
        <Button type="submit" disabled={action.disabled || !palette || seed === current.seed || conflict}>Save theme</Button>
        <Button type="button" variant="outlined" disabled={action.disabled || current.seed === defaultThemeSeed}
          onClick={() => void save(defaultThemeSeed, current.version)}>Reset to default</Button>
      </div>
    </form>
  </Card>
}
