import { expect, test } from '@playwright/test'
import { createHub } from '../../server/src/api/app.js'
import { openDatabase } from '../../server/src/db/connection.js'
import { migrate } from '../../server/src/db/migrations.js'
import { seed } from '../../server/src/seed/seed.js'
import { demoCredentials } from '../../server/src/seed/demo.js'

test('fresh demo shows an empty workload and untimed loads with eligible people in the tray', async ({ page }) => {
  const db = openDatabase(':memory:')
  migrate(db)
  await seed(db, 'fresh')
  const { app } = await createHub(db)
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  try {
    await page.goto(origin + '/login')
    await page.getByLabel('Username').fill(demoCredentials.username)
    await page.getByLabel('Password').fill(demoCredentials.password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByRole('heading', { name: 'Expected arrivals' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Unassigned tray' }).getByText('Nina Wells')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Unassigned tray' }).getByText('Casey Lane')).toHaveCount(0)
    await page.getByRole('link', { name: 'Manifest', exact: true }).click()
    await expect(page.getByText('No time set', { exact: false })).toHaveCount(2)
    await expect(page.getByRole('region', { name: 'Next load · Load 1' }).getByText('Unknown', { exact: true }).first()).toBeVisible()
    const columns = page.locator('#manifest-columns')
    await expect(columns.getByRole('button', { name: 'Change load state', exact: true })).toHaveText(['Created', 'Created'])
    await expect(columns.locator('.manifest-block')).toHaveCount(0)
    await page.getByRole('link', { name: 'Workload', exact: true }).click()
    await expect(page.getByText('No completed jumps to show.', { exact: true })).toBeVisible()
    await expect(page.getByText('No completed jumps today.', { exact: true })).toHaveCount(4)
  } finally {
    await app.close()
    db.close()
  }
})
