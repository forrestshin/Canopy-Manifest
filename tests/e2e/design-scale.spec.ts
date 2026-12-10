import { chromium, expect, test } from '@playwright/test'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHub } from '../../server/src/api/app.js'
import { openDatabase } from '../../server/src/db/connection.js'
import { migrate } from '../../server/src/db/migrations.js'
import { seed } from '../../server/src/seed/seed.js'
import { demoCredentials } from '../../server/src/seed/demo.js'

interface BrowserSettings {
  tabs: {
    query(query: { active: boolean; currentWindow: boolean }): Promise<{ id: number }[]>
    setZoom(tab: number, scale: number): Promise<void>
    getZoom(tab: number): Promise<number>
  }
  fontSettings: { setDefaultFontSize(setting: { pixelSize: number }): Promise<void> }
}

test('actual desktop Chromium font setting and tab zoom', async () => {
  test.setTimeout(90000)
  const directory = await mkdtemp(join(tmpdir(), 'canopy-browser-preferences-'))
  const extension = join(directory, 'extension')
  await mkdir(extension)
  await writeFile(join(extension, 'manifest.json'), JSON.stringify({
    manifest_version: 3, name: 'Canopy design QA', version: '1.0', permissions: ['tabs', 'fontSettings'],
    background: { service_worker: 'service.js' },
  }))
  await writeFile(join(extension, 'service.js'), "chrome.runtime.onInstalled.addListener(() => {});")
  const context = await chromium.launchPersistentContext(join(directory, 'profile'), {
    channel: 'chromium', viewport: null, deviceScaleFactor: undefined, args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension, '--window-size=1440,1080'],
  })
  const db = openDatabase(':memory:')
  migrate(db)
  await seed(db)
  const { app } = await createHub(db)
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  try {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
    const page = context.pages()[0]
    await page.goto(origin)
    const initial = await page.evaluate(() => innerWidth)
    expect(initial).toBe(1440)
    for (const preference of ['text', 'zoom']) {
      const zoom = await worker.evaluate(async preference => {
        // Browser extension APIs are available in this service worker.
        const browserApi = (globalThis as typeof globalThis & { chrome: BrowserSettings }).chrome
        const [tab] = await browserApi.tabs.query({ active: true, currentWindow: true })
        await browserApi.fontSettings.setDefaultFontSize({ pixelSize: preference === 'text' ? 24 : 16 })
        await browserApi.tabs.setZoom(tab.id, preference === 'zoom' ? 2 : 1)
        return browserApi.tabs.getZoom(tab.id)
      }, preference)
      expect(zoom).toBe(preference === 'zoom' ? 2 : 1)
      if (preference === 'text') await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('24px')
      if (preference === 'zoom') await expect.poll(() => page.evaluate(() => innerWidth)).toBe(720)
      const fit = async () => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
      }
      await fit()
      await page.getByLabel('Username').fill(demoCredentials.username)
      await page.getByLabel('Password').fill(demoCredentials.password)
      await page.getByRole('button', { name: 'Sign in' }).click()
      await expect(page.getByText('Hub connected')).toBeVisible()
      const nav = page.getByRole('navigation', { name: 'Main navigation' })
      for (const [route, control] of [['Today', 'New booking'], ['Manifest', 'Create load'], ['Customers', 'Search'], ['Admin', 'Save capacity']]) {
        await nav.getByRole('link', { name: route, exact: true }).click()
        const target = page.getByRole(route === 'Today' ? 'link' : 'button', { name: control, exact: true }).first()
        await expect(page).toHaveURL(new RegExp(`#${route.toLowerCase()}$`))
        await expect(async () => {
          await expect(target).toBeVisible()
          await target.scrollIntoViewIfNeeded({ timeout: 2000 })
          await expect(target).toBeInViewport()
        }).toPass({ timeout: 8000 })
        await fit()
      }
      await nav.getByRole('link', { name: 'Customers', exact: true }).click()
      await page.getByRole('link', { name: 'New booking' }).click()
      await expect(page.getByRole('button', { name: 'Create booking' })).toBeVisible()
      await fit()
      await nav.getByRole('link', { name: 'Customers', exact: true }).click()
      await page.getByRole('link', { name: 'Maya Brooks', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Save check-in' })).toBeVisible()
      await fit()
      await context.clearCookies()
      await page.goto(origin + '/login')
    }
  } finally {
    await context.close()
    await app.close()
    db.close()
    await rm(directory, { recursive: true, force: true })
  }
})
