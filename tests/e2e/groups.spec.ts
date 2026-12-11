import { test as base, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createHub } from '../../server/src/api/app.js'
import { openDatabase } from '../../server/src/db/connection.js'
import { migrate } from '../../server/src/db/migrations.js'
import { seed } from '../../server/src/seed/seed.js'
import { demoCredentials } from '../../server/src/seed/demo.js'
import { denverLocal } from '../../shared/src/denver-time.js'
import type { Customer } from '../../shared/src/customers.js'
import type { GroupBooking, GroupPlan } from '../../shared/src/groups.js'

const test = base.extend<{ origin: string }>({
  origin: async ({}, use) => {
    const db = openDatabase(':memory:')
    migrate(db)
    await seed(db, 'fresh')
    const { app } = await createHub(db)
    try { await use(await app.listen({ host: '127.0.0.1', port: 0 })) }
    finally { await app.close(); db.close() }
  },
})

async function login(page: Page, origin: string) {
  await page.goto(origin + '/login')
  await page.getByLabel('Username').fill(demoCredentials.username)
  await page.getByLabel('Password').fill(demoCredentials.password)
  await page.getByRole('button', { name: 'Sign in' }).press('Enter')
  await expect(page.getByText('Hub connected', { exact: true })).toBeVisible()
}
const today = () => denverLocal(new Date()).slice(0, 10)
const group = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
const column = (page: Page, sequence: number) => page.getByRole('region', { name: `Load ${sequence}`, exact: true })

async function newParty(page: Page, origin: string, name: string, size: number, jumpType = 'tandem') {
  const response = await page.request.post(origin + '/api/customers', { data: {
    name, groupSize: size, phone: '303-555-0183', paymentStatus: 'paid', bookingType: 'reservation',
    scheduledLocal: today() + 'T09:15', jumpType, packageId: jumpType === 'aff' ? 'demo-aff' : 'demo-tandem',
  } })
  expect(response.status()).toBe(201)
  const caller = await response.json() as Customer
  const booking = await (await page.request.get(origin + '/api/groups/bookings/' + caller.groupBookingId)).json() as GroupBooking
  return { caller, booking }
}

async function readyViaApi(page: Page, origin: string, member: Customer, name?: string) {
  if (name) {
    const result = await page.request.patch(origin + '/api/groups/guests/' + member.id, { data: { version: member.version, name } })
    expect(result.status()).toBe(200)
    member = await result.json() as Customer
  }
  const result = await page.request.patch(origin + '/api/customers/' + member.id + '/check-in', { data: {
    version: member.version, arrived: true, waiverSigned: true, weightLb: 162, paymentStatus: 'paid',
  } })
  expect(result.status()).toBe(200)
}

async function nameAndCheckIn(page: Page, origin: string, id: string, guestName: string) {
  await page.goto(origin + '/#customers/' + id)
  await page.getByRole('button', { name: 'Add guest details', exact: true }).press('Enter')
  const details = page.getByRole('dialog', { name: 'Complete guest details' })
  await details.getByLabel('Guest name').fill(guestName)
  await details.getByRole('button', { name: 'Save guest details' }).press('Enter')
  await expect(page.getByRole('heading', { name: guestName, exact: true })).toBeVisible()
  const checklist = page.getByRole('form', { name: 'Check-in checklist' })
  await checklist.getByLabel('Arrived', { exact: true }).press('Space')
  await checklist.getByLabel('Waiver signed').press('Space')
  await checklist.getByLabel('Measured weight (lb)').fill('183')
  await checklist.getByRole('button', { name: 'Save check-in' }).press('Enter')
  await expect(page.getByText('Check-in saved.', { exact: true })).toBeVisible()
}

