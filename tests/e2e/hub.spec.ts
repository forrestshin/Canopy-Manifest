import { expect, test as base } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHub } from '../../server/src/api/app.js'
import { openDatabase } from '../../server/src/db/connection.js'
import { migrate } from '../../server/src/db/migrations.js'
import { demoCredentials } from '../../server/src/seed/demo.js'
import { seed } from '../../server/src/seed/seed.js'
import { defaultThemeSeed, themePalette } from '../../shared/src/theme-palette.js'

type Hub = Awaited<ReturnType<typeof createHub>>
type Fixture = {
  origin: string
  stop: () => Promise<void>
  restart: () => Promise<void>
  addCapacityPeople: () => void
  setHold: () => void
}

const test = base.extend<{ hub: Fixture }>({
  hub: async ({}, use) => {
    const directory = await mkdtemp(join(tmpdir(), 'canopy-e2e-'))
    const databasePath = join(directory, 'hub.sqlite')
    let db = openDatabase(databasePath)
    let hub: Hub | undefined
    let port = 0

    async function start() {
      hub = await createHub(db)
      const origin = await hub.app.listen({ host: '127.0.0.1', port })
      port = Number(new URL(origin).port)
      return origin
    }

    async function stop() {
      await hub?.app.close()
      hub = undefined
    }

    try {
      migrate(db)
      await seed(db)
      const origin = await start()
      await use({
        origin,
        stop,
        restart: async () => {
          db.close()
          db = openDatabase(databasePath)
          await start()
        },
        addCapacityPeople: () => {
          const insert = db.prepare(`
            INSERT INTO customers (id, name, phone, jump_type, booking_type, scheduled_at, weight_lb, weighed_at,
              arrival_status, waiver_signed, payment_status)
            VALUES (?, ?, '303-555-0189', 'aff', 'walk_in', '2026-12-05T16:00:00.000Z', 160,
              '2026-12-05T16:00:00.000Z', 'arrived', 1, 'paid')
          `)
          for (let index = 1; index <= 18; index++) insert.run(`full-load-${index}`, `AFF Demo ${index}`)
        },
        setHold: () => hub!.commitChange('demo-dzm', now => {
          db.prepare(`
            UPDATE weather_holds
            SET active = 1, reason = 'Demo visibility hold', set_by = 'demo-dzm',
              set_at = ?, updated_at = ?, version = version + 1
            WHERE id = 'current'
          `).run(now, now)
          return { action: 'hold_set', topic: 'weather', entityId: 'current', before: { active: false }, after: { active: true }, result: undefined }
        }),
      })
    } finally {
      await stop()
      db.close()
      await rm(directory, { recursive: true, force: true })
    }
  },
})

async function signIn(page: Page, origin: string) {
  await page.goto(origin)
  await expect(page).toHaveURL(origin + '/login')
  await page.getByLabel('Username').fill(demoCredentials.username)
  await page.getByLabel('Password').fill(demoCredentials.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible()
  await expect(page.getByText('Hub connected', { exact: true })).toBeVisible()
}

test('sign-in, primary navigation, protected assets, and sign-out', async ({ page, hub }) => {
  await page.goto(hub.origin)
  await page.getByLabel('Username').fill(demoCredentials.username)
  await page.getByLabel('Password').fill('wrong')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toHaveText('The username or password is incorrect.')

  await signIn(page, hub.origin)
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('listitem')).toHaveCount(5)
  await expect(page.getByText('No weather hold')).toBeVisible()
  const bundle = await page.locator('script[type=module]').getAttribute('src')
  expect(bundle).toBeTruthy()
  await page.getByText('DZM', { exact: true }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(hub.origin + '/login')
  expect(await (await page.request.get(hub.origin + '/health')).json()).toEqual({ ok: true })
  expect((await page.request.get(hub.origin + '/api/status')).status()).toBe(401)
  expect((await page.request.get(new URL(bundle!, hub.origin).href)).status()).toBe(401)
})

test('two sessions receive a hub event while external requests are blocked', async ({ browser, hub }) => {
  const contexts = await Promise.all([browser.newContext(), browser.newContext()])
  const externalRequests: string[] = []
  try {
    for (const context of contexts) {
      await context.route('**/*', route => {
        if (new URL(route.request().url()).origin === hub.origin) return route.continue()
        externalRequests.push(route.request().url())
        return route.abort()
      })
      await context.addInitScript(() => {
        const NativeEventSource = window.EventSource
        window.EventSource = class extends NativeEventSource {
          constructor(url: string | URL, options?: EventSourceInit) {
            super(url, options)
            this.addEventListener('change', event => {
              document.documentElement.dataset.changeTopic = JSON.parse(event.data).topic
            })
          }
        }
      })
    }

    const pages = await Promise.all(contexts.map(context => context.newPage()))
    await Promise.all(pages.map(page => signIn(page, hub.origin)))
    hub.setHold()
    for (const page of pages) {
      await expect(page.locator('html')).toHaveAttribute('data-change-topic', 'weather')
      const banner = page.locator('.header-notices').getByRole('status')
      await expect(banner).toContainText('Demo visibility hold')
      await expect(banner).toContainText('Morgan Vale')
    }
    for (const page of pages) {
      for (const name of ['Customers', 'Manifest', 'Workload', 'Admin', 'Today']) {
        await page.getByRole('link', { name, exact: true }).click()
        await expect(page.locator('main h1')).toHaveText(name)
        await expect(page.locator('.header-notices').getByRole('status')).toContainText('Demo visibility hold')
      }
    }
    expect(externalRequests).toEqual([])
    for (const page of pages) {
      expect(await page.evaluate(async () => {
        await document.fonts.ready
        return [...document.fonts].filter(font => font.status === 'loaded').map(font => font.family).sort()
      })).toEqual(['Canopy Symbols', 'Manrope'])
    }
  } finally {
    await Promise.all(contexts.map(context => context.close()))
  }
})

test('retains stale data in two sessions and never confirms an interrupted edit during a weather hold', async ({ page, browser, hub }) => {
  const other = await browser.newPage()
  try {
    await Promise.all([signIn(page, hub.origin), signIn(other, hub.origin)])
    await page.getByRole('link', { name: 'Maya Brooks', exact: true }).click()
    await other.getByRole('link', { name: 'Admin', exact: true }).click()
    const detail = page.getByRole('heading', { name: 'Maya Brooks' })
    const arrived = page.getByLabel('Arrived', { exact: true })
    const save = page.getByRole('button', { name: 'Save check-in' })
    const changeHold = other.getByRole('button', { name: 'Lift weather hold', exact: true })
    const capacity = other.getByRole('button', { name: 'Save capacity', exact: true })
    await expect(detail).toBeVisible()
    await expect(capacity).toBeEnabled()
    hub.setHold()
    for (const tab of [page, other]) await expect(tab.locator('.header-notices').getByRole('status')).toContainText('Demo visibility hold')
    await expect(arrived).not.toBeChecked()
    await arrived.check()
    const interrupted = page.waitForRequest(request => request.url().endsWith('/check-in') && request.method() === 'PATCH')
    let letRequestContinue!: () => void
    const releaseRequest = new Promise<void>(resolve => { letRequestContinue = resolve })
    await page.route('**/check-in', async route => {
      await releaseRequest
      await route.continue()
    })
    try {
      await save.click()
      await interrupted
      await hub.stop()
    } finally {
      letRequestContinue()
    }
    for (const tab of [page, other]) {
      const unreachable = tab.locator('.header-notices').getByRole('alert')
      await expect(unreachable).toContainText('Hub unreachable. Edits are disabled.')
      await expect(unreachable.locator('time')).toHaveAttribute('datetime', /^\d{4}-/)
      await expect(tab.locator('.header-notices').getByRole('status')).toContainText('Demo visibility hold')
      await tab.getByText('DZM', { exact: true }).click()
      await expect(tab.getByRole('button', { name: 'Sign out' })).toBeDisabled()
    }
    await expect(detail).toBeVisible()
    await expect(save).toBeDisabled()
    await expect(arrived).toBeDisabled()
    await expect(capacity).toBeDisabled()
    await expect(other.getByRole('textbox', { name: 'Hex color' })).toBeDisabled()
    await expect(changeHold).toBeDisabled()
    await expect(page.getByText('The hub did not confirm this change.', { exact: false })).toBeVisible()
    await expect(page.getByText('Check-in saved.', { exact: true })).toHaveCount(0)

    await hub.restart()
    for (const tab of [page, other]) {
      await expect(tab.getByText('Hub connected', { exact: true })).toBeVisible({ timeout: 15_000 })
      await expect(tab.locator('.header-notices').getByRole('alert')).toHaveCount(0)
      await expect(tab.locator('.header-notices').getByRole('status')).toContainText('Demo visibility hold')
    }
    await expect(capacity).toBeEnabled()
    await expect(changeHold).toBeEnabled()
    const customer = await (await page.request.get(hub.origin + '/api/customers/demo-customer-1')).json()
    expect(customer.customer.arrivalStatus).toBe('expected')
    await other.getByRole('link', { name: 'Manifest', exact: true }).click()
    const ground = other.getByRole('region', { name: 'Load 3', exact: true })
    await expect(await stateChoice(ground, 'Boarding')).toBeDisabled()
  } finally { await other.close() }
})

async function createBooking(page: Page, name: string, type: 'reservation' | 'walk_in') {
  await page.getByRole('link', { name: 'New booking' }).click()
  const form = page.getByRole('form', { name: 'New booking' })
  await form.getByLabel('Booking type').selectOption(type)
  await form.getByLabel('Name').fill(name)
  await form.getByLabel('Phone').fill('303-555-0170')
  await form.getByLabel('Scheduled arrival (Denver time)').fill('2026-12-05T10:00')
  await form.getByLabel('Package').selectOption('demo-tandem')
  await form.getByRole('button', { name: 'Create booking' }).click()
  await expect(page.getByRole('heading', { name })).toBeVisible()
}

async function saveChecklist(page: Page, weight: string) {
  const form = page.getByRole('form', { name: 'Check-in checklist' })
  await form.getByLabel('Arrived', { exact: true }).check()
  await form.getByLabel('Measured weight (lb)').fill(weight)
  await form.getByLabel('Waiver signed').check()
  await form.getByLabel('Paid status').selectOption('paid')
  await form.getByRole('button', { name: 'Save check-in' }).click()
  await expect(page.getByRole('main').getByRole('status')).toContainText('Check-in saved.')
}

test('creates, checks in, reschedules, and cancels a phone reservation', async ({ page, hub }) => {
  await signIn(page, hub.origin)
  const name = 'Jordan Example'
  await createBooking(page, name, 'reservation')
  const tray = page.getByRole('region', { name: 'Unassigned tray' })
  await expect(tray.getByText(name, { exact: true })).toHaveCount(0)
  await expect(page.getByText('Missing: Arrival, Measured weight, Signed waiver, Paid status')).toBeVisible()
  await saveChecklist(page, '231')
  const block = tray.getByRole('listitem').filter({ hasText: name })
  await expect(block).toContainText('Tandem passenger')
  await expect(block).toContainText('Ready · Overweight · 231 lb')
  await expect(block).toHaveClass(/block-flagged/)
  await expect(page.getByText('Ready for assignment', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Edit booking' }).click()
  const edit = page.getByRole('form', { name: 'Edit booking' })
  await edit.getByLabel('Scheduled arrival (Denver time)').fill('2026-12-06T11:30')
  await edit.getByRole('button', { name: 'Save booking' }).click()
  await expect(page.getByRole('main').getByRole('status')).toContainText('Booking rescheduled.')
  const history = page.getByRole('region', { name: 'Booking history' })
  await expect(history).toContainText('Booking rescheduled')
  await expect(history).toContainText('Dec 5, 2026')
  await expect(history).toContainText('Dec 6, 2026')

  await page.getByRole('button', { name: 'Cancel booking' }).click()
  await page.getByRole('button', { name: 'Confirm cancellation' }).click()
  await expect(page.getByRole('main').getByRole('status')).toContainText('Booking canceled.')
  await expect(block).toHaveCount(0)
  await expect(history).toContainText('Arrived → Canceled')
})

test('checks in a walk-in and updates a second open session without reloading', async ({ page, browser, hub }) => {
  const other = await browser.newPage()
  try {
    await Promise.all([signIn(page, hub.origin), signIn(other, hub.origin)])
    const name = 'Robin Example'
    const observerTray = other.getByRole('region', { name: 'Unassigned tray' })
    await expect(observerTray.getByText('Ellis Hart', { exact: true })).toBeVisible()
    await createBooking(page, name, 'walk_in')
    await expect(page.getByRole('checkbox', { name: 'Arrived', exact: true })).toBeChecked()
    await expect(observerTray.getByText(name, { exact: true })).toHaveCount(0)
    await saveChecklist(page, '174')
    await expect(observerTray.getByRole('listitem').filter({ hasText: name })).toContainText('174 lb')
    await expect(other).toHaveURL(hub.origin + '/')
  } finally {
    await other.close()
  }
})

async function openManifest(page: Page, origin: string) {
  await signIn(page, origin)
  await page.getByRole('link', { name: 'Manifest', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Manifest', exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Load 4', exact: true })).toBeVisible()
}

async function createLoad(page: Page, number: number, time: string) {
  const form = page.getByRole('form', { name: 'Create load' })
  await form.getByLabel('Planned time (Denver)').fill(`2026-12-05T${time}`)
  await form.getByRole('button', { name: 'Create load' }).click()
  const load = page.getByRole('region', { name: `Load ${number}`, exact: true })
  await expect(load).toBeVisible()
  return load
}

async function stateChoice(load: Locator, label: string) {
  const trigger = load.getByRole('button', { name: 'Change load state', exact: true })
  if (!(await load.locator('.load-state-popover:popover-open').count())) await trigger.press('Enter')
  return load.getByRole('button', { name: label, exact: true })
}

async function dragBlock(page: Page, source: Locator, target: Locator) {
  await target.scrollIntoViewIfNeeded()
  await source.scrollIntoViewIfNeeded()
  const from = await source.boundingBox()
  const to = await target.boundingBox()
  if (!from || !to) throw new Error('The source and target must be visible before dragging.')
  await page.mouse.move(from.x + 25, from.y + 12)
  await page.mouse.down()
  await page.mouse.move(from.x + 45, from.y + 12, { steps: 5 })
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 })
  await page.mouse.move(to.x + to.width / 2 + 1, to.y + to.height / 2)
  await page.mouse.up()
}

