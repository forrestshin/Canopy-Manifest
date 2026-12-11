import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'
import type { Browser } from '@playwright/test'
import { setDzmPassword } from '../server/src/cli/account.js'
import { openDatabase } from '../server/src/db/connection.js'
import { migrate } from '../server/src/db/migrations.js'
import { seedDemoFile } from '../server/src/seed/database.js'
import { demoCredentials } from '../server/src/seed/demo.js'
import { denverLocal } from '../shared/src/denver-time.js'

type Mode = 'development' | 'production'

async function start(mode: Mode, path: string, freshBackupDir?: string) {
  const child = spawn(process.execPath, mode === 'development'
    ? ['--import', 'tsx', 'server/src/dev.ts', ...(freshBackupDir ? ['--fresh-demo'] : [])] : ['dist/server/src/index.js'], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', CANOPY_DB_PATH: path, NODE_ENV: mode,
      CANOPY_DEMO_AUTO_ARRIVALS: freshBackupDir ? '4' : '',
      ...(freshBackupDir ? { CANOPY_BACKUP_DIR: freshBackupDir } : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const stopped = new Promise<void>(resolve => child.once('close', () => resolve()))
  const serverErrors = { count: 0 }
  let startup = ''
  let address: ((origin: string) => void) | undefined
  function monitor(chunk: Buffer) {
    const message = chunk.toString()
    if (/\berror\b|\bfailed\b|could not|uncaught|internal_error/i.test(message)) serverErrors.count++
  }
  child.stderr.on('data', monitor)
  child.stdout.on('data', (chunk: Buffer) => {
    monitor(chunk)
    if (!address) return
    startup += chunk
    const match = startup.match(/Canopy Manifest is listening at (http:\/\/127\.0\.0\.1:[0-9]+)/)
    if (match) { address(match[1]); address = undefined; startup = '' }
  })
  async function stop() {
    if (child.exitCode !== null || child.signalCode !== null) return stopped
    child.kill('SIGTERM')
    const timeout = setTimeout(() => child.kill('SIGKILL'), 5000)
    try { await stopped } finally { clearTimeout(timeout) }
    assert.equal(child.signalCode, null, `${mode} hub did not shut down cleanly`)
    assert.equal(child.exitCode, 0, `${mode} hub exited with an error`)
  }
  try {
    const origin = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        address = undefined
        reject(new Error(`${mode} hub startup timed out`))
      }, 15000)
      address = url => { clearTimeout(timer); resolve(url) }
      child.once('error', error => { clearTimeout(timer); reject(error) })
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`${mode} hub exited before it listened (${code})`)) })
    })
    return { origin, stop, serverErrors }
  } catch (error) {
    if (child.exitCode === null && child.signalCode === null && child.pid) await stop()
    throw error
  }
}