test('books and names a party, splits preferences, adds another booking, drags, reviews, places and undoes live', async ({ page, browser, origin }) => {
  const second = await browser.newPage()
  let acknowledge = () => {}
  try {
    await page.setViewportSize({ width: 1920, height: 1080 })
    await Promise.all([login(page, origin), login(second, origin)])
    await page.getByRole('link', { name: 'New booking' }).press('Enter')
    const form = page.getByRole('form', { name: 'New booking' })
    await form.getByRole('switch', { name: 'Group booking' }).press('Space')
    await form.getByLabel('Name', { exact: true }).fill('Jesse Summit')
    await form.getByLabel('Phone').fill('303-555-0184')
    await form.getByLabel('Group size').fill('5')
    await expect(form.getByLabel('Group name')).toHaveValue('Summit party')
    await form.getByLabel('Scheduled arrival (Denver time)').fill(today() + 'T11:00')
    await form.getByLabel('Package', { exact: true }).selectOption('demo-tandem')
    await form.getByLabel('Paid status').selectOption('paid')
    await form.getByRole('button', { name: 'Create booking' }).press('Enter')
    await expect(page.getByRole('heading', { name: 'Jesse Summit' })).toBeVisible()
    const groupPanel = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Group booking', exact: true }) })
    const placeholders = groupPanel.getByRole('link', { name: /Guest \d · Summit party/ })
    await expect(placeholders).toHaveCount(4)
    const guestIds = await Promise.all([2, 3].map(async number =>
      (await placeholders.filter({ hasText: `Guest ${number} · Summit party` }).getAttribute('href'))!.split('/')[1]))
    const caller = new URL(page.url()).hash.split('/')[1]
    await nameAndCheckIn(page, origin, guestIds[0], 'Blue Summit')
    await nameAndCheckIn(page, origin, guestIds[1], 'Red Summit')
    const trayGroup = group(page, 'Summit party')
    await expect(trayGroup.getByText('2 of 5 ready', { exact: true })).toBeVisible()
    await expect(trayGroup.getByRole('link', { name: '3 not ready' })).toBeVisible()

    await page.goto(origin + '/#customers/' + caller)
    await expect(page.getByRole('heading', { name: 'Jesse Summit', exact: true })).toBeVisible()
    const guestAction = groupPanel.getByRole('button', { name: 'Actions for Guest 5 · Summit party' })
    await expect(guestAction).toBeEnabled()
    await guestAction.press('Enter')
    const createGroup = page.getByRole('menuitemradio', { name: 'Move to a new preference group' })
    await expect(createGroup).toBeVisible()
    await createGroup.press('Enter')
    const split = page.getByRole('dialog', { name: 'New preference group' })
    await split.getByLabel('Preference group name').fill('Summit later')
    await split.getByRole('button', { name: 'Confirm' }).press('Enter')
    await expect(page.getByText('Summit later', { exact: true })).toBeVisible()
    const preferenceActions = page.getByRole('button', { name: 'Actions for Summit party' })
    await expect(preferenceActions).toBeEnabled()
    await preferenceActions.press('Enter')
    const addCustomer = page.getByRole('menuitemradio', { name: 'Add an existing customer' })
    await expect(addCustomer).toBeVisible()
    await addCustomer.press('Enter')
    const search = page.getByRole('dialog', { name: 'Add an existing customer' })
    await search.getByLabel('Search by customer name').fill('Nina Wells')
    await search.getByRole('button', { name: 'Search', exact: true }).press('Enter')
    await search.getByRole('button', { name: 'Add Nina Wells' }).press('Enter')
    await expect(trayGroup.getByText('3 of 5 ready', { exact: true })).toBeVisible()

    await Promise.all([page.goto(origin + '/#manifest'), second.goto(origin + '/#manifest')])
    const target = column(page, 1)
    const header = trayGroup.locator('header')
    await expect(header).toHaveAttribute('draggable', 'true')
    await header.dragTo(target.getByRole('heading', { name: 'Load 1', exact: true }))
    const review = page.getByRole('dialog', { name: 'Review group placement' })
    await expect(review.getByText('Summit party · Load 1')).toBeVisible()
    await review.getByLabel('Include opt-in Tier 3 instructors').press('Space')
    const row = review.locator('li').filter({ has: page.getByRole('checkbox', { name: 'Blue Summit', exact: true }) })
    const instructorMenu = row.getByRole('button', { name: 'Instructor for Blue Summit' })
    await expect(instructorMenu).toBeEnabled()
    await instructorMenu.press('Enter')
    await page.getByRole('menuitemradio', { name: /Rowan Finch/ }).press('Enter')
    await row.getByLabel('Override reason for Blue Summit (optional)').fill('Training rotation')
    const hold = new Promise<void>(resolve => { acknowledge = resolve })
    await page.route('**/groups/*/place', async route => {
      const response = await route.fetch()
      await hold
      await route.fulfill({ response })
    }, { times: 1 })
    await review.getByRole('button', { name: 'Place 3 members' }).press('Enter')
    await expect(column(second, 1).locator('.group-tab[aria-label="Group: Summit party"]')).toHaveCount(3)
    await expect(target.locator('.group-tab')).toHaveCount(0)
    await expect(review.getByRole('progressbar', { name: 'Saving group placement' })).toBeVisible()
    acknowledge()
    await expect(target.locator('.manifest-block .block-title').getByText('Blue Summit')).toBeVisible()
    await expect(target.locator('.group-tab[aria-label="Group: Summit party"]')).toHaveCount(3)
    await expect(column(second, 1).locator('.group-tab[aria-label="Group: Summit party"]')).toHaveCount(3)
    await page.getByRole('status').filter({ hasText: '3 group members placed' }).getByRole('button', { name: 'Undo' }).press('Enter')
    await expect(target.locator('.group-tab')).toHaveCount(0)
    await expect(column(second, 1).locator('.group-tab')).toHaveCount(0)
  } finally { acknowledge(); await second.close() }
})