test('drags an instructor and a nested passenger onto a load and returns both to the tray', async ({ page, hub }) => {
  await page.setViewportSize({ width: 1440, height: 1050 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await openManifest(page, hub.origin)
  const load = await createLoad(page, 5, '13:00')
  const tray = page.getByRole('region', { name: 'Unassigned tray' })
  const instructor = tray.getByRole('listitem').filter({ hasText: 'Ellis Hart' })
  const passenger = tray.getByRole('listitem').filter({ hasText: 'Theo Park' })
  await dragBlock(page, instructor, load.getByRole('button', { name: 'Fun jumper slot' }))
  const returning = page.locator('[data-motion-return="true"]')
  await expect(returning).toHaveCount(1)
  await expect(page.getByRole('alert')).toContainText('jump type does not match this slot')
  await expect(returning).toHaveCount(0)
  await expect(instructor).toHaveCount(1)
  await expect(load.getByText('0 / 18 seats')).toBeVisible()

  let release = () => {}
  const waitForHub = new Promise<void>(resolve => { release = resolve })
  let committed = () => {}
  const atHub = new Promise<void>(resolve => { committed = resolve })
  await page.route('**/api/manifest/loads/*/assignments', async route => {
    const response = await route.fetch()
    committed()
    await waitForHub
    await route.fulfill({ response })
  }, { times: 1 })
  try {
    await dragBlock(page, instructor, load.getByRole('button', { name: 'Instructor slot' }))
    await atHub
    await expect(instructor).toHaveClass(/block-pending/)
    await expect(instructor.getByRole('progressbar', { name: 'Saving assignment' })).toBeVisible()
    await expect(page.getByText('Assignment added.', { exact: true })).toHaveCount(0)
    await expect(load.getByText('0 / 18 seats')).toBeVisible()
  } finally {
    release()
  }
  await expect(load.locator('.block-title').getByText('Ellis Hart', { exact: true })).toBeVisible()
  await expect(load.locator('[data-confirmed]')).toHaveCount(1)
  await dragBlock(page, passenger, load.getByRole('button', { name: 'Tandem passenger slot' }))
  const nested = load.locator('.instructor-mouth .manifest-block')
  await expect(nested.getByText('Theo Park', { exact: true })).toBeVisible()
  const spring = () => nested.evaluate(element => element.getAnimations().some(animation => animation.id === 'canopy-drop'))
  await expect.poll(spring).toBe(true)
  const footprint = () => nested.evaluate(element => {
    const node = element as HTMLElement
    return [node.offsetTop, node.offsetLeft, node.offsetWidth, node.offsetHeight]
  })
  const before = await footprint()
  await nested.dispatchEvent('pointerdown')
  await expect.poll(spring).toBe(false)
  expect(await footprint()).toEqual(before)
  await expect(load.getByText('2 / 18 seats')).toBeVisible()
  await expect(instructor).toHaveCount(0)
  await expect(passenger).toHaveCount(0)

  await load.getByRole('button', { name: 'Pick Ellis Hart' }).press('Enter')
  await tray.getByRole('button', { name: 'Return picked block to tray' }).press('Enter')
  await expect(instructor).toHaveCount(1)
  await expect(passenger).toHaveCount(1)
  await expect(load.getByText('0 / 18 seats')).toBeVisible()
})

test('builds a load with keyboard type-ahead and progresses it through load states', async ({ page, hub }) => {
  await openManifest(page, hub.origin)
  const load = await createLoad(page, 5, '14:00')
  await load.getByRole('button', { name: 'Instructor slot' }).press('Enter')
  const instructorSearch = load.getByRole('searchbox', { name: 'Find instructor' })
  await instructorSearch.fill('Avery')
  await load.getByRole('button', { name: 'Avery Moss' }).press('Enter')
  await expect(load.locator('.block-title').getByText('Avery Moss', { exact: true })).toBeVisible()
  const parent = load.locator('.instructor-container')
  const beforePicker = await parent.evaluate(node => (node as HTMLElement).offsetHeight)
  await load.getByRole('button', { name: 'Tandem passenger slot' }).press('Enter')
  const picker = page.getByRole('dialog', { name: 'Choose tandem passenger' })
  await expect(picker.getByText('Best fit', { exact: true })).toHaveCount(1)
  expect(await parent.evaluate(node => (node as HTMLElement).offsetHeight)).toBe(beforePicker)
  await expect(picker).toBeInViewport()
  await expect(picker.getByText('Casey Lane', { exact: false })).toHaveCount(0)
  const search = picker.getByRole('combobox', { name: 'Find tandem passenger' })
  await search.fill('Nina')
  await expect(picker.getByText('Passenger exceeds the instructor’s 205 lb limit', { exact: true })).toBeVisible()
  await search.press('ArrowDown')
  await expect(picker.getByRole('option', { selected: true })).toContainText('232 lb')
  await search.press('Enter')
  await expect(load.locator('.instructor-mouth').getByText('Nina Wells', { exact: true })).toBeVisible()
  await expect(load.locator('.instructor-mouth .block-flagged')).toContainText('Overweight')
  for (const label of ['Passenger exceeds the instructor’s 205 lb limit', 'Passenger exceeds the 220 lb overweight limit']) {
    await load.getByRole('button', { name: label, exact: true }).click()
    await page.getByRole('dialog', { name: 'Clear flag' }).getByRole('button', { name: 'Confirm clear' }).click()
    await expect(load.getByRole('button', { name: label, exact: true })).toHaveCount(0)
  }
  await expect(await stateChoice(load, 'Airborne')).toBeDisabled()
  await (await stateChoice(load, 'Delayed')).press('Enter')
  await page.getByLabel('Delay reason').fill('Schedule adjustment')
  await page.getByRole('button', { name: 'Delay load', exact: true }).press('Enter')
  await expect(load.getByLabel('Change load state')).toHaveText('Delayed')
  await expect(load.getByText('Schedule adjustment')).toBeVisible()
  for (const [value, label] of [['boarding', 'Boarding'], ['airborne', 'Airborne'], ['landed', 'Landed'], ['completed', 'Completed']]) {
    await (await stateChoice(load, label)).press('Enter')
    await expect(load.getByLabel('Change load state')).toHaveText(label)
    if (value === 'airborne') {
      await expect(load.getByText('Assignments, planned time, and order are locked in airborne.')).toBeVisible()
      await expect(load.getByRole('button', { name: 'Edit time' })).toBeDisabled()
    }
  }
})

test('two sessions compete for the same instructor and the losing board refreshes', async ({ page, browser, hub }) => {
  const second = await browser.newPage()
  try {
    // Hold remote updates in the losing session to reproduce a stale screen deterministically.
    await second.addInitScript(() => {
      const NativeEventSource = window.EventSource
      window.EventSource = class extends NativeEventSource {
        constructor(url: string | URL, options?: EventSourceInit) {
          super(url, options)
          this.addEventListener('change', event => {
            if (document.documentElement.dataset.holdChanges) event.stopImmediatePropagation()
          })
        }
      }
    })
    await Promise.all([openManifest(page, hub.origin), openManifest(second, hub.origin)])
    const winner = await createLoad(page, 5, '13:15')
    await createLoad(page, 6, '14:15')
    const firstTray = page.getByRole('region', { name: 'Unassigned tray' })
    const secondTray = second.getByRole('region', { name: 'Unassigned tray' })
    await expect(secondTray.getByText('Rory Kent', { exact: true })).toHaveCount(1)
    await firstTray.getByRole('button', { name: 'Pick Rory Kent' }).click()
    await winner.getByRole('button', { name: 'AFF slot' }).click()
    await expect(second.getByRole('region', { name: 'Load 5', exact: true }).getByText('Rory Kent', { exact: true })).toBeVisible()
    await expect(secondTray.getByText('Rory Kent', { exact: true })).toHaveCount(0)

    const loser = second.getByRole('region', { name: 'Load 6', exact: true })
    await expect(loser).toBeVisible()
    await loser.getByRole('button', { name: 'Instructor slot' }).click()
    await loser.getByRole('checkbox', { name: 'Include opt-in instructors' }).check()
    await loser.getByRole('searchbox', { name: 'Find instructor' }).fill('Rowan')
    await expect(loser.getByRole('button', { name: 'Rowan Finch' })).toBeVisible()
    await second.evaluate(() => { document.documentElement.dataset.holdChanges = '1' })

    await firstTray.getByRole('button', { name: 'Pick Rowan Finch' }).click()
    await winner.getByRole('button', { name: 'Instructor slot' }).click()
    await expect(winner.locator('.block-title').getByText('Rowan Finch', { exact: true })).toBeVisible()

    await loser.getByRole('button', { name: 'Rowan Finch' }).click()
    await expect(second.getByRole('alert')).toContainText('This person already has an active assignment.')
    await expect(second.getByRole('region', { name: 'Load 5', exact: true }).locator('.block-title').getByText('Rowan Finch', { exact: true })).toBeVisible()
    await expect(loser.getByText('0 / 18 seats')).toBeVisible()
    await expect(second.getByRole('region', { name: 'Unassigned tray' }).getByText('Rowan Finch', { exact: true })).toHaveCount(0)
  } finally {
    await second.close()
  }
})

test('honors system and in-app motion preferences without springs or scale animations when reduced', async ({ page, hub }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openManifest(page, hub.origin)
  const root = page.locator('html')
  const place = async (name: string, sequence: number) => {
    const load = await createLoad(page, sequence, sequence === 5 ? '14:00' : '15:00')
    await page.getByRole('button', { name: `Pick ${name}` }).press('Enter')
    await load.getByRole('button', { name: 'Instructor slot' }).press('Enter')
    const block = load.locator('.manifest-block').filter({ hasText: name })
    await expect(block).toBeVisible()
    const motion = await block.evaluate(element => ({
      springs: element.getAnimations().filter(animation => animation.id === 'canopy-drop').length,
      blockScale: getComputedStyle(element).scale,
      pageScale: getComputedStyle(document.querySelector('main')!).scale,
    }))
    expect(motion).toEqual({ springs: 0, blockScale: 'none', pageScale: 'none' })
    await expect(load.locator('[data-confirmed="true"]')).toHaveCount(1)
  }
  const choose = async (mode: 'System' | 'Reduced' | 'Full') => {
    const selector = page.getByRole('radio', { name: mode, exact: true })
    if (!(await selector.isVisible())) await page.getByText('DZM', { exact: true }).click()
    await selector.check()
  }

  await expect(root).toHaveAttribute('data-reduced-motion', 'true')
  await place('Rowan Finch', 5)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(root).toHaveAttribute('data-reduced-motion', 'false')
  await choose('Reduced')
  await expect(root).toHaveAttribute('data-reduced-motion', 'true')
  await place('Ellis Hart', 6)
  await page.reload()
  await expect(root).toHaveAttribute('data-reduced-motion', 'true')
  await choose('Full')
  await expect(root).toHaveAttribute('data-reduced-motion', 'false')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(root).toHaveAttribute('data-reduced-motion', 'true')
  await choose('System')
  await expect(root).toHaveAttribute('data-reduced-motion', 'true')
})

test('highlights an assignment received by a second session, then clears the highlight', async ({ page, browser, hub }) => {
  const observer = await browser.newPage({ reducedMotion: 'no-preference' })
  try {
    await Promise.all([openManifest(page, hub.origin), openManifest(observer, hub.origin)])
    const load = await createLoad(page, 5, '14:15')
    const observerLoad = observer.getByRole('region', { name: 'Load 5', exact: true })
    await expect(observerLoad).toBeVisible()
    await page.getByRole('button', { name: 'Pick Rowan Finch' }).click()
    await load.getByRole('button', { name: 'Instructor slot' }).click()
    const block = observerLoad.locator('.manifest-block').filter({ hasText: 'Rowan Finch' })
    await expect(block).toHaveAttribute('data-live-highlight', 'true')
    await expect(observer.getByText('Manifest updated.', { exact: true })).toHaveCount(1)
    expect(await block.evaluate(element => getComputedStyle(element, '::after').animationName)).toBe('canopy-highlight')
    await expect(block).not.toHaveAttribute('data-live-highlight', 'true')
  } finally {
    await observer.close()
  }
})

for (const rate of [1, 4]) test(`keeps 18 seats across five columns responsive during drag at ${rate}× CPU slowdown`, async ({ page, hub }, info) => {
  await page.setViewportSize({ width: 2240, height: 1200 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  hub.addCapacityPeople()
  await openManifest(page, hub.origin)
  const created = await page.request.post(hub.origin + '/api/manifest/loads', {
    data: { aircraftId: 'demo-aircraft', plannedLocal: '2026-12-05T16:45' },
  })
  expect(created.status()).toBe(201)
  const { id } = await created.json()
  const load = page.getByRole('region', { name: 'Load 5', exact: true })
  for (let index = 1; index <= 18; index++) {
    const response = await page.request.post(`${hub.origin}/api/manifest/loads/${id}/assignments`, {
      data: { version: index, personId: `full-load-${index}`, blockType: 'aff', parentId: null },
    })
    expect(response.status()).toBe(201)
  }
  await expect(page.locator('.load-column')).toHaveCount(5)
  await expect(load.locator('.manifest-block')).toHaveCount(18)
  const source = load.locator('.manifest-block').filter({ has: page.locator('.block-title').getByText('AFF Demo 1', { exact: true }) })
  const destination = page.getByRole('region', { name: 'Load 3', exact: true })
  const target = destination.getByRole('button', { name: 'AFF slot', exact: true })
  await target.scrollIntoViewIfNeeded()
  await source.scrollIntoViewIfNeeded()
  const client = await page.context().newCDPSession(page)
  await client.send('Emulation.setCPUThrottlingRate', { rate })
  try {
    const frameSample = page.evaluate(() => new Promise<number[]>(resolve => {
      const samples: number[] = []
      let start = 0
      let last = 0
      function frame(now: number) {
        if (!start) start = now
        if (last) samples.push(now - last)
        last = now
        if (now - start < 1200) requestAnimationFrame(frame)
        else resolve(samples.sort((a, b) => a - b))
      }
      requestAnimationFrame(frame)
    }))
    await dragBlock(page, source, target)
    await expect(destination.locator('.block-title').getByText('AFF Demo 1', { exact: true })).toBeVisible()
    await expect(load.locator('.manifest-block')).toHaveCount(17)
    const samples = await frameSample
    const p95 = samples[Math.ceil(samples.length * .95) - 1]
    const measurement = `p95 ${p95.toFixed(1)} ms, ${samples.length} frames, CPU slowdown ${rate}×`
    info.annotations.push({ type: 'frame sample', description: measurement })
    console.log(measurement)
    expect(samples.length).toBeGreaterThan(25)
    expect(p95).toBeLessThan(34)
  } finally {
    await client.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    await client.detach()
  }
})

test('assigns from the ranked list and updates workload in a second session', async ({ page, browser, hub }) => {
  const observer = await browser.newPage()
  try {
    await Promise.all([openManifest(page, hub.origin), openManifest(observer, hub.origin)])
    const load = await createLoad(page, 5, '15:15')
    const panel = observer.getByRole('complementary', { name: 'Instructor workload' })
    const instructor = panel.getByRole('region', { name: 'Ellis Hart' })
    await expect(instructor.locator('.workload-committed')).toContainText('0 jumps · 0 lb')
    await instructor.focus()
    await expect(instructor.getByText('No back-to-back loads')).toBeVisible()

    await load.getByRole('button', { name: 'Instructor slot' }).click()
    const suggestions = load.getByRole('region', { name: 'Ranked instructor suggestions' })
    await suggestions.getByLabel('Tandem passenger (optional)').selectOption('demo-customer-2')
    const top = suggestions.locator('.ranked-candidate').first()
    await expect(top.getByRole('button', { name: 'Ellis Hart' })).toBeVisible()
    await expect(top).toContainText('Tier 1')
    await top.getByRole('button', { name: 'Ellis Hart' }).click()
    await expect(load.locator('.instructor-mouth').getByText('Theo Park', { exact: true })).toBeVisible()
    await expect(instructor.locator('.workload-committed')).toContainText('1 jump · 184 lb')
    await expect(instructor.getByText('Assigned', { exact: true })).toBeVisible()
  } finally { await observer.close() }
})

test('records an override, blocks boarding on open flags, and boards after clearance', async ({ page, hub }) => {
  await openManifest(page, hub.origin)
  const column = await createLoad(page, 5, '15:30')
  await column.getByRole('button', { name: 'Instructor slot' }).click()
  const suggestions = column.getByRole('region', { name: 'Ranked instructor suggestions' })
  await suggestions.getByLabel('Tandem passenger (optional)').selectOption('demo-customer-3')
  const picked = suggestions.locator('.ranked-candidate').filter({ hasText: 'Avery Moss' })
  await expect(picked).toContainText('Passenger exceeds the instructor’s 205 lb limit')
  await suggestions.getByLabel('Override reason (optional)').fill('Crew rotation')
  await picked.getByRole('button', { name: 'Avery Moss' }).click()
  await expect(await stateChoice(column, 'Boarding')).toBeDisabled()
  await expect(column.getByText('Clear all open flags on this load before boarding.', { exact: true })).toBeVisible()
  await column.getByLabel('Change load state').press('Escape')

  const board = await (await page.request.get(hub.origin + '/api/manifest')).json()
  const actual = board.loads.find((load: { sequence: number }) => load.sequence === 5)
  const refused = await page.request.post(`${hub.origin}/api/manifest/loads/${actual.id}/transition`, {
    data: { version: actual.version, state: 'boarding' },
  })
  expect(refused.status()).toBe(409)
  expect((await refused.json()).code).toBe('OPEN_FLAGS')
  for (const label of ['Passenger exceeds the instructor’s 205 lb limit', 'Passenger exceeds the 220 lb overweight limit']) {
    await column.getByRole('button', { name: label, exact: true }).click()
    await page.getByRole('dialog', { name: 'Clear flag' }).getByRole('button', { name: 'Confirm clear' }).click()
    await expect(column.getByRole('button', { name: label, exact: true })).toHaveCount(0)
  }
  await (await stateChoice(column, 'Boarding')).press('Enter')
  await expect(column.getByLabel('Change load state')).toHaveText('Boarding')
})

test('changing a staff tier in Admin changes the next ranked suggestion', async ({ page, hub }) => {
  await openManifest(page, hub.origin)
  const column = await createLoad(page, 5, '15:30')
  const openSuggestions = async (name: string) => {
    await column.getByRole('button', { name: 'Instructor slot' }).click()
    const top = column.getByRole('region', { name: 'Ranked instructor suggestions' }).locator('.ranked-candidate').first()
    await expect(top.getByRole('button', { name })).toBeVisible()
  }
  await openSuggestions('Ellis Hart')
  await page.getByRole('link', { name: 'Admin', exact: true }).click()
  await page.locator('summary').filter({ hasText: 'Ellis Hart' }).click()
  const edit = page.getByRole('form', { name: 'Edit Ellis Hart' })
  await edit.getByRole('radio', { name: 'Tier 3 · Opt-in' }).check()
  await edit.getByRole('button', { name: 'Save staff member' }).click()
  await expect(page.getByText('Admin changes saved.')).toBeVisible()
  await page.getByRole('link', { name: 'Manifest', exact: true }).click()
  await openSuggestions('Avery Moss')
})

for (const width of [1440, 1920]) test(`keeps the workload pane and scrolling columns readable at ${width}px`, async ({ page, hub }) => {
  await page.setViewportSize({ width, height: 1080 })
  await openManifest(page, hub.origin)
  const panel = page.getByRole('complementary', { name: 'Instructor workload' })
  const columns = page.locator('#manifest-columns')
  const right = (await panel.boundingBox())!
  const board = (await columns.boundingBox())!
  expect(right.width).toBe(320)
  expect(board.x + board.width).toBeLessThanOrEqual(right.x)
  expect(right.x + right.width).toBeLessThanOrEqual(width)
  expect(await columns.evaluate(element => getComputedStyle(element).overflowX)).toBe('auto')
  const visibleWidths = await columns.evaluate(element => {
    const area = element.getBoundingClientRect()
    return [...element.children].map(column => column.getBoundingClientRect())
      .filter(column => column.left >= area.left && column.right <= area.right)
      .map(column => column.width)
  })
  expect(visibleWidths.length).toBeGreaterThanOrEqual(width === 1440 ? 3 : 4)
  for (const column of visibleWidths) expect(column).toBeGreaterThanOrEqual(300)
  expect(await panel.evaluate(element => getComputedStyle(element).position)).toBe('sticky')
  await expect(panel.locator('.workload-row')).toHaveCount(4)
})

test('records aircraft and fueling changes across sessions, then shows Ready now', async ({ page, browser, hub }) => {
  const other = await browser.newPage()
  try {
    await Promise.all([openManifest(page, hub.origin), openManifest(other, hub.origin)])
    const panel = page.getByRole('region', { name: 'Next load · Load 3' })
    const observer = other.getByRole('region', { name: 'Next load · Load 3' })
    const blockers = observer.getByRole('list', { name: 'Next load blockers' })
    await expect(blockers.getByText('Aircraft status: Fueling')).toBeVisible()
    await expect(blockers.getByText('needs 3 more completed samples today')).toBeVisible()
    await expect(blockers.getByText('Today’s average')).toBeVisible()
    await expect(observer.getByText('Unknown', { exact: true }).first()).toBeVisible()

    await panel.getByText('Aircraft and fueling records', { exact: true }).click()
    const plane = panel.getByRole('region', { name: 'Demo Aircraft status' })
    const fuel = panel.getByRole('region', { name: 'Fueling', exact: true })
    const setAircraft = async (value: string) => {
      await plane.getByLabel('Aircraft status').selectOption(value)
      await plane.getByRole('button', { name: 'Record aircraft status' }).click()
    }
    await setAircraft('pending')
    await expect(blockers.getByText('Aircraft not ready', { exact: true })).toBeVisible()
    await expect(blockers.getByText('Fueling unfinished', { exact: true })).toHaveCount(0)
    await fuel.getByRole('button', { name: 'Record fueling finished' }).click()
    await expect(fuel.getByText('Fueling finished', { exact: true })).toBeVisible()

    // A new aircraft fueling status requires a new manual record after the previous cycle.
    await setAircraft('fueling')
    const fueling = blockers.locator('.readiness-group').filter({ hasText: 'Fueling unfinished' })
    await expect(fueling.getByText('fueling start not recorded', { exact: true })).toBeVisible()
    await fuel.getByRole('button', { name: 'Record fueling started' }).click()
    await expect(fueling.getByText('Today’s average', { exact: true })).toBeVisible()
    await fuel.getByRole('button', { name: 'Record fueling finished' }).click()
    await expect(blockers.getByText('Fueling unfinished', { exact: true })).toHaveCount(0)
    await panel.getByRole('button', { name: 'Mark aircraft ready' }).click()
    await expect(observer.getByText('Ready now', { exact: true })).toBeVisible()
    await expect(other.getByRole('region', { name: 'Load 3', exact: true }).locator('.load-readiness').getByText('Ready now')).toBeVisible()
  } finally { await other.close() }
})

test('shows a weather hold on every screen, disables both blocked transitions, and lifts the hold', async ({ page, browser, hub }) => {
  const other = await browser.newPage()
  try {
    await Promise.all([openManifest(page, hub.origin), openManifest(other, hub.origin)])
    const ground = other.getByRole('region', { name: 'Load 3', exact: true })
    const boarded = other.getByRole('region', { name: 'Load 4', exact: true })
    await expect(await stateChoice(ground, 'Boarding')).toBeEnabled()
    await expect(await stateChoice(boarded, 'Airborne')).toBeEnabled()
    await page.getByRole('button', { name: 'Set weather hold', exact: true }).click()
    const modal = page.getByRole('dialog', { name: 'Set weather hold' })
    await modal.getByLabel('Weather hold reason').fill('Low visibility')
    await modal.getByRole('button', { name: 'Confirm weather hold' }).click()
    const banner = other.locator('.header-notices').getByRole('status')
    await expect(banner).toContainText('Low visibility · Set by Morgan Vale')
    await expect(banner).toContainText('Active for')
    for (const [load, state] of [[ground, 'Boarding'], [boarded, 'Airborne']] as const) {
      await expect(await stateChoice(load, state)).toBeDisabled()
      await expect(load.getByText('Lift the weather hold before boarding or going airborne.')).toBeVisible()
    }
    await expect(ground.getByRole('button', { name: 'Fun jumper slot' })).toBeEnabled()

    for (const name of ['Today', 'Customers', 'Admin', 'Workload', 'Manifest']) {
      await page.getByRole('link', { name, exact: true }).click()
      await expect(page.locator('.header-notices').getByRole('status')).toContainText('Low visibility')
    }
    await page.getByRole('button', { name: 'Lift weather hold', exact: true }).click()
    await page.getByRole('dialog', { name: 'Lift weather hold' }).getByRole('button', { name: 'Confirm lift' }).click()
    await expect(banner).toHaveCount(0)
    await expect(await stateChoice(ground, 'Boarding')).toBeEnabled()
    await expect(await stateChoice(boarded, 'Airborne')).toBeEnabled()
  } finally { await other.close() }
})

test('walks a demo operating day using only the keyboard', async ({ page, hub }) => {
  test.setTimeout(60_000)
  const focus = async (control: Locator) => {
    await expect(control).toBeVisible()
    for (let tabs = 0; tabs < 220; tabs++) {
      if (await control.evaluate(element => element === document.activeElement)) {
        await expect.poll(() => control.evaluate(element => {
          const ring = element.closest('.text-field-outline, .segment') ?? element
          return getComputedStyle(ring).outlineStyle
        })).toBe('solid')
        return
      }
      await page.keyboard.press('Tab')
    }
    throw new Error('The target control was not reached through the tab order.')
  }
  const activate = async (control: Locator, key = 'Enter') => {
    await focus(control)
    await page.keyboard.press(key)
  }
  const type = async (control: Locator, value: string) => {
    await focus(control)
    await page.keyboard.insertText(value)
  }

  await page.goto(hub.origin)
  await type(page.getByLabel('Username'), demoCredentials.username)
  await type(page.getByLabel('Password'), demoCredentials.password)
  await activate(page.getByRole('button', { name: 'Sign in' }))
  await expect(page.getByText('Hub connected', { exact: true })).toBeVisible()
  await activate(page.getByRole('link', { name: 'Maya Brooks', exact: true }))
  await activate(page.getByLabel('Arrived', { exact: true }), 'Space')
  await type(page.getByLabel('Measured weight (lb)'), '165')
  await activate(page.getByLabel('Waiver signed'), 'Space')
  await activate(page.getByLabel('Paid status'), 'p')
  await expect(page.getByLabel('Paid status')).toHaveValue('paid')
  await activate(page.getByRole('button', { name: 'Save check-in' }))
  await expect(page.getByText('Check-in saved.', { exact: true })).toBeVisible()

  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  await activate(nav.getByRole('link', { name: 'Customers' }))
  await focus(page.getByRole('main').getByRole('button', { name: 'Media package: Photos. Change.', exact: true }))
  await expect(page.getByRole('tooltip')).toHaveText('Photos package')
  await page.keyboard.press('Escape')
  await activate(page.getByText('Media key', { exact: true }))
  await expect(page.getByText('Ultimate package with media flyer', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await activate(page.getByRole('link', { name: 'New booking' }))
  await activate(page.getByLabel('Booking type'), 'w')
  await expect(page.getByLabel('Booking type')).toHaveValue('walk_in')
  await type(page.getByLabel('Name', { exact: true }), 'Keyboard Fixture')
  await type(page.getByLabel('Phone'), '303-555-0170')
  await activate(page.getByLabel('Package', { exact: true }), 't')
  await expect(page.getByLabel('Package', { exact: true })).toHaveValue('demo-tandem')
  await activate(page.getByRole('button', { name: 'Create booking' }))
  await expect(page.getByRole('heading', { name: 'Keyboard Fixture' })).toBeVisible()
  await expect(page.getByLabel('Arrived', { exact: true })).toBeChecked()
  await type(page.getByLabel('Measured weight (lb)'), '175')
  await activate(page.getByLabel('Waiver signed'), 'Space')
  await activate(page.getByLabel('Paid status'), 'p')
  await activate(page.getByRole('button', { name: 'Save check-in' }))
  await expect(page.getByText('Check-in saved.', { exact: true })).toBeVisible()

  await activate(nav.getByRole('link', { name: 'Manifest' }))
  await activate(page.getByText('Turnaround 0 of 5', { exact: true }))
  await activate(page.getByRole('checkbox', { name: 'Packers ready' }), 'Space')
  await expect(page.getByText('Turnaround 1 of 5', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  const media = page.getByRole('region', { name: 'Load 4', exact: true })
  await activate(media.getByRole('button', { name: 'Media flyer slot' }))
  await type(media.getByRole('searchbox', { name: 'Find media flyer' }), 'Sam')
  await activate(media.getByRole('button', { name: 'Sam Mercer', exact: true }))
  await expect(media.locator('.media-dock .block-title').getByText('Sam Mercer')).toBeVisible()
  const load = page.getByRole('region', { name: 'Load 3', exact: true })
  await activate(load.getByRole('button', { name: 'Instructor slot' }))
  const ranked = load.getByRole('region', { name: 'Ranked instructor suggestions' })
  await activate(ranked.getByLabel('Include opt-in instructors'), 'Space')
  await expect(ranked.getByRole('button', { name: 'Rowan Finch' })).toBeVisible()
  await type(ranked.getByRole('searchbox', { name: 'Find instructor' }), 'Avery')
  await type(ranked.getByLabel('Override reason (optional)'), 'Crew rotation')
  await activate(ranked.getByRole('button', { name: 'Avery Moss' }))
  await activate(page.getByRole('button', { name: 'Pick Jamie Solis' }))
  await activate(load.getByRole('button', { name: 'Fun jumper slot' }))
  await expect(load.locator('.block-title').getByText('Jamie Solis')).toBeVisible()
  await activate(load.getByRole('button', { name: 'Tandem passenger slot' }))
  const passengerSearch = page.getByRole('combobox', { name: 'Find tandem passenger' })
  await expect(passengerSearch).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(load.getByRole('button', { name: 'Tandem passenger slot' })).toBeFocused()
  await page.keyboard.press('Enter')
  await type(passengerSearch, 'Nina')
  await expect(page.getByRole('option', { name: /Nina Wells/ })).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  for (const warning of ['Passenger exceeds the instructor’s 205 lb limit', 'Passenger exceeds the 220 lb overweight limit']) {
    const button = load.getByRole('button', { name: warning, exact: true })
    await activate(button)
    await activate(page.getByRole('dialog', { name: 'Clear flag' }).getByRole('button', { name: 'Confirm clear' }))
    await expect(button).toHaveCount(0)
  }

  const panel = page.getByRole('region', { name: 'Next load · Load 3' })
  await expect(panel.getByText('Unknown', { exact: true }).first()).toBeVisible()
  await activate(panel.getByRole('button', { name: 'Mark aircraft ready' }))
  await activate(panel.getByRole('button', { name: 'Mark Avery Moss ready', exact: true }))
  await expect(panel.getByText('Ready now', { exact: true })).toBeVisible()
  await activate(page.getByRole('button', { name: 'Set weather hold', exact: true }))
  await type(page.getByLabel('Weather hold reason'), 'Low visibility')
  await activate(page.getByRole('button', { name: 'Confirm weather hold' }))
  await activate(load.getByLabel('Change load state'))
  await expect(load.getByRole('button', { name: 'Boarding', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await activate(page.getByRole('button', { name: 'Lift weather hold', exact: true }))
  await activate(page.getByRole('button', { name: 'Confirm lift' }))
  for (const label of ['Boarding', 'Airborne', 'Landed', 'Completed']) {
    await activate(load.getByLabel('Change load state'))
    await activate(load.getByRole('button', { name: label, exact: true }))
    await expect(load.getByLabel('Change load state')).toHaveText(label)
  }
  await expect(page.getByText('Turnaround 0 of 5', { exact: true })).toBeVisible()
  await activate(page.getByRole('button', { name: 'New load', exact: true }), 'Space')
  const next = page.getByRole('region', { name: 'Load 5', exact: true })
  await expect(next).toBeFocused()
  await expect(next.getByText('No time set')).toBeVisible()
  await activate(next.getByRole('button', { name: 'Add time' }))
  await expect(next.getByLabel('Planned time (Denver)')).toBeVisible()
  await activate(next.getByRole('button', { name: 'Close time editor' }))
  for (const label of ['Boarding', 'Created']) {
    await activate(next.getByLabel('Change load state'))
    await activate(next.getByRole('button', { name: label, exact: true }))
    await expect(next.getByLabel('Change load state')).toHaveText(label)
  }
  await activate(nav.getByRole('link', { name: 'Workload' }))
  await expect(page.getByRole('region', { name: 'Instructor workload' })).toContainText('Avery Moss')
  await activate(page.getByRole('radio', { name: 'Jumps', exact: true }), 'ArrowRight')
  await expect(page.getByRole('radio', { name: 'Passenger weight', exact: true })).toBeChecked()
  await focus(page.getByRole('group', { name: 'Instructor slices' }).getByRole('img', { name: /^Avery Moss/ }))
  await activate(page.getByRole('button', { name: 'Show table for share of the day' }))
  await expect(page.getByRole('table', { name: 'Share of the day data' })).toBeVisible()

  await activate(nav.getByRole('link', { name: 'Admin' }))
  const capacity = page.getByLabel('Demo Aircraft seat capacity')
  await focus(capacity)
  await page.keyboard.press('ArrowUp')
  await activate(page.getByRole('button', { name: 'Save capacity' }))
  await expect(page.getByText('Admin changes saved.', { exact: true })).toBeVisible()
  await expect(capacity).toHaveValue('19')
  const packageForm = page.getByRole('form', { name: 'Edit package Tandem Jump' })
  const price = packageForm.getByLabel('Price (USD)')
  await focus(price)
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+End')
  await page.keyboard.insertText('$249.50')
  await activate(packageForm.getByRole('button', { name: 'Save package' }))
  await expect(price).toHaveValue('$249.50')
  await activate(page.getByText('Add turnaround item', { exact: true }))
  const checklistForm = page.getByRole('form', { name: 'Add turnaround item' })
  await type(checklistForm.getByLabel('Checklist label'), 'Radios ready')
  await activate(checklistForm.getByRole('button', { name: 'Add checklist item' }))
  await expect(page.getByText('Radios ready', { exact: true })).toBeVisible()
  await activate(page.getByRole('radio', { name: 'Canopy green', exact: true }), 'ArrowRight')
  await expect(page.getByRole('radio', { name: 'Forest', exact: true })).toBeChecked()
  await activate(page.getByRole('button', { name: 'Save theme', exact: true }))
  await expect(page.getByText('Theme saved for the hub.')).toBeVisible()
  const demo = page.getByRole('region', { name: 'Demo tools' })
  await activate(demo.getByRole('button', { name: 'Add demo arrivals' }))
  await expect(demo.getByText('Added 6 demo arrivals.')).toBeVisible()
  await activate(demo.getByRole('switch', { name: 'Auto-arrivals' }), 'Space')
  await expect(demo.getByText('Auto-arrivals on · every 5 minutes')).toBeVisible()
  await activate(demo.getByRole('switch', { name: 'Auto-arrivals' }), 'Space')
  await expect(demo.getByText('Auto-arrivals off', { exact: true })).toBeVisible()

})

test('renders loading, error, retry, and empty states across operational screens', async ({ page, hub }) => {
  await signIn(page, hub.origin)
  const notice = 'Fixture could not load'
  const main = page.getByRole('main')
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  const examples = [
    { screen: 'Customers', endpoint: 'customers', empty: 'No customers match this search.', payload: { customers: [] } },
    { screen: 'Manifest', endpoint: 'manifest', empty: 'Create a load to start the manifest.', payload: { loads: [], aircraft: [], duration: null, flags: [] } },
    { screen: 'Workload', endpoint: 'workload', empty: 'No instructors in the roster.', payload: { instructors: [] } },
    { screen: 'Admin', endpoint: 'admin', empty: 'No aircraft configured.', payload: { aircraft: [], packages: [], staff: [], restrictions: [] } },
    { screen: 'Today', endpoint: 'today', empty: 'No more arrivals expected today.', payload: { customers: [] } },
  ]
  for (const { screen, endpoint, empty, payload } of examples) {
    if (screen === 'Workload') await nav.getByRole('link', { name: 'Customers' }).click()
    let release!: () => void
    const waiting = new Promise<void>(resolve => { release = resolve })
    let attempts = 0
    const url = new RegExp(`/api/${endpoint}(?:\\?.*)?$`)
    await page.route(url, async route => {
      if (attempts++ === 0) {
        await waiting
        await route.fulfill({ status: 500, json: { code: 'TEST_UNAVAILABLE', message: notice } })
      } else {
        const response = await route.fetch()
        await route.fulfill({ response, json: { ...await response.json(), ...payload } })
      }
    })
    await nav.getByRole('link', { name: screen, exact: true }).click()
    try {
      await expect(main.getByText('Loading from the hub…', { exact: true }).first()).toBeVisible()
    } finally { release() }
    const alert = main.getByRole('alert').filter({ hasText: notice })
    await expect(alert).toBeVisible()
    await alert.getByRole('button', { name: 'Retry' }).click()
    await expect(main.getByText(empty, { exact: true })).toBeVisible()
    await page.unroute(url)
  }
})

test('keeps primary desktop controls at least 40 pixels tall', async ({ page, hub }) => {
  await page.setViewportSize({ width: 1440, height: 1080 })
  await page.goto(hub.origin)
  const height = async (control: Locator, minimum = 40) => {
    await expect(control).toBeVisible()
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(minimum)
  }
  await height(page.getByRole('button', { name: 'Sign in' }))
  await height(page.getByLabel('Username'), 56)
  await height(page.getByLabel('Password'), 56)
  await signIn(page, hub.origin)
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  for (const name of ['Today', 'Customers', 'Manifest', 'Workload', 'Admin']) await height(nav.getByRole('link', { name, exact: true }))
  await height(page.getByRole('button', { name: 'Set weather hold', exact: true }))
  await nav.getByRole('link', { name: 'Customers', exact: true }).click()
  await height(page.getByRole('button', { name: 'Search', exact: true }))
  await height(page.getByRole('link', { name: 'New booking' }), 56)
  await page.getByRole('link', { name: 'New booking' }).click()
  await height(page.getByRole('button', { name: 'Create booking' }))
  await nav.getByRole('link', { name: 'Manifest', exact: true }).click()
  await height(page.getByRole('button', { name: 'Create load' }))
  await height(page.getByRole('button', { name: 'Instructor slot' }).first())
  await nav.getByRole('link', { name: 'Admin', exact: true }).click()
  await height(page.getByRole('button', { name: 'Save capacity', exact: true }))
})

if (process.env.CANOPY_RECORD_MOTION === '1') {
  test('records motion review clips', async ({ browser, page, hub }, info) => {
    test.setTimeout(90_000)
    const record = async (filename: string, run: (review: Page) => Promise<void>) => {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 1050 }, reducedMotion: 'no-preference',
        recordVideo: { dir: info.outputPath('videos'), size: { width: 1440, height: 1050 } },
      })
      const review = await context.newPage()
      const clip = review.video()!
      try {
        await openManifest(review, hub.origin)
        await run(review)
        // Retain the settled confirmation in the review clip.
        await review.waitForTimeout(700)
      } finally {
        await context.close()
      }
      await clip.saveAs(`docs/design/motion/${filename}.webm`)
    }

    await record('drag-and-snap', async review => {
      const load = await createLoad(review, 5, '14:00')
      const tray = review.getByRole('region', { name: 'Unassigned tray' })
      const instructor = tray.getByRole('listitem').filter({ hasText: 'Ellis Hart' })
      const passenger = tray.getByRole('listitem').filter({ hasText: 'Theo Park' })
      await dragBlock(review, instructor, load.getByRole('button', { name: 'Instructor slot' }))
      await expect(load.locator('.block-title').getByText('Ellis Hart', { exact: true })).toBeVisible()
      await dragBlock(review, passenger, load.getByRole('button', { name: 'Tandem passenger slot' }))
      await expect(load.locator('.instructor-mouth .block-title').getByText('Theo Park', { exact: true })).toBeVisible()
    })

    await record('rejected-drop', async review => {
      const load = await createLoad(review, 6, '15:00')
      const tray = review.getByRole('region', { name: 'Unassigned tray' })
      const instructor = tray.getByRole('listitem').filter({ hasText: 'Rowan Finch' })
      await dragBlock(review, instructor, load.getByRole('button', { name: 'Fun jumper slot' }))
      await expect(review.locator('[data-motion-return="true"]')).toHaveCount(1)
      await expect(review.getByRole('alert')).toContainText('jump type does not match this slot')
      await expect(instructor).toHaveCount(1)
    })

    await openManifest(page, hub.origin)
    await record('live-update-observer', async observer => {
      const observed = observer.getByRole('region', { name: 'Load 6', exact: true })
      const slot = observed.getByRole('button', { name: 'Instructor slot' })
      await slot.scrollIntoViewIfNeeded()
      const main = page.getByRole('region', { name: 'Load 6', exact: true })
      await page.getByRole('button', { name: 'Pick Rowan Finch' }).click()
      await main.getByRole('button', { name: 'Instructor slot' }).click()
      const changed = observed.locator('.manifest-block').filter({ hasText: 'Rowan Finch' })
      await expect(changed).toHaveAttribute('data-live-highlight', 'true')
    })
  })
}

test('creates a load without a planned time and sets it later', async ({ page, hub }) => {
  await openManifest(page, hub.origin)
  await page.getByRole('button', { name: 'Create load', exact: true }).click()
  const load = page.getByRole('region', { name: 'Load 5', exact: true })
  await expect(load.getByText('No time set')).toBeVisible()
  await load.getByRole('button', { name: 'Add time' }).press('Enter')
  await load.getByLabel('Planned time (Denver)').fill('2026-12-05T15:00')
  await load.getByRole('button', { name: 'Save planned time' }).press('Enter')
  await expect(load.getByText('No time set')).toHaveCount(0)
})

test('edits a package price in dollars and preserves integer cents', async ({ page, hub }) => {
  await signIn(page, hub.origin)
  await page.getByRole('link', { name: 'Admin', exact: true }).click()
  const form = page.getByRole('form', { name: 'Edit package Tandem Jump' })
  const price = form.getByLabel('Price (USD)')
  await price.fill('249.005')
  await form.getByRole('button', { name: 'Save package' }).press('Enter')
  await expect(form.getByText('with up to two decimal places.', { exact: false })).toBeVisible()
  await price.fill('$249.50')
  await form.getByRole('button', { name: 'Save package' }).press('Enter')
  await expect(page.getByText('Admin changes saved.')).toBeVisible()
  const packages = (await (await page.request.get(hub.origin + '/api/packages')).json()).packages
  expect(packages.find((item: { id: string }) => item.id === 'demo-tandem').priceCents).toBe(24950)
})

test('shows compact media chips, supports mouse and keyboard menus, and filters by None (N)', async ({ page, hub }) => {
  await signIn(page, hub.origin)
  await page.getByRole('link', { name: 'Customers', exact: true }).click()
  const table = page.getByRole('main').getByRole('table')
  await expect(table.getByRole('columnheader')).toHaveText(['Customer', 'Media', 'Scheduled arrival', 'Check-in'])
  const rowFor = (name: string) => table.getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) })
  for (const [name, letter] of [['Maya Brooks', 'P'], ['Skyler Fox', 'V'], ['Tatum Gray', 'B'], ['Theo Park', 'U'], ['Casey Lane', 'N']]) {
    await expect(rowFor(name).getByRole('button', { name: /^Media package:/ })).toHaveText(letter)
  }
  const tandem = table.getByRole('row').filter({ hasText: /Tandem · (Reservation|Walk-in)/ })
  await expect(tandem).toHaveCount(8)
  await expect(tandem.getByRole('button', { name: /^Media package:/ })).toHaveCount(8)
  await expect(table.getByRole('row').filter({ hasText: /(Fun jumper|AFF) ·/ }).locator('.media-badge')).toHaveCount(0)

  const photos = rowFor('Maya Brooks').getByRole('button', { name: 'Media package: Photos. Change.' })
  const menu = page.getByRole('menu', { name: 'Media package: Photos. Change.' })
  await photos.hover()
  await expect(page.getByRole('tooltip')).toHaveText('Photos package')
  await photos.click()
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitemradio', { checked: true })).toContainText('Photos')
  await expect(menu.getByRole('menuitemradio', { name: /\bVideo\b.*\$309\.00/ })).toBeVisible()
  await page.getByRole('heading', { name: 'Customers', exact: true }).click()
  await expect(menu).toHaveCount(0)

  await photos.press('ArrowDown')
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(photos).toBeFocused()
  await expect(menu).toHaveCount(0)
  await photos.press('Enter')
  await page.keyboard.type('video')
  await page.keyboard.press('Enter')
  const confirmation = page.getByRole('dialog', { name: 'Confirm media package' })
  await expect(confirmation.getByText('Photos → Video')).toBeVisible()
  await expect(confirmation.getByText('+$20.00', { exact: true })).toBeVisible()
  await expect(confirmation.getByLabel('Paid status')).toHaveValue('owes')
  await confirmation.getByRole('button', { name: 'Confirm package' }).click()
  const video = rowFor('Maya Brooks').getByRole('button', { name: 'Media package: Video. Change.' })
  await expect(video).toBeFocused()
  await rowFor('Maya Brooks').getByRole('link', { name: 'Maya Brooks' }).click()
  await expect(page.getByRole('definition').filter({ hasText: 'Video · $309.00' })
    .getByRole('button', { name: 'Media package: Video. Change.' })).toBeVisible()

  await page.getByRole('navigation').getByRole('link', { name: 'Customers', exact: true }).click()
  await page.getByRole('button', { name: 'Media package: All', exact: true }).click()
  await page.getByRole('menuitemradio', { name: 'None (N)', exact: true }).click()
  await expect(page).toHaveURL(/media=N/)
  await expect(table.getByRole('row')).toHaveCount(3)
  await expect(table.getByRole('button', { name: 'Media package: none. Change.' })).toHaveCount(2)
  await page.getByText('Media key', { exact: true }).press('Enter')
  await expect(page.getByText('No media package', { exact: true })).toBeVisible()
})

test('displays N on a tandem tray card without adding a package control', async ({ page, hub }) => {
  await signIn(page, hub.origin)
  await createBooking(page, 'Tray Media Example', 'walk_in')
  await saveChecklist(page, '170')
  await page.getByRole('navigation').getByRole('link', { name: 'Manifest', exact: true }).click()
  const card = page.getByRole('region', { name: 'Unassigned tray' }).getByRole('listitem').filter({ hasText: 'Tray Media Example' })
  await expect(card.getByRole('img', { name: 'Media package: none' })).toHaveText('N')
  await expect(card.getByRole('button', { name: /^Media package:/ })).toHaveCount(0)
  await expect(card).toHaveAttribute('draggable', 'true')
})

test('attaches a flyer only to a tandem passenger with a flyer package', async ({ page, hub }) => {
  await openManifest(page, hub.origin)
  const load = page.getByRole('region', {name:'Load 4', exact:true})
  await expect(load.getByText('1 media flyer needed')).toBeVisible()
  const slot = load.getByRole('button', {name:'Media flyer slot'})
  await slot.press('Enter')
  await load.getByRole('searchbox', {name:'Find media flyer'}).fill('Sam')
  await load.getByRole('button', {name:'Sam Mercer', exact:true}).press('Enter')
  await expect(load.locator('.media-dock .block-title').getByText('Sam Mercer')).toBeVisible()
  await expect(load.getByText('1 media flyer needed')).toHaveCount(0)
  await load.getByRole('button', {name:'Remove Sam Mercer'}).press('Enter')
  const tray = page.getByRole('region', {name:'Unassigned tray'})
  const pick = tray.getByRole('button', {name:'Pick Sam Mercer', exact:true})
  await expect(pick).toBeEnabled()
  await pick.press('Enter')
  await expect(pick).toHaveAttribute('aria-pressed', 'true')
  await slot.press('Enter')
  await expect(load.locator('.media-dock .block-title').getByText('Sam Mercer')).toBeVisible()
  await load.getByRole('button', {name:'Remove Sam Mercer'}).press('Enter')
  const sam = tray.getByRole('listitem').filter({hasText:'Sam Mercer'})
  await dragBlock(page, sam, load.getByRole('button', {name:'Fun jumper slot'}))
  await expect(page.getByRole('alert')).toContainText('does not match')
  await expect(page.locator('[data-motion-return="true"]')).toHaveCount(0)
  await sam.dragTo(slot, { sourcePosition: { x: 25, y: 12 } })
  await expect(load.locator('.media-dock .block-title').getByText('Sam Mercer')).toBeVisible()
})

test('corrects load states through one dialog and supports keeping or voiding completed jumps', async ({ page, hub }) => {
  await openManifest(page, hub.origin)
  const completed = (view: Locator, instructor: string) => view
    .getByRole('region', { name: instructor, exact: true }).locator('dl > div').filter({ has: page.getByText('Completed', { exact: true }) })
  const panel = page.getByRole('complementary', { name: 'Instructor workload' })
  const historical = page.getByRole('region', { name: 'Load 2', exact: true })
  const following = page.getByRole('region', { name: 'Load 4', exact: true })
  await (await stateChoice(historical, 'Created')).press('Enter')
  let dialog = page.getByRole('dialog', { name: 'Correct load 2' })
  await dialog.getByRole('button', {name:'Cancel', exact:true}).press('Enter')
  await expect(historical.getByLabel('Change load state')).toHaveText('Completed')
  await (await stateChoice(historical, 'Created')).press('Enter')
  await dialog.getByRole('radio', {name:'Keep as they are'}).check()
  await dialog.getByRole('radio', {name:'Keep counted'}).check()
  await dialog.getByRole('button', {name:'Apply correction'}).press('Enter')
  await expect(historical.getByLabel('Change load state')).toHaveText('Created')
  await expect(following.getByLabel('Change load state')).toHaveText('Boarding')
  await expect(historical.getByRole('button', {name:'Remove Nina Wells'})).toBeDisabled()
  await expect(completed(panel, 'Avery Moss')).toContainText('1 jump · 232 lb')

  const empty = await createLoad(page, 5, '16:00')
  await (await stateChoice(empty, 'Boarding')).press('Enter')
  await expect(empty.getByLabel('Change load state')).toHaveText('Boarding')
  await (await stateChoice(empty, 'Created')).press('Enter')
  await expect(empty.getByLabel('Change load state')).toHaveText('Created')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  const other = page.getByRole('region', { name: 'Load 1', exact: true })
  await (await stateChoice(other, 'Created')).press('Enter')
  dialog = page.getByRole('dialog', { name: 'Correct load 1' })
  await dialog.getByRole('radio', {name:'Reset following loads'}).check()
  await dialog.getByRole('radio', {name:'Remove from workload until completed again'}).check()
  await dialog.getByRole('button', {name:'Apply correction'}).press('Enter')
  await expect(other.getByLabel('Change load state')).toHaveText('Created')
  await expect(following.getByLabel('Change load state')).toHaveText('Created')
  await expect(other.getByRole('button', {name:'Remove Theo Park'})).toBeEnabled()
  await expect(completed(panel, 'Ellis Hart')).toContainText('0 jumps · 0 lb')
  await page.getByRole('link', { name: 'Workload', exact: true }).press('Enter')
  const dashboard = page.getByRole('region', { name: 'Instructor workload' })
  await expect(completed(dashboard, 'Avery Moss')).toContainText('1 jump · 232 lb')
  await expect(completed(dashboard, 'Ellis Hart')).toContainText('0 jumps · 0 lb')
})

test('creates from the far-right tile with mouse and keyboard and focuses the new load', async ({ page, hub }) => {
  await openManifest(page, hub.origin)
  const tile = page.getByRole('button', { name: 'New load', exact: true })
  await tile.click()
  const fifth = page.getByRole('region', { name: 'Load 5', exact: true })
  await expect(fifth).toBeFocused()
  await expect(fifth.getByText('No time set')).toBeVisible()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await tile.press('Space')
  const sixth = page.getByRole('region', { name: 'Load 6', exact: true })
  await expect(sixth).toBeFocused()
  await expect(sixth.getByText('No time set')).toBeVisible()
  expect(await sixth.evaluate(element => element.getAnimations().length)).toBe(0)
})

test('shares keyboard checklist updates and resets the operation on landing', async ({ page, browser, hub }) => {
  const observer = await browser.newPage()
  try {
    await Promise.all([openManifest(page, hub.origin), openManifest(observer, hub.origin)])
    await page.getByText('Turnaround 0 of 5', { exact: true }).press('Enter')
    await page.getByRole('checkbox', { name: 'Packers ready' }).press('Space')
    await expect(observer.getByText('Turnaround 1 of 5', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Fuel ready: Not needed' }).press('Enter')
    await expect(observer.getByText('Turnaround 1 of 4', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    const load = await createLoad(page, 5, '15:30')
    for (const state of ['Boarding', 'Airborne', 'Landed']) {
      await (await stateChoice(load, state)).press('Enter')
      await expect(load.getByLabel('Change load state')).toHaveText(state)
    }
    await expect(observer.getByText('Turnaround 0 of 5', { exact: true })).toBeVisible()
    await observer.getByText('Turnaround 0 of 5', { exact: true }).press('Enter')
    await expect(observer.getByRole('checkbox', { name: 'Packers ready' })).not.toBeChecked()
  } finally { await observer.close() }
})

test('keeps instructor stats, donut and bars consistent through keep, void and re-completion in two sessions', async ({ page, browser, hub }) => {
  const observer = await browser.newPage()
  const nav = (target: Page, name: string) => target.getByRole('navigation').getByRole('link', { name, exact: true })
  const panel = (target: Page) => target.getByRole('complementary', { name: 'Instructor workload' })
  const dashboard = (target: Page) => target.getByRole('region', { name: 'Instructor workload' })
  const stats = (view: Locator, name: string) => view.getByRole('region', { name, exact: true }).locator('.workload-stats')
  const completed = (view: Locator, name: string) => stats(view, name)
    .locator('div').filter({ hasText: /^Completed/ }).locator('dd')
  const share = (target: Page) => target.getByRole('region', { name: 'Share of the day', exact: true })
  const slices = (target: Page) => share(target).getByRole('group', { name: 'Instructor slices' })
  const chart = (target: Page) => target.getByRole('region', { name: 'Passenger weight comparison' })
  try {
    await Promise.all([openManifest(page, hub.origin), signIn(observer, hub.origin)])
    await nav(observer, 'Workload').click()
    await expect(observer.getByRole('heading', { name: 'Workload', exact: true })).toBeFocused()
    await expect(observer.locator('#manifest-columns')).toHaveCount(0)
    const names = ['Avery Moss', 'Drew Bishop', 'Ellis Hart', 'Rowan Finch']
    for (const name of names) {
      const compact = stats(panel(page), name)
      await expect(compact).toBeVisible()
      const numbers = (statRows: Locator) => statRows.locator('div').filter({ hasNotText: 'Since last jump' }).allTextContents()
      await expect.poll(() => numbers(stats(dashboard(observer), name))).toEqual(await numbers(compact))
    }
    await share(observer).getByRole('radio', { name: 'Passenger weight' }).check()
    await expect(slices(observer).getByRole('img', { name: /^Ellis Hart, 184 lb/ })).toBeVisible()
    await share(observer).getByRole('button', { name: 'Show table for share of the day' }).press('Enter')
    await expect(share(observer).getByRole('row', { name: /Ellis Hart 184/ })).toBeVisible()
    await share(observer).getByRole('radio', { name: 'Committed' }).check()
    await expect(share(observer).getByRole('row', { name: /Drew Bishop 168 100%/ })).toBeVisible()
    await share(observer).getByRole('radio', { name: 'Completed' }).check()
    await share(observer).getByRole('button', { name: 'Show chart for share of the day' }).press('Enter')
    await chart(observer).getByRole('button', { name: 'Show table for passenger weight comparison' }).press('Enter')
    await expect(chart(observer).getByRole('row', { name: /Ellis Hart 184 0/ })).toBeVisible()
    await chart(observer).getByRole('button', { name: 'Show chart for passenger weight comparison' }).press('Enter')

    const load = page.getByRole('region', { name: 'Load 1', exact: true })
    async function reopen(choice: string) {
      await (await stateChoice(load, 'Created')).press('Enter')
      const dialog = page.getByRole('dialog', { name: 'Correct load 1' })
      await dialog.getByRole('radio', { name: 'Keep as they are' }).check()
      await dialog.getByRole('radio', { name: choice }).check()
      await dialog.getByRole('button', { name: 'Apply correction' }).press('Enter')
      await expect(load.getByLabel('Change load state')).toHaveText('Created')
    }
    async function complete() {
      for (const state of ['Boarding', 'Airborne', 'Landed', 'Completed']) {
        await (await stateChoice(load, state)).press('Enter')
        await expect(load.getByLabel('Change load state')).toHaveText(state)
      }
    }
    async function expectEllis(counted: boolean) {
      const summary = counted ? '1 jump · 184 lb' : '0 jumps · 0 lb'
      await expect(completed(panel(page), 'Ellis Hart')).toHaveText(summary)
      await expect(completed(dashboard(observer), 'Ellis Hart')).toHaveText(summary)
      await expect(chart(observer).getByRole('img', { name: `Ellis Hart, completed weight, ${counted ? 184 : 0} lb` })).toBeVisible()
      await expect(chart(observer).getByRole('img', { name: 'Ellis Hart, committed weight, 0 lb' })).toBeVisible()
      await expect(slices(observer).getByRole('img', { name: /^Ellis Hart, 184 lb/ })).toHaveCount(counted ? 1 : 0)
    }

    await reopen('Keep counted')
    await expectEllis(true)
    await complete()
    await expectEllis(true)
    await reopen('Remove from workload until completed again')
    await expectEllis(false)
    await share(observer).getByRole('radio', { name: 'Committed' }).check()
    await expect(slices(observer).getByRole('img', { name: /^Ellis Hart/ })).toHaveCount(0)
    await share(observer).getByRole('radio', { name: 'Completed' }).check()
    await complete()
    await expectEllis(true)

    await nav(page, 'Workload').click()
    await nav(observer, 'Manifest').click()
    await expect(completed(dashboard(page), 'Ellis Hart')).toHaveText('1 jump · 184 lb')
    await expect(completed(panel(observer), 'Ellis Hart')).toHaveText('1 jump · 184 lb')
  } finally { await observer.close() }
})

test('previews theme colors, updates a second session, styles first paint and resets under reduced motion', async ({ page, browser, hub }) => {
  const observer = await browser.newPage({ reducedMotion: 'reduce' })
  const applied = (target: Page, token: string) => target.locator('html')
    .evaluate((root, name) => getComputedStyle(root).getPropertyValue(`--${name}`).trim(), token)
  const primary = (seed: string) => themePalette(seed)!.primary
  try {
    await Promise.all([signIn(page, hub.origin), signIn(observer, hub.origin)])
    await page.getByRole('link', { name: 'Admin', exact: true }).click()
    const appearance = page.getByRole('region', { name: 'Appearance', exact: true })
    const save = appearance.getByRole('button', { name: 'Save theme' })
    const initialBlock = await applied(observer, 'block-instructor')
    const initialInfo = await applied(observer, 'info-container')
    await appearance.getByRole('radio', { name: 'Ocean' }).check()
    await expect(appearance.getByText('WCAG AA contrast passed')).toBeVisible()
    expect(await applied(page, 'primary')).toBe(primary(defaultThemeSeed))
    const preview = appearance.getByRole('region', { name: 'Theme preview' })
    expect(await preview.evaluate(node => getComputedStyle(node).getPropertyValue('--primary').trim())).toBe(primary('#266190'))
    await save.press('Enter')
    await expect.poll(() => applied(observer, 'primary')).toBe(primary('#266190'))
    await expect.poll(() => applied(page, 'primary')).toBe(primary('#266190'))
    const hex = appearance.getByRole('textbox', { name: 'Hex color' })
    await hex.fill('#12zz34')
    await expect(save).toBeDisabled()
    await expect(appearance.getByText('Preview unavailable for this color')).toBeVisible()
    expect(await applied(observer, 'primary')).toBe(primary('#266190'))
    await hex.fill('#a03180')
    await expect(appearance.getByText('WCAG AA contrast passed')).toBeVisible()
    await save.press('Enter')
    await expect.poll(() => applied(observer, 'primary')).toBe(primary('#a03180'))
    expect(await applied(observer, 'block-instructor')).toBe(initialBlock)
    expect(await applied(observer, 'info-container')).toBe(initialInfo)

    await observer.route('**/assets/*.js', route => route.abort())
    await observer.reload()
    await expect(observer.locator('#canopy-initial-theme')).toHaveAttribute('data-seed', '#a03180')
    expect(await applied(observer, 'primary')).toBe(primary('#a03180'))
    await observer.unroute('**/assets/*.js')
    await observer.reload()
    await expect(observer.getByText('Hub connected', { exact: true })).toBeVisible()
    await appearance.getByRole('button', { name: 'Reset to default' }).press('Enter')
    await expect.poll(() => applied(observer, 'primary')).toBe(primary(defaultThemeSeed))
    await expect(observer.locator('html')).not.toHaveAttribute('data-theme-transition', '')
  } finally { await observer.close() }
})

for (const width of [1440, 1920]) test(`keeps Workload charts and tables readable at ${width}px`, async ({ page, hub }) => {
  await page.setViewportSize({ width, height: 1080 })
  await signIn(page, hub.origin)
  await page.getByRole('link', { name: 'Workload', exact: true }).click()
  const charts = page.locator('.workload-charts > section')
  await expect(charts).toHaveCount(2)
  const [share, comparison] = await Promise.all([charts.nth(0).boundingBox(), charts.nth(1).boundingBox()])
  expect(share!.width).toBeGreaterThanOrEqual(448)
  expect(comparison!.width).toBeGreaterThanOrEqual(448)
  expect(share!.x + share!.width).toBeLessThan(comparison!.x)
  expect(comparison!.x + comparison!.width).toBeLessThanOrEqual(width)
  await page.getByRole('button', { name: 'Show table for share of the day' }).press('Enter')
  await page.getByRole('button', { name: 'Show table for passenger weight comparison' }).press('Enter')
  for (const name of ['Share of the day data', 'Passenger weight comparison data']) {
    const table = page.getByRole('table', { name })
    await expect(table).toBeVisible()
    expect(await table.evaluate(element => element.parentElement!.scrollWidth)).toBeLessThanOrEqual(
      await table.evaluate(element => element.parentElement!.clientWidth),
    )
  }
})

test('animates Workload charts with full motion and uses static geometry with either reduced preference', async ({ page, hub }) => {
  await page.addInitScript(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args)
      const root = document.documentElement
      if (this.classList.contains('chart-slice')) {
        root.dataset.chartSweeps = String(Number(root.dataset.chartSweeps ?? 0) + 1)
      }
      if (this.classList.contains('workload-bar-fill')) {
        root.dataset.chartGrowth = String(Number(root.dataset.chartGrowth ?? 0) + 1)
      }
      return animation
    }
  })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await signIn(page, hub.origin)
  await page.getByRole('link', { name: 'Workload', exact: true }).click()
  const root = page.locator('html')
  await expect(root).toHaveAttribute('data-chart-sweeps', /[1-9]/)
  await expect(root).toHaveAttribute('data-chart-growth', /[1-9]/)

  const share = page.getByRole('region', { name: 'Share of the day', exact: true })
  const sweeps = await root.getAttribute('data-chart-sweeps')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(root).toHaveAttribute('data-reduced-motion', 'true')
  await share.getByRole('radio', { name: 'Passenger weight' }).check()
  await expect(share.getByRole('img', { name: /^Ellis Hart, 184 lb/ })).toBeVisible()
  await expect(root).toHaveAttribute('data-chart-sweeps', sweeps!)

  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.getByText('DZM', { exact: true }).press('Enter')
  await page.getByRole('radio', { name: 'Reduced', exact: true }).press('Space')
  await expect(root).toHaveAttribute('data-reduced-motion', 'true')
  await page.keyboard.press('Escape')
  await share.getByRole('radio', { name: 'Committed' }).check()
  await expect(share.getByRole('img', { name: /^Drew Bishop, 168 lb/ })).toBeVisible()
  await expect(root).toHaveAttribute('data-chart-sweeps', sweeps!)
})

test('combines customer filters with the keyboard and restores them from the URL', async ({ page, hub }) => {
  await signIn(page, hub.origin)
  await page.goto(hub.origin + '/#customers')
  const status = page.getByRole('button', { name: 'Status: All', exact: true })
  await status.press('ArrowDown')
  await page.keyboard.press('r')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Status: Ready for a load', exact: true })).toBeFocused()
  await expect(page).toHaveURL(/status=ready/)
  const paid = page.getByRole('button', { name: 'Paid: All', exact: true })
  await paid.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/status=ready&paid=paid/)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Paid: Paid', exact: true })).toBeVisible()
  await expect(page.getByText(/^\d+ customers?$/)).toBeVisible()
  await page.getByRole('button', { name: 'Date: All', exact: true }).press('Enter')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Date: All', exact: true })).toBeFocused()
  await page.getByRole('button', { name: 'Clear filters', exact: true }).press('Enter')
  await expect(page).toHaveURL(/#customers$/)
})

test('changes a tandem media package by keyboard and adds the flyer slot in a second session', async ({ page, browser, hub }) => {
  const other = await browser.newContext()
  try {
    const observer = await other.newPage()
    await Promise.all([openManifest(page, hub.origin), openManifest(observer, hub.origin)])
    const load = page.getByRole('region', { name: 'Load 4', exact: true })
    const observed = observer.getByRole('region', { name: 'Load 4', exact: true })
    const trigger = load.getByRole('button', { name: /^Media package:/ })
    const choose = async (keys: string, difference: string, payment: string) => {
      await trigger.press('Enter')
      await page.keyboard.type(keys)
      await page.keyboard.press('Enter')
      const popover = page.getByRole('dialog', { name: 'Confirm media package' })
      await expect(popover.getByText(difference, { exact: true })).toBeVisible()
      await expect(popover.getByLabel('Paid status')).toHaveValue(payment)
      await expect(popover.getByLabel('Paid status')).toBeFocused()
      await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
      await expect(popover).toHaveCount(0)
    }
    await choose('video', '−$90.00', 'paid')
    await expect(observed.getByRole('button', { name: 'Media flyer slot' })).toHaveCount(0)
    await choose('ultimate', '+$90.00', 'owes')
    await expect(observed.getByRole('button', { name: 'Media flyer slot' })).toBeVisible()
    await expect(observed.getByText('Missing: Paid status')).toBeVisible()
  } finally { await other.close() }
})

const seededColumn = (page: Page, sequence: number) => page.locator(`[data-motion-column="demo-load-${sequence}"]`)
const orderStatus = (page: Page) => page.locator('.load-order-feedback').getByRole('status')

test('explains when the running hub predates load reordering', async ({ page, hub }) => {
  await openManifest(page, hub.origin)
  await page.route('**/load-order', route => route.fulfill({
    status: 404, json: { statusCode: 404, error: 'Not Found', message: 'Route POST not found' },
  }))
  const source = seededColumn(page, 3)
  const handle = source.getByRole('button', { name: 'Reorder Load 3' })
  await handle.press('Space')
  await handle.press('ArrowRight')
  await handle.press('Space')
  await expect(page.getByRole('alert')).toContainText('Restart the hub from the current checkout')
  await expect(source.getByRole('heading', { name: 'Load 3', exact: true })).toBeVisible()
})

test('drags an open load, keeps its crew, updates another session, and undoes the reorder', async ({ page, browser, hub }) => {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } })
  try {
    await page.setViewportSize({ width: 1920, height: 1080 })
    const observer = await context.newPage()
    await Promise.all([openManifest(page, hub.origin), openManifest(observer, hub.origin)])
    const source = seededColumn(page, 3)
    const destination = seededColumn(page, 4)
    await expect(destination.getByText('Finley Reed', { exact: true })).toBeVisible()
    await dragBlock(page, source.getByRole('button', { name: 'Reorder Load 3' }), destination.locator('.load-heading-line'))
    await expect(source.getByRole('heading', { name: 'Load 4', exact: true })).toBeVisible()
    await expect(destination.getByRole('heading', { name: 'Load 3', exact: true })).toBeVisible()
    await expect(destination.getByText('Finley Reed', { exact: true })).toBeVisible()
    await expect(seededColumn(observer, 4).getByRole('heading', { name: 'Load 3', exact: true })).toBeVisible()
    await expect(seededColumn(observer, 1).getByRole('heading', { name: 'Load 1', exact: true })).toBeVisible()
    await expect(orderStatus(page)).toContainText('Loads reordered.')
    await orderStatus(page).getByRole('button', { name: 'Undo' }).click()
    await expect(orderStatus(page)).toContainText('Previous load order restored.')
    await expect(destination.getByRole('heading', { name: 'Load 4', exact: true })).toBeVisible()
    await expect(seededColumn(observer, 4).getByRole('heading', { name: 'Load 4', exact: true })).toBeVisible()
  } finally { await context.close() }
})

test('uses the keyboard and state menu to reorder with static reduced-motion cues', async ({ page, hub }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openManifest(page, hub.origin)
  const source = seededColumn(page, 3)
  const handle = source.getByRole('button', { name: /^Reorder Load/ })
  await handle.press('Space')
  await handle.press('ArrowRight')
  await expect(page.getByText('Load 3 moved to position 2 of 2.', { exact: true })).toHaveCount(1)
  await expect(source.getByRole('heading', { name: 'Load 3', exact: true })).toBeVisible()
  await expect(source).toHaveAttribute('data-order-ghost', 'true')
  await handle.press('Escape')
  await expect(source).not.toHaveAttribute('data-order-ghost', 'true')
  await handle.press('Enter')
  await handle.press('ArrowRight')
  await handle.press('Enter')
  await expect(source.getByRole('heading', { name: 'Load 4', exact: true })).toBeVisible()
  await expect(source).toHaveAttribute('data-order-settled', 'true')
  expect(await source.evaluate(node => node.getAnimations().some(animation => animation.id.includes('load-order')))).toBe(false)
  await expect(handle).toBeFocused()
  await expect(source.getByText('Planned times are out of order')).toBeVisible()
  await source.getByRole('button', { name: 'Change load state' }).press('Enter')
  const earlier = source.getByRole('button', { name: 'Move earlier', exact: true })
  await expect(earlier).toBeEnabled()
  await earlier.press('Enter')
  await expect(source.getByRole('heading', { name: 'Load 3', exact: true })).toBeVisible()
  await expect(await stateChoice(source, 'Boarding')).toBeEnabled()
  await page.keyboard.press('Escape')
  const tray = page.getByRole('region', { name: 'Unassigned tray' })
  await dragBlock(page, tray.getByRole('listitem').filter({ hasText: 'Rowan Finch' }),
    source.getByRole('button', { name: 'Instructor slot' }))
  await expect(source.getByText('Rowan Finch', { exact: true })).toBeVisible()
})

test('keeps the pending order unconfirmed and explains a cross-session version conflict', async ({ page, browser, hub }) => {
  const context = await browser.newContext()
  let release = () => {}
  try {
    const other = await context.newPage()
    await Promise.all([openManifest(page, hub.origin), openManifest(other, hub.origin)])
    await createLoad(page, 5, '15:30')
    await expect(other.getByRole('region', { name: 'Load 5', exact: true })).toBeVisible()
    const hold = new Promise<void>(resolve => { release = resolve })
    await page.route('**/load-order', async route => { await hold; await route.continue() }, { times: 1 })
    const source = seededColumn(page, 3)
    const switchOrder = async (tab: Page, steps: number) => {
      const handle = seededColumn(tab, 3).getByRole('button', { name: 'Reorder Load 3' })
      await handle.press('Space')
      for (let step = 0; step < steps; step++) await handle.press('ArrowRight')
      await handle.press('Space')
    }
    await switchOrder(page, 1)
    await expect(source.getByText('Saving load order…')).toBeVisible()
    await expect(source.getByRole('heading', { name: 'Load 3', exact: true })).toBeVisible()
    await switchOrder(other, 2)
    await expect(seededColumn(other, 3).getByRole('heading', { name: 'Load 5', exact: true })).toBeVisible()
    await expect(source.getByRole('heading', { name: 'Load 3', exact: true })).toBeVisible()
    release()
    await expect(page.getByRole('alert').filter({ hasText: 'A load changed while you were reordering' })).toBeVisible()
    await expect(source.getByRole('heading', { name: 'Load 5', exact: true })).toBeVisible()
  } finally { release(); await context.close() }
})

test('explains locked load positions and auto-scrolls a long carousel while dragging', async ({ page, hub }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await openManifest(page, hub.origin)
  for (let index = 0; index < 5; index++) {
    expect((await page.request.post(hub.origin + '/api/manifest/loads', { data: {} })).status()).toBe(201)
  }
  await expect(page.locator('[data-motion-column]')).toHaveCount(9)
  const board = page.locator('#manifest-columns')
  const handle = seededColumn(page, 3).getByRole('button', { name: 'Reorder Load 3' })
  const locked = seededColumn(page, 2).getByRole('img', { name: /is completed and keeps its position/ })
  await handle.scrollIntoViewIfNeeded()
  const [from, target, area] = await Promise.all([handle.boundingBox(), locked.boundingBox(), board.boundingBox()])
  if (!from || !target || !area) throw new Error('Expected visible drag controls')
  const y = from.y + from.height / 2
  await page.mouse.move(from.x + from.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2 + 22, y, { steps: 4 })
  await page.mouse.move(target.x + target.width / 2, y, { steps: 8 })
  await expect(page.locator('.load-order-feedback')).toContainText('Load 2 is completed and keeps its position.')
  const start = await board.evaluate(node => node.scrollLeft)
  await page.mouse.move(area.x + area.width - 9, y, { steps: 12 })
  await expect.poll(() => board.evaluate(node => node.scrollLeft)).toBeGreaterThan(start + 60)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(seededColumn(page, 2).getByRole('heading', { name: 'Load 2', exact: true })).toBeVisible()
})