async function verify(browser: Browser, mode: Mode, directory: string) {
  const path = join(directory, `${mode}.sqlite`)
  const password = mode === 'production' ? randomUUID() : demoCredentials.password
  if (mode === 'development') await seedDemoFile(path, 'fresh', false)
  else {
    const db = openDatabase(path)
    try { migrate(db); await setDzmPassword(db, password, true) } finally { db.close() }
  }
  const hub = await start(mode, path)
  const errors: string[] = []
  try {
    const page = await browser.newPage({ reducedMotion: 'reduce' })
    try {
      page.on('response', response => {
        if (response.status() >= 500) errors.push(`HTTP ${response.status()} ${new URL(response.url()).pathname}`)
      })
      page.on('pageerror', () => errors.push('Uncaught browser error'))
      const login = await page.goto(hub.origin + '/login')
      assert.equal(login?.status(), 200, `${mode} sign-in page`)
      await page.getByLabel('Username').fill(demoCredentials.username)
      await page.getByLabel('Password').fill(password)
      await page.getByRole('button', { name: 'Sign in' }).click()
      await expect(page.getByText('Hub connected', { exact: true })).toBeVisible()
      const pathList = ['/health', '/api/status', '/api/today', '/api/tray', '/api/customers', '/api/packages', '/api/manifest',
        '/api/workload', '/api/readiness', '/api/turnaround', '/api/admin']
      for (const endpoint of pathList) {
        const response = await page.request.get(hub.origin + endpoint)
        assert.equal(response.status(), 200, `${mode} ${endpoint}`)
      }
      const manifest = await (await page.request.get(hub.origin + '/api/manifest')).json()
      const orderRoute = '/api/manifest/aircraft/' + manifest.aircraft[0].id + '/load-order'
      const orderProbe = await page.request.post(hub.origin + orderRoute, { data: {} })
      assert.equal(orderProbe.status(), 400, `${mode} registered load-order route validates its body`)
      const packages = await (await page.request.get(hub.origin + '/api/packages')).json()
      const name = 'Canopy Smoke Booking'
      const booking = await page.request.post(hub.origin + '/api/customers', { data: {
        name, phone: '303-555-0140', bookingType: 'reservation', jumpType: 'tandem',
        scheduledLocal: denverLocal(new Date()), packageId: packages.packages.find((item: { jumpType?: string }) => item.jumpType === 'tandem').id, paymentStatus: 'owes',
      } })
      assert.equal(booking.status(), 201, `${mode} create temporary smoke booking`)
      const { id } = await booking.json()
      const detail = await page.request.get(hub.origin + '/api/customers/' + id)
      assert.equal(detail.status(), 200, `${mode} booking detail`)
      const initial = (await detail.json()).customer
      const checkedIn = await page.request.patch(hub.origin + '/api/customers/' + id + '/check-in', { data: {
        arrived: true, weightLb: 225, waiverSigned: true, paymentStatus: 'owes', version: initial.version,
      } })
      assert.equal(checkedIn.status(), 200, `${mode} save checklist while payment is owed`)
      await page.goto(hub.origin + '/#customers/' + id)
      await expect(page.getByText('Missing: Paid status', { exact: true })).toBeVisible()
      await expect(page.getByText('Once payment is received, select Paid and save to complete this step.')).toBeVisible()
      await page.getByLabel('Paid status').selectOption('paid')
      await page.getByRole('button', { name: 'Save check-in' }).click()
      await expect(page.getByText('Ready for assignment', { exact: true })).toBeVisible()
      await expect(page.getByText('Missing: Paid status', { exact: true })).toHaveCount(0)
      await expect(page.getByText('Overweight · above 220 lb', { exact: true })).toBeVisible()
      for (const [route, heading] of [
        ['today', 'Today'], ['customers', 'Customers'], ['customers/new', 'New booking'],
        ['customers/' + id, name], ['manifest', 'Manifest'], ['workload', 'Workload'], ['admin', 'Admin'],
      ]) {
        await page.goto(hub.origin + '/#' + route)
        await expect(page.getByRole('main').getByRole('heading', { name: heading, exact: true, level: 1 })).toBeVisible()
      }
      await expect(page.getByRole('heading', { name: 'Demo tools', exact: true }))
        .toHaveCount(mode === 'development' ? 1 : 0)
    } finally { await page.close() }
  } finally {
    await hub.stop()
    assert.equal(hub.serverErrors.count, 0, `${mode} hub reported an error in its logs`)
    assert.deepEqual(errors, [], `${mode} hub or browser reported a runtime error`)
  }
  console.log(`${mode} smoke passed: sign-in, seven main screens, 12 hub read routes, load-order route, and paid check-in.`)
}

async function verifyFresh(browser: Browser, directory: string) {
  const path = join(directory, 'fresh demo.sqlite')
  const backups = join(directory, 'fresh-backups')
  for (const phase of ['create', 'reset']) {
    const hub = await start('development', path, backups)
    try {
      const page = await browser.newPage({ reducedMotion: 'reduce' })
      try {
        await page.goto(hub.origin + '/login')
        await page.getByLabel('Username').fill(demoCredentials.username)
        await page.getByLabel('Password').fill(demoCredentials.password)
        await page.getByRole('button', { name: 'Sign in' }).click()
        await expect(page.getByText('Hub connected', { exact: true })).toBeVisible()
        const manifest = await page.request.get(hub.origin + '/api/manifest')
        assert.equal(manifest.status(), 200)
        const { loads } = await manifest.json()
        assert.deepEqual(loads.map((load: { plannedAt: unknown }) => load.plannedAt), [null, null])
        await page.getByRole('link', { name: 'Admin', exact: true }).click()
        const toggle = page.getByRole('switch', { name: 'Auto-arrivals' })
        await expect(toggle).toBeChecked()
        await expect(page.getByText('Auto-arrivals on · every 4 minutes')).toBeVisible()
        await toggle.press('Space')
        await expect(toggle).not.toBeChecked()
      } finally { await page.close() }
    } finally { await hub.stop() }
    assert.equal(hub.serverErrors.count, 0, `fresh demo ${phase}: hub reported an error`)
  }
  assert.equal((await readdir(backups)).filter(file => file.endsWith('.sqlite')).length, 1)
  console.log('Fresh demo smoke passed: new file, backed-up reset, startup timer, and Admin switch.')
}

const directory = await mkdtemp(join(tmpdir(), 'canopy-startup-smoke-'))
try {
  const browser = await chromium.launch()
  try {
    for (const mode of ['development', 'production'] as const) await verify(browser, mode, directory)
    await verifyFresh(browser, directory)
  } finally { await browser.close() }
} finally { await rm(directory, { recursive: true, force: true }) }