test('keyboard group placement keeps the board unchanged when another session takes an instructor', async ({ page, browser, origin }) => {
  const second = await browser.newPage()
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await Promise.all([login(page, origin), login(second, origin)])
    const { caller, booking } = await newParty(page, origin, 'Jo Canyon', 2)
    await readyViaApi(page, origin, caller)
    await readyViaApi(page, origin, booking.members.find(member => member.isPlaceholder)!, 'Ariel Canyon')
    await page.goto(origin + '/#manifest')
    await group(page, 'Canyon party').getByRole('button', { name: 'Place group' }).press('Enter')
    const target = page.getByRole('dialog', { name: 'Place group' })
    await target.getByLabel('Target load').press('l')
    await expect(target.getByLabel('Target load')).toHaveValue('demo-load-1')
    await target.getByRole('button', { name: 'Review placement' }).press('Enter')
    const review = page.getByRole('dialog', { name: 'Review group placement' })
    await expect(review.getByRole('button', { name: 'Place 2 members' })).toBeEnabled()
    const path = `/api/manifest/loads/demo-load-1/groups/${caller.preferenceGroupId}/plan`
    const plan = await (await second.request.get(origin + path)).json() as GroupPlan
    const instructor = plan.rows.find(row => row.checked)!.instructor!
    const assigned = await second.request.post(origin + '/api/manifest/loads/demo-load-2/assignments', { data: {
      version: 1, personId: instructor.id, blockType: 'instructor', parentId: null,
    } })
    expect(assigned.status()).toBe(201)
    await review.getByRole('button', { name: 'Place 2 members' }).press('Enter')
    await expect(review.getByRole('alert')).toContainText('available instructor')
    await expect(column(page, 1).locator('.manifest-block')).toHaveCount(0)
    expect(await group(page, 'Canyon party').evaluate(node =>
      node.getAnimations({ subtree: true }).some(animation => ((animation.effect as KeyframeEffect | null)?.getKeyframes() ?? []).some(frame => frame.scale)))).toBe(false)
    await review.getByRole('button', { name: 'Cancel' }).press('Enter')
    const place = group(page, 'Canyon party').getByRole('button', { name: 'Place group' })
    await expect(place).toBeFocused()
    await page.keyboard.press('Enter')
    await target.getByLabel('Target load').press('l')
    await target.getByRole('button', { name: 'Review placement' }).press('Enter')
    await review.getByRole('button', { name: 'Place 2 members' }).press('Enter')
    await expect(column(page, 1).locator('.group-tab[aria-label="Group: Canyon party"]')).toHaveCount(2)
  } finally { await second.close() }
})

for (const width of [1280, 1366, 1440, 1536, 1920]) {
  test(`group tabs and tray clusters fit at ${width}px`, async ({ page, origin }) => {
    await page.setViewportSize({ width, height: 1080 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await login(page, origin)
    const { caller, booking } = await newParty(page, origin, 'Oak Long Group Name', 2, 'aff')
    await readyViaApi(page, origin, caller)
    await readyViaApi(page, origin, booking.members.find(member => member.isPlaceholder)!, 'Pine Long Name')
    await page.goto(origin + '/#manifest')
    const cluster = group(page, 'Name party')
    await expect(cluster.getByText('2 of 2 ready')).toBeVisible()
    const result = await cluster.evaluate(node => {
      const elements = [...node.querySelectorAll<HTMLElement>('.group-tab, .tray-cluster-header .button')]
      return {
        tabs: node.querySelectorAll('.group-tab').length,
        clipped: elements.some(element => element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1),
        overflow: document.documentElement.scrollWidth > innerWidth + 1,
      }
    })
    expect(result).toEqual({ tabs: 2, clipped: false, overflow: false })
    const path = `/api/manifest/loads/demo-load-1/groups/${caller.preferenceGroupId}`
    const plan = await (await page.request.get(origin + path + '/plan')).json() as GroupPlan
    const placed = await page.request.post(origin + path + '/place', { data: {
      loadVersion: plan.load.version, groupVersion: plan.group.version, choices: plan.rows.map(row => ({
        member: { id: row.member.id, version: row.member.version },
      })),
    } })
    expect(placed.status()).toBe(200)
    const tabs = column(page, 1).locator('.group-tab')
    await expect(tabs).toHaveCount(2)
    expect(await tabs.evaluateAll(nodes => nodes.every(node => {
      const tab = node.getBoundingClientRect()
      const block = node.closest('.manifest-block')!.getBoundingClientRect()
      const identity = node.nextElementSibling!.getBoundingClientRect()
      return tab.left >= block.left && tab.right <= block.right && tab.top >= block.top && tab.bottom <= identity.top
    }))).toBe(true)
  })
}
