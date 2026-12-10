import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { createHub } from '../../server/src/api/app.js'
import { openDatabase } from '../../server/src/db/connection.js'
import { migrate, migrationNames } from '../../server/src/db/migrations.js'
import { manifestStore } from '../../server/src/db/manifest.js'
import { seed } from '../../server/src/seed/seed.js'
import { demoCredentials } from '../../server/src/seed/demo.js'
import { denverDay, fromDenverLocal } from '../../shared/src/denver-time.js'
import { loadStates, stateLabels } from '../../shared/src/manifest.js'
import type { LoadState } from '../../shared/src/manifest.js'
import type { WorkloadView } from '../../shared/src/workload.js'

const previous: Record<LoadState, LoadState[]> = {
  created: [], boarding: ['created'], airborne: ['created', 'boarding'],
  landed: ['created', 'boarding', 'airborne'], completed: ['created', 'boarding', 'airborne', 'landed'],
  delayed: ['created'], canceled: ['created'],
}
const scenarios = loadStates.flatMap<{ from: LoadState; to: LoadState | null }>(from => previous[from].length
  ? previous[from].map(to => ({ from, to })) : [{ from, to: null }])

function upgradeFixture(db: DatabaseSync) {
  db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP) STRICT')
  for (const name of migrationNames().slice(0, 5)) {
    db.exec(readFileSync(`server/src/db/migrations/${name}`, 'utf8'))
    db.prepare('INSERT INTO schema_migrations(name) VALUES (?)').run(name)
  }
  db.exec("INSERT INTO aircraft (id,name,seat_capacity) VALUES ('legacy-plane','Legacy aircraft',18); INSERT INTO loads (id,aircraft_id,sequence) VALUES ('legacy-load','legacy-plane',8)")
  migrate(db)
  expect(db.prepare("SELECT state FROM loads WHERE id='legacy-load'").get()?.state).toBe('created')
}

for (const upgraded of [false, true]) {
  test(`checks every backward menu edge with audit and workload on a ${upgraded ? 'migrated' : 'fresh'} database`, async ({ browser }) => {
    test.setTimeout(90000)
    const context = await browser.newContext({ viewport: { width: 1280, height: 740 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })
    try {
      for (const { from, to } of scenarios) await test.step(`${from} → ${to ?? 'no earlier state'}`, async () => {
        const db = openDatabase(':memory:')
        if (upgraded) upgradeFixture(db)
        else migrate(db)
        await seed(db, 'bookings')
        const store = manifestStore(db)
        const now = new Date().toISOString()
        const planned = fromDenverLocal(`${denverDay(now)}T10:00`)
        const load = store.create('demo-aircraft', planned, now)
        if (from !== 'canceled') {
          const parentId = store.add(load.id, { staffId: 'demo-instructor-2', customerId: null, blockType: 'instructor', parentId: null }, now)
          store.add(load.id, { staffId: null, customerId: 'demo-customer-3', blockType: 'tandem_passenger', parentId }, now)
        }
        if (from === 'completed') store.complete(load.id, now)
        store.transition(load.id, from, from === 'delayed' ? 'Demo delay' : null, now)
        db.prepare("UPDATE weather_holds SET active=1,reason='Test weather hold',set_by='demo-dzm',set_at=? WHERE id='current'").run(now)
        const { app } = await createHub(db)
        const origin = await app.listen({ host: '127.0.0.1', port: 0 })
        const page = await context.newPage()
        try {
          await page.goto(origin + '/login')
          await page.getByLabel('Username').fill(demoCredentials.username)
          await page.getByLabel('Password').fill(demoCredentials.password)
          await page.getByRole('button', { name: 'Sign in' }).click()
          await expect(page.getByText('Hub connected', { exact: true })).toBeVisible()
          await page.getByRole('link', { name: 'Manifest', exact: true }).click()
          const column = page.getByRole('region', { name: 'Load 1', exact: true })
          const trigger = column.getByRole('button', { name: 'Change load state', exact: true })
          await expect(trigger).toHaveText(stateLabels[from])
          await trigger.scrollIntoViewIfNeeded()
          await trigger.click()
          const menu = column.locator('.load-state-popover')
          await expect(menu).toBeInViewport()
          const transitions = menu.getByRole('button', { name: /^(Created|Boarding|Airborne|Landed|Completed|Delayed|Canceled)$/ })
          await expect(transitions).toHaveCount(7)
          for (const item of await menu.getByRole('button').all()) {
            if (await item.isDisabled()) await expect(item).toHaveAccessibleDescription(/\S+/)
          }
          if (to === null) {
            await expect(menu.getByRole('button', { name: 'Created', exact: true })).toBeDisabled()
            return
          }
          await menu.getByRole('button', { name: stateLabels[to], exact: true }).click()
          const dialog = page.getByRole('dialog', { name: 'Correct load 1' })
          const kept = from === 'completed' && (to === 'created' || to === 'landed')
          if (from === 'completed') {
            await dialog.getByRole('radio', { name: kept ? 'Keep counted' : 'Remove from workload until completed again' }).check()
            await dialog.getByRole('button', { name: 'Apply correction' }).click()
          }
          await expect(trigger).toHaveText(stateLabels[to])
          await expect(dialog).toHaveCount(0)
          const audit = db.prepare("SELECT actor_id, before_summary, after_summary FROM audit_events WHERE action='load_rewound' AND entity_id=?").get(load.id)
          expect(audit?.actor_id).toBe('demo-dzm')
          expect(JSON.parse(String(audit?.before_summary)).state).toBe(from)
          expect(JSON.parse(String(audit?.after_summary)).state).toBe(to)
          const workload = await (await page.request.get(origin + '/api/workload')).json() as WorkloadView
          expect(workload.instructors.find(person => person.id === 'demo-instructor-2')).toMatchObject({
            completedCount: kept ? 1 : 0,
            committedCount: from === 'completed' || from === 'canceled' ? 0 : 1,
          })
        } finally {
          await page.close()
          await app.close()
          db.close()
        }
      })
    } finally { await context.close() }
  })
}
