import { expect, test as base } from '@playwright/test'
import type { Page } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHub } from '../../server/src/api/app.js'
import { openDatabase } from '../../server/src/db/connection.js'
import { migrate } from '../../server/src/db/migrations.js'
import { demoCredentials } from '../../server/src/seed/demo.js'
import { seed } from '../../server/src/seed/seed.js'

type Hub = Awaited<ReturnType<typeof createHub>>
type Fixture = {
  origin: string
  stop: () => Promise<void>
  restart: () => Promise<void>
  setHold: () => void
}

const test = base.extend<{ hub: Fixture }>({
  hub: async ({}, use) => {
    const directory = await mkdtemp(join(tmpdir(), 'canopy-e2e-'))
    const db = openDatabase(join(directory, 'hub.sqlite'))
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
        restart: async () => { await start() },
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

test('sign-in, navigation placeholders, protected assets, and sign-out', async ({ page, hub }) => {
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
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(hub.origin + '/login')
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
      await expect(page.getByRole('status')).toContainText('Demo visibility hold')
      await expect(page.getByRole('status')).toContainText('Morgan Vale')
    }
    expect(externalRequests).toEqual([])
  } finally {
    await Promise.all(contexts.map(context => context.close()))
  }
})

test('stops accepting actions, retains stale data, then reconnects after the hub restarts', async ({ page, hub }) => {
  await signIn(page, hub.origin)
  await page.getByRole('link', { name: 'Maya Brooks' }).click()
  await expect(page.getByRole('heading', { name: 'Maya Brooks' })).toBeVisible()
  hub.setHold()
  await expect(page.getByRole('status')).toContainText('Demo visibility hold')

  await hub.stop()
  const stale = page.getByRole('alert')
  await expect(stale).toContainText('Hub unreachable. Edits are disabled.')
  await expect(stale).toContainText('Data is stale. Last updated')
  await expect(page.getByRole('status')).toContainText('Demo visibility hold')
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeDisabled()
  await expect(page.getByRole('heading', { name: 'Maya Brooks' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save check-in' })).toBeDisabled()

  await hub.restart()
  await expect(page.getByText('Hub connected', { exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(stale).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText('Demo visibility hold')
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeEnabled()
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
  await expect(block).toContainText('Tandem passenger · 231 lb')
  await expect(block).toContainText('Ready · Overweight')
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
