import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createHub } from '../../server/src/api/app.js'
import { openDatabase } from '../../server/src/db/connection.js'
import { migrate } from '../../server/src/db/migrations.js'
import { seed } from '../../server/src/seed/seed.js'
import { demoCredentials } from '../../server/src/seed/demo.js'

async function audit(page: Page) {
  const problems = await page.evaluate(() => {
    const errors: string[] = []
    const root = document.documentElement
    if (root.scrollWidth > root.clientWidth + 1) errors.push(`Page overflow ${root.scrollWidth} > ${root.clientWidth}`)
    const visible = (node: Element) => {
      const box = node.getBoundingClientRect()
      return box.width > 0 && box.height > 0 && getComputedStyle(node).visibility === 'visible'
    }
    const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1
    const first = (selector: string) => document.querySelector<HTMLElement>(selector)
    const header = first('main .page-heading')
    if (header) {
      const title = header.querySelector('h1')!
      const actions = [...header.querySelectorAll(':scope .page-header-actions > :is(a,button), :scope .page-header-actions summary')].filter(visible)
      const cards = [...document.querySelectorAll('main :is(.section-card,.hub-card)')].filter(card => visible(card) && !header.contains(card))
      const items = [title, ...actions]
      items.forEach((item, index) => {
        const box = item.getBoundingClientRect()
        for (const other of [...items.slice(index + 1), ...cards]) {
          if (overlaps(box, other.getBoundingClientRect())) errors.push(`Header overlap for ${item.textContent?.trim()}`)
        }
      })
      if (document.querySelector('.app-bar-title')?.textContent?.trim() === title.textContent?.trim()) errors.push('Repeated page title')
    }

    for (const container of document.querySelectorAll('.detail-grid, .manifest-setup, .admin-layout, .workload-charts')) {
      const children = [...container.children].filter(visible)
      for (const [i, child] of children.entries()) {
        const box = child.getBoundingClientRect()
        if (box.right > root.clientWidth + 1 || box.left < -1) errors.push(`Card exceeds viewport in ${container.className}`)
        if (children.slice(i + 1).some(other => overlaps(box, other.getBoundingClientRect()))) errors.push(`Overlapping cards in ${container.className}`)
      }
    }

    const fields = [...document.querySelectorAll<HTMLElement>('main .form-field, .login-card .form-field')].filter(visible)
    for (const field of fields) {
      const label = field.querySelector('label')
      const box = field.querySelector('.text-field-outline')
      const input = box?.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea')
      if (!label || !box || !input || label.control !== input ||
          label.getBoundingClientRect().bottom > box.getBoundingClientRect().top + 1) {
        errors.push(`Label pattern differs on ${label?.textContent}`)
        continue
      }
      if (label.scrollWidth > label.clientWidth + 1) errors.push(`Clipped label ${label.textContent}`)
      const expectedHeight = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) * 3.5
      if (Math.abs(box.getBoundingClientRect().height - expectedHeight) > 1) errors.push(`Unexpected field height on ${label.textContent}`)
    }
    for (const row of document.querySelectorAll('.form-row')) {
      const cells = [...row.querySelectorAll(':scope > .form-field > .text-field-outline')].filter(visible)
      for (const [index, cell] of cells.entries()) for (const next of cells.slice(index + 1)) {
        const a = cell.getBoundingClientRect()
        const b = next.getBoundingClientRect()
        const aField = cell.parentElement!.getBoundingClientRect()
        const bField = next.parentElement!.getBoundingClientRect()
        if (aField.top >= bField.bottom - 1 || bField.top >= aField.bottom - 1) continue
        if (Math.abs(a.top - b.top) > 1 || Math.abs(a.height - b.height) > 1) errors.push('Form controls do not align')
      }
    }

    for (const choice of [...document.querySelectorAll('.choice')].filter(visible)) {
      const indicator = choice.querySelector('.choice-indicator, .switch-track')!.getBoundingClientRect()
      const label = choice.querySelector('.choice-label')!.getBoundingClientRect()
      if (label.left < indicator.right || indicator.bottom <= label.top) errors.push('A choice is not inline')
    }
    for (const action of [...document.querySelectorAll<HTMLElement>('.page-header-actions :is(a, button, summary)')].filter(visible)) {
      if (action.scrollWidth > action.clientWidth + 1 || getComputedStyle(action).clipPath !== 'none') {
        errors.push(`Header action is clipped: ${action.textContent?.trim()}`)
      }
    }
    return errors
  })
  expect(problems).toEqual([])
}

for (const width of [1280, 1366, 1440, 1536, 1920]) {
  for (const dpr of [1, 2]) {
    for (const textSize of [100, 150]) {
      test(`polish layout at ${width}px · DPR ${dpr} · ${textSize}% text`, async ({ browser }) => {
        const db = openDatabase(':memory:')
        migrate(db)
        await seed(db)
        const { app } = await createHub(db)
        const origin = await app.listen({ host: '127.0.0.1', port: 0 })
        const context = await browser.newContext({ viewport: { width, height: 1080 }, deviceScaleFactor: dpr, reducedMotion: 'reduce' })
        try {
          await context.addInitScript(size => {
            const apply = () => { document.documentElement.style.fontSize = `${size}%` }
            if (document.documentElement) apply()
            else document.addEventListener('DOMContentLoaded', apply, { once: true })
          }, textSize)
          const page = await context.newPage()
          await page.goto(origin + '/login')
          await expect(page.getByLabel('Username')).toBeVisible()
          await test.step('Login', () => audit(page))
          await page.getByLabel('Username').fill(demoCredentials.username)
          await page.getByLabel('Password').fill(demoCredentials.password)
          await page.getByRole('button', { name: 'Sign in' }).click()
          const screens = [
            ['today', () => page.getByRole('heading', { name: 'Expected arrivals' })],
            ['customers', () => page.getByRole('button', { name: 'Search', exact: true })],
            ['customers/new', () => page.getByRole('button', { name: 'Create booking' })],
            ['customers/demo-customer-1', () => page.getByRole('button', { name: 'Save check-in' })],
            ['manifest', () => page.getByRole('button', { name: 'Create load', exact: true })],
            ['workload', () => page.getByRole('heading', { name: 'Share of the day' })],
            ['admin', () => page.getByRole('heading', { name: 'Staff roster' })],
          ] as const
          for (const [route, ready] of screens) await test.step(route, async () => {
            await page.goto(origin + '/#' + route)
            await expect(ready()).toBeVisible()
            if (route === 'customers') {
              await page.getByRole('button', { name: 'Date: All', exact: true }).click()
              await page.getByRole('menuitemradio', { name: 'Pick a date' }).click()
              await expect(page.getByLabel('Scheduled date')).toBeVisible()
              await page.keyboard.press('Escape')
              await page.evaluate(() => scrollTo(0, 260))
              await expect(page.getByRole('link', { name: 'New booking', exact: true })).toHaveCSS('clip-path', 'none')
              await page.evaluate(() => scrollTo(0, 0))
            }
            if (route === 'manifest') {
              await page.getByText('Turnaround 0 of 5', { exact: true }).press('Enter')
              await expect(page.getByRole('checkbox', { name: 'Packers ready' })).toBeVisible()
              await page.keyboard.press('Escape')
            }
            if (route === 'admin') {
              await expect(page.getByText('Packers ready', { exact: true }).first()).toBeVisible()
              await page.locator('main details:not([open]) > summary').evaluateAll(summaries => summaries.forEach(summary => (summary as HTMLElement).click()))
            }
            await audit(page)
          })
        } finally {
          await context.close()
          await app.close()
          db.close()
        }
      })
    }
  }
}
