import { useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import {
  AutofillList, Badge, Button, Card, Chip, Choice, DataTable, Dialog, FormField, Icon, ListItem, Menu, Notice,
  Progress, RailLink, Segmented, Select, SideSheet, Skeleton, Snackbar, TabLink, TableRow, TextField, Tooltip, TopAppBar,
} from './ui/index.js'
import { blockIcons } from './block-design.js'
import './ui/gallery.css'
import tokenCss from './tokens.css?raw'

const entries = [...tokenCss.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => ({ name, value }))
const variants = ['filled', 'tonal', 'outlined', 'text', 'icon', 'fab', 'extended-fab'] as const
const states = ['default', 'hover', 'focus', 'pressed', 'selected', 'dragged', 'disabled'] as const
const tiers = [{ value: '1', label: 'Tier 1' }, { value: '2', label: 'Tier 2' }, { value: '3', label: 'Tier 3', disabled: true }]
const families = ['instructor', 'tandem_passenger', 'media_flyer', 'fun_jumper', 'aff'] as const
const variable = (name: string) => `var(--${name})`

function Example({ title, children }: { title: string; children: ReactNode }) {
  return <Card variant="outlined" className="gallery-section"><h2>{title}</h2>{children}</Card>
}

function ButtonExample({ variant, state }: { variant: typeof variants[number]; state: typeof states[number] }) {
  return <div data-preview={state}><Button type="button" variant={variant} icon={['icon', 'fab', 'extended-fab'].includes(variant) ? 'add' : undefined}
    aria-label={`${variant} ${state}`} disabled={state === 'disabled'} aria-pressed={state === 'selected' || undefined}>
    {variant === 'icon' || variant === 'fab' ? null : state}
  </Button></div>
}

export default function DesignGallery() {
  const [selected, setSelected] = useState(false)
  const [surface, setSurface] = useState<'dialog' | 'sheet' | null>(null)
  const [notice, setNotice] = useState(true)
  const [choice, setChoice] = useState('')
  const sheetProps: ComponentProps<typeof Dialog> = { title: surface === 'sheet' ? 'Side sheet' : 'Dialog',
    busy: false, onDismiss: () => setSurface(null), children: <><p>Focus stays here until you close this surface.</p>
      <Button type="button" onClick={() => setSurface(null)}>Close</Button></> }
  return <div className="design-gallery">
    <h1>Design gallery</h1>
    <Example title="Buttons and state layers">
      {variants.map(variant => <div key={variant} className="gallery-row"><strong>{variant}</strong>
        {states.map(state => <ButtonExample key={state} variant={variant} state={state} />)}
      </div>)}
    </Example>
    <Example title="Segments, chips, and selection controls">
      <Segmented name="gallery-tier" label="Priority tier" defaultValue="1" options={tiers} />
      <Segmented name="gallery-tier-disabled" label="Disabled segments" defaultValue="2" options={tiers} disabled />
      {(['assist', 'filter', 'input', 'suggestion'] as const).map(kind => <div key={kind} className="gallery-row"><strong>{kind}</strong>
        {states.map(state => <div key={state} data-preview={state}><Chip kind={kind} icon={state === 'selected' ? 'check' : undefined}
          pressed={state === 'selected' || (state === 'default' && selected)} disabled={state === 'disabled'} onClick={() => setSelected(!selected)}>{state}</Chip></div>)}
      </div>)}
      {(['switch', 'checkbox', 'radio'] as const).map(kind => <div key={kind} className="gallery-row">
        <Choice kind={kind} label={kind} />
        <Choice kind={kind} label="Selected" defaultChecked />
        <Choice kind={kind} label="Disabled" disabled />
        <Choice kind={kind} label="Selected and disabled" defaultChecked disabled />
      </div>)}
    </Example>
    <Example title="Fields, menus, and autofill">
      <div className="gallery-row">
        <TextField label="Outlined field" leading="search" supporting="Supporting text" />
        <TextField label="With value" defaultValue="Canopy" trailing={<Icon name="check" />} />
        <TextField label="Error" error="Enter an operating value." defaultValue="Example" />
        <TextField label="Disabled" defaultValue="Unavailable" disabled />
        <FormField label="Aircraft"><Select defaultValue="aircraft"><option value="aircraft">Aircraft</option></Select></FormField>
        <FormField label="Disabled select"><Select disabled><option>Aircraft</option></Select></FormField>
      </div>
      <div className="gallery-row">
        <Menu label="Menu"><Button variant="text" onClick={() => setChoice('Menu choice')}>Choose</Button></Menu>
        <AutofillList choices={[{ id: 'first', label: 'First result' }, { id: 'second', label: 'Second result' }]} disabled={false} onChoose={setChoice} />
        <AutofillList choices={[{ id: 'disabled', label: 'Disabled result' }]} disabled onChoose={setChoice} />
        <output>{choice}</output>
      </div>
    </Example>
    <Example title="Surfaces, feedback, and progress">
      <div className="gallery-row">
        <Button onClick={() => setSurface('dialog')}>Open dialog</Button>
        <Button variant="tonal" onClick={() => setSurface('sheet')}>Open side sheet</Button>
        <Tooltip label="Tooltip preview" details="Supplementary information" />
        <Button variant="text" onClick={() => setNotice(true)}>Show snackbar</Button>
      </div>
      {surface === 'dialog' && <Dialog {...sheetProps} />}
      {surface === 'sheet' && <SideSheet {...sheetProps} />}
      {notice && <Snackbar action={<Button variant="tonal" onClick={() => setNotice(false)}>Dismiss</Button>}>Changes saved</Snackbar>}
      <Notice role="alert" tone="error">Hub unreachable. Edits are disabled.</Notice>
      <div className="gallery-row">
        {(['good', 'neutral', 'warning', 'error'] as const).map(tone => <Badge key={tone} tone={tone} icon={tone === 'good' ? 'check' : 'warning'}>{tone}</Badge>)}
      </div>
      <Progress label="Seats used" value={12} max={18} />
      <Progress label="Connecting" />
      <div className="gallery-row"><Progress label="Saving" circular /><Progress label="Seats used" circular value={12} max={18} /></div>
      <Skeleton />
    </Example>
    <Example title="Navigation, cards, and lists">
      <TopAppBar title="Top app bar" raised={false}><Badge icon="cloud_done">Connected</Badge></TopAppBar>
      <TopAppBar title="Raised app bar" raised><Badge icon="pause" tone="error">On hold</Badge></TopAppBar>
      <nav aria-label="Example rail" className="gallery-row">
        <RailLink href="#design-gallery" selected icon="schedule">Selected</RailLink>
        <RailLink href="#design-gallery" selected={false} icon="groups">Inactive</RailLink>
      </nav>
      <nav aria-label="Example tabs"><TabLink href="#design-gallery" selected>Selected tab</TabLink><TabLink href="#design-gallery" selected={false}>Inactive tab</TabLink></nav>
      <div className="gallery-row">{(['filled','elevated','outlined'] as const).map(variant => <Card key={variant} variant={variant} className="gallery-swatch">{variant}</Card>)}</div>
      <ul><ListItem onClick={() => setChoice('List item')}>List item</ListItem><ListItem disabled onClick={() => setChoice('Disabled')}>Disabled item</ListItem></ul>
      <DataTable><thead><tr><th scope="col">Table row</th></tr></thead><tbody><TableRow><td>Typography and state layer</td></TableRow></tbody></DataTable>
    </Example>
    <Example title="Block families">
      <div className="gallery-swatches">{families.flatMap(type => ['', ' block-flagged'].map(state =>
        <div key={type + state} className={`gallery-swatch person-block block-${type}${state}`}>
          <Icon name={blockIcons[type]} />{type.replaceAll('_', ' ')} {state && <span><Icon name="warning" /> Flagged</span>}
        </div>))}</div>
    </Example>
    <Example title="Type scale">
      {entries.filter(({name}) => /^type-.+-(lg|md|sm)-size$/.test(name)).map(({name, value}) => {
        const role = name.replace(/-size$/, '')
        return <p key={name} style={{ fontSize: value, lineHeight: variable(`${role}-leading`),
          fontWeight: variable(`${role}-weight`), letterSpacing: variable(`${role}-tracking`) }}>{role.slice(5)} · Canopy 0123456789</p>
      })}
    </Example>
    <Example title="Palette">
      <div className="gallery-swatches">{entries.filter(({value}) => /^#[a-f\d]{6}$/i.test(value)).map(({name,value}) =>
        <div className="gallery-color" key={name}><span style={{ backgroundColor: value }} /><strong>{name}</strong><code>{value}</code></div>)}</div>
    </Example>
    <Example title="Elevation">
      <div className="gallery-swatches">{Array.from({length: 6}, (_, level) =>
        <div key={level} className="gallery-swatch" style={{ boxShadow: variable(`elevation-${level}`),
          backgroundColor: variable(`tonal-${level}`) }}>Level {level}</div>)}</div>
    </Example>
    <Example title="Motion tokens">
      <dl className="gallery-tokens">{entries.filter(({name}) => /^(duration|ease|spring)-/.test(name)).map(({name,value}) =>
        <div key={name}><dt>{name}</dt><dd><code>{value}</code></dd></div>)}</dl>
    </Example>
  </div>
}
