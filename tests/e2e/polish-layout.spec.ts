import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createHub } from '../../server/src/api/app.js'
import { openDatabase } from '../../server/src/db/connection.js'
import { migrate } from '../../server/src/db/migrations.js'
import { seed } from '../../server/src/seed/seed.js'
import { demoCredentials } from '../../server/src/seed/demo.js'

const capturePhase = process.env.POLISH_CAPTURE
const mediaCapture = process.env.POLISH_MEDIA_CAPTURE
if (mediaCapture && !['before', 'after'].includes(mediaCapture)) throw new Error('POLISH_MEDIA_CAPTURE must be before or after.')
if (capturePhase && !['before', 'after'].includes(capturePhase)) throw new Error('POLISH_CAPTURE must be before or after.')

async function capture(page: Page, width: number, screen: string, fullPage = false) {
  if (!capturePhase) return
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await page.screenshot({
    path: `docs/design/polish-2/${capturePhase}/${width}-${screen.replaceAll('/', '-')}.jpg`,
    type: 'jpeg', quality: 85, fullPage, animations: 'disabled',
  })
}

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
      const bar = first('.top-app-bar')
      if (bar && title.getBoundingClientRect().top < bar.getBoundingClientRect().bottom - 1) {
        errors.push('Heading is under the app bar')
      }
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
      const bounds = box.getBoundingClientRect()
      if (Math.abs(bounds.height - expectedHeight) > 1) errors.push(`Unexpected field height on ${label.textContent}`)
      const control = input.getBoundingClientRect()
      const style = getComputedStyle(input)
      const center = (rect: DOMRect) => (rect.top + rect.bottom) / 2
      const paddingShift = (parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) / 2
      if (input.tagName !== 'TEXTAREA' && Math.abs(center(bounds) - center(control) - paddingShift) > 1) {
        errors.push(`Field text box is out of center on ${label.textContent}`)
      }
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

    for (const form of document.querySelectorAll('.form-grid')) {
      const groups = [...form.querySelectorAll('.booking-group')].filter(visible)
      const starts = groups.map(group => ({
        group: group.getBoundingClientRect().top,
        field: group.querySelector('.text-field-outline')!.getBoundingClientRect().top,
      }))
      if (starts.length === 2 && Math.abs(starts[0].group - starts[1].group) < 1
        && Math.abs(starts[0].field - starts[1].field) > 1) errors.push('Booking groups start at different field heights')
    }

    const midY = (box: DOMRect) => (box.top + box.bottom) / 2
    for (const row of [...document.querySelectorAll('.icon-label, .choice, .ui-snackbar')].filter(visible)) {
      const icon = row.querySelector(':scope > :is(.symbol, .choice-indicator, .switch-track, .swatch-sample)')
      const label = row.querySelector(':scope > span:last-child')
      if (icon && label && Math.abs(midY(icon.getBoundingClientRect()) - midY(label.getBoundingClientRect())) > 2) {
        errors.push(`Icon and label centers differ in ${row.className}`)
      }
    }

    for (const handle of document.querySelectorAll('.load-order-handle')) {
      const title = handle.parentElement?.querySelector('h2')
      if (!title || !visible(handle)) continue
      const box = handle.getBoundingClientRect()
      if (box.width < 40 || box.height < 40) errors.push('Load handle hit region is too small')
      if (Math.abs(midY(box) - midY(title.getBoundingClientRect())) > 2) errors.push('Load handle is not centered on its title')
    }

    const bookingTable = first('.booking-table')
    if (bookingTable) {
      const scroller = bookingTable.parentElement!
      if (scroller.scrollWidth > scroller.clientWidth + 1) errors.push('Customer columns overflow horizontally')
      const mediaColumn = bookingTable.querySelectorAll('th[scope="col"]')[1]
      const mediaWidth = mediaColumn.getBoundingClientRect().width
      if (mediaWidth < 95 || mediaWidth > 121) errors.push('Media column is outside its fixed-width range')
      for (const row of bookingTable.querySelectorAll('tbody tr')) {
        const lines = [...row.querySelectorAll('.customer-first-line')]
        const centers = lines.map(line => {
          const first = line.firstElementChild ?? line
          const box = first.getBoundingClientRect()
          return first.matches('a, time')
            ? box.top + Number.parseFloat(getComputedStyle(first).lineHeight) / 2
            : midY(box)
        })
        if (lines.length !== 4 || Math.max(...centers) - Math.min(...centers) > 2) errors.push(`Customer first line centers differ: ${centers.map(value => Math.round(value)).join(', ')}`)
        const chip = row.querySelector('.media-package-chip')
        if (chip) {
          const height = chip.getBoundingClientRect().height
          const rem = Number.parseFloat(getComputedStyle(root).fontSize)
          if (height > 2 * rem + 1 || chip.getBoundingClientRect().width > mediaWidth - 2) errors.push('Media chip is too large')
        }
      }
    }

    const profiles = [...document.querySelectorAll('.instructor-profile')].filter(visible)
    for (const [index, card] of profiles.entries()) {
      const top = card.getBoundingClientRect().top
      for (const other of profiles.slice(index + 1).filter(other => Math.abs(other.getBoundingClientRect().top - top) < 1)) {
        for (const region of ['.profile-rank', '.workload-stats', '.workload-tags', '.workload-recent']) {
          const a = card.querySelector(region)!.getBoundingClientRect()
          const b = other.querySelector(region)!.getBoundingClientRect()
          if (Math.abs(a.top - b.top) > 2) errors.push(`Instructor regions differ in ${region}`)
        }
      }
    }

    const donut = first('.workload-donut')
    const chart = donut?.closest('.workload-share')
    if (donut && chart && visible(donut)) {
      const box = donut.getBoundingClientRect()
      const area = chart.getBoundingClientRect()
      if (Math.abs((box.left + box.right - area.left - area.right) / 2) > 4) errors.push('Donut is off center')
    }
    for (const tile of [...document.querySelectorAll('.swatch-choice')].filter(visible)) {
      const next = tile.nextElementSibling
      if (next && Math.abs(tile.getBoundingClientRect().width - next.getBoundingClientRect().width) > 1) {
        errors.push('Theme swatch cells have different widths')
      }
    }
    for (const parent of document.querySelectorAll('.form-field, .swatch-choice, .instructor-mouth, .media-dock, .manifest-block-header, .workload-card, .arrival-row, .package-confirmation form')) {
      if (!visible(parent)) continue
      const area = parent.getBoundingClientRect()
      for (const child of [...parent.children].filter(visible)) {
        if (child.matches('input[type="radio"], [data-drop-aperture], .sr-only') || child.closest('[popover]')) continue
        const box = child.getBoundingClientRect()
        if (area.left > box.left + 2 || area.right < box.right - 2 || area.top > box.top + 2 || area.bottom < box.bottom - 2) {
          errors.push(`Child exceeds ${parent.className}`)
        }
      }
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
      if (mediaCapture && (dpr !== 2 || textSize !== 100)) continue
      if (capturePhase && (dpr !== 2 || textSize !== 100 || ![1440, 1920].includes(width))) continue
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
          if (capturePhase) await capture(page, width, 'login')
          else await test.step('Login', () => audit(page))
          await page.getByLabel('Username').fill(demoCredentials.username)
          await page.getByLabel('Password').fill(demoCredentials.password)
          await page.getByRole('button', { name: 'Sign in' }).click()
          if (mediaCapture) {
            await page.goto(origin + '/#customers')
            await expect(page.getByRole('table').getByRole('row')).toHaveCount(14)
            await expect(page.getByRole('table').getByRole('button', { name: /^Media package/ }).first()).toBeEnabled()
            await page.evaluate(() => document.fonts.ready.then(() => undefined))
            await page.screenshot({
              path: `docs/design/polish-3/${mediaCapture}/${width}-customers.jpg`,
              type: 'jpeg', quality: 85, animations: 'disabled',
            })
            return
          }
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
              await expect(page.getByRole('menu', { name: 'Date: All' })).toBeInViewport()
              await capture(page, width, 'customers-filters')
              await page.getByRole('menuitemradio', { name: 'Pick a date' }).click()
              await expect(page.getByLabel('Scheduled date')).toBeVisible()
              await capture(page, width, 'customers-date-dialog')
              await page.keyboard.press('Escape')
              await page.evaluate(() => scrollTo(0, 260))
              await expect(page.getByRole('link', { name: 'New booking', exact: true })).toHaveCSS('clip-path', 'none')
              await page.evaluate(() => scrollTo(0, 0))
            }
            if (capturePhase && route === 'customers/demo-customer-1') {
              await page.getByRole('button', { name: /^Media package: Photos\. Change\.$/ }).click()
              await page.getByRole('menuitemradio', { name: /^Video\b/ }).click()
              await expect(page.getByRole('dialog', { name: 'Confirm media package' })).toBeVisible()
              await capture(page, width, 'customers-package-confirmation')
              await page.keyboard.press('Escape')
            }
            if (route === 'manifest') {
              await page.getByText('Turnaround 0 of 5', { exact: true }).press('Enter')
              await expect(page.getByRole('checkbox', { name: 'Packers ready' })).toBeVisible()
              await capture(page, width, 'manifest-checklist')
              await page.keyboard.press('Escape')
              if (capturePhase) {
                const load = page.getByRole('region', { name: 'Load 4', exact: true })
                const state = load.getByRole('button', { name: 'Change load state' })
                await state.click()
                await expect(load.getByRole('group', { name: 'Load state options' })).toBeVisible()
                await capture(page, width, 'manifest-state')
                await page.keyboard.press('Escape')
                await capture(page, width, 'manifest-blocks')
                const third = page.getByRole('region', { name: 'Load 3', exact: true })
                await third.getByRole('button', { name: 'Instructor slot' }).click()
                await third.getByRole('button', { name: 'Avery Moss', exact: true }).click()
                await third.getByRole('button', { name: 'Tandem passenger slot' }).click()
                await expect(page.getByRole('combobox', { name: 'Find tandem passenger' })).toBeVisible()
                await capture(page, width, 'manifest-passenger-picker')
                await page.keyboard.press('Escape')
                await page.locator('.tray-list').evaluate(el => { el.scrollLeft = el.scrollWidth })
                await capture(page, width, 'manifest-tray-end')
                await page.locator('.tray-list').evaluate(el => { el.scrollLeft = 0 })
                await page.evaluate(() => { scrollTo(0, 0); document.getElementById('manifest-columns')?.scrollTo(0, 0) })
              }
            }
            if (route === 'admin') {
              await expect(page.getByText('Packers ready', { exact: true }).first()).toBeVisible()
              await page.locator('main details:not([open]) > summary').evaluateAll(summaries => summaries.forEach(summary => (summary as HTMLElement).click()))
              if (capturePhase) {
                const tools = page.getByRole('region', { name: 'Demo tools' })
                await tools.getByRole('button', { name: 'Add demo arrivals' }).click()
                await expect(tools.getByText('Added 6 demo arrivals.')).toBeVisible()
                await capture(page, width, 'admin-snackbar')
                await page.evaluate(() => scrollTo(0, 0))
              }
            }
            if (capturePhase) await capture(page, width, route, route === 'admin' || route === 'workload' || route === 'manifest')
            else await audit(page)
          })
          if (capturePhase) {
            await page.getByRole('button', { name: 'Set weather hold' }).click()
            await page.getByLabel('Weather hold reason').fill('Demo visibility hold')
            await page.getByRole('button', { name: 'Confirm weather hold' }).click()
            await page.getByRole('link', { name: 'Today', exact: true }).click()
            await expect(page.getByText('Demo visibility hold').first()).toBeVisible()
            await expect(page.getByRole('heading', { name: 'Expected arrivals' })).toBeVisible()
            await capture(page, width, 'today-banner')
          }
        } finally {
          await context.close()
          await app.close()
          db.close()
        }
      })
    }
  }
}
