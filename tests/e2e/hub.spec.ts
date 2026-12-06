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
  await expect(page.getByRole('heading', { name: 'Hub status' })).toBeVisible()
  await expect(page.getByText('Hub connected', { exact: true })).toBeVisible()
}

test('sign-in, navigation placeholders, protected assets, and sign-out', async ({ page, hub }) => {
  await page.goto(hub.origin)
  await page.getByLabel('Username').fill(demoCredentials.username)
  await page.getByLabel('Password').fill('wrong')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toHaveText('The username or password is incorrect.')

  await signIn(page, hub.origin)
  await expect(page.getByRole('list', { name: 'Planned navigation' }).getByRole('listitem')).toHaveCount(5)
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
  hub.setHold()
  await expect(page.getByRole('status')).toContainText('Demo visibility hold')

  await hub.stop()
  const stale = page.getByRole('alert')
  await expect(stale).toContainText('Hub unreachable. Edits are disabled.')
  await expect(stale).toContainText('Data is stale. Last updated')
  await expect(page.getByRole('status')).toContainText('Demo visibility hold')
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeDisabled()

  await hub.restart()
  await expect(page.getByText('Hub connected', { exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(stale).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText('Demo visibility hold')
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeEnabled()
})
