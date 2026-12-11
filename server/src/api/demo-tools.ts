import { groupStore, blankPartyName } from '../db/groups.js'
import { customerStore } from '../db/customers.js'
import { nameDemoGuest } from '../seed/groups.js'
import { randomInt, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'
import { denverDay, denverDayRange } from '../../../shared/src/denver-time.js'
import type { createChangeWriter } from '../db/changes.js'
import { ManifestError } from '../domain/manifest.js'
import { integer, objectSchema } from './validation.js'

const firstNames = 'Avery Blair Camden Darby Elise Frankie Gia Harper Indy Jordan Kai Lane Morgan Noel Oakley Piper Quinn Reese Sage Taylor Uma Vale Wren Yael Zuri'.split(' ')
const lastNames = 'Arden Banks Cove Dale Emery Field Grove Hale Irwin Joyce Knox Linden Marsh North Oakes Page Reed Shore Tate Voss Wells York Ash Bell Frost Moss Park'.split(' ')

export function seededRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}

export function registerDemoTools(app: FastifyInstance, db: DatabaseSync, commit: ReturnType<typeof createChangeWriter>,
  production: boolean, random = seededRandom(randomInt(2 ** 32)), startupMinutes = 0) {
  const groups = groupStore(db)
  const customers = customerStore(db)
  const allowed = () => !production && Boolean(db.prepare("SELECT 1 FROM demo_dataset WHERE id='demo'").get())
  const ensureDemo = () => { if (!allowed()) throw new ManifestError(404, 'DEMO_TOOLS_DISABLED', 'Demo tools are unavailable on this hub.') }
  const interval = { min: 2, max: 10 }
  const draw = (size: number) => Math.floor(random() * size)
  let timer: ReturnType<typeof setInterval> | undefined
  let minutes = 5
  let ticks = 0
  const status = () => ({ enabled: timer !== undefined, minutes })
  function stop() {
    clearInterval(timer)
    timer = undefined
  }
  function add(actor: string, count: number, automatic: boolean, asGroup = false) {
    return commit(actor, now => {
      const names = new Set(db.prepare('SELECT name FROM customers').all().map(row => String(row.name).trim().toLowerCase()))
      const pool = firstNames.flatMap(first => lastNames.map(last => first + ' ' + last))
        .filter(name => !names.has(name.toLowerCase()))
      if (pool.length < count) throw new ManifestError(409, 'DEMO_NAMES_EXHAUSTED', 'The demo name pool is exhausted. Reset the demo to start over.')
      const { start, end } = denverDayRange(denverDay(now))!
      const insert = db.prepare(`
        INSERT INTO customers (id,name,phone,jump_type,booking_type,scheduled_at,package_id,weight_lb,weighed_at,
          arrival_status,waiver_signed,payment_status,created_at,updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      if (asGroup) {
        groups.validateSize(count)
        const id = randomUUID()
        const name = pool.splice(draw(pool.length), 1)[0]
        const remaining = Math.max(1, count - 2)
        insert.run(id, name, '303-555-0188', 'tandem', 'reservation', now, 'demo-tandem', 165, now, 'arrived', 1, 'paid', now, now)
        const party = groups.create(customers.get(id)!, count, blankPartyName(name), now)
        for (const guest of party.members.filter(member => member.isPlaceholder).slice(0, remaining)) {
          nameDemoGuest(db, guest.id, { name: pool.splice(draw(pool.length), 1)[0],
            packageId: ['demo-tandem', 'demo-photos', 'demo-ultimate'][draw(3)], weight: 135 + draw(80) }, now)
        }
        return { action: 'demo_group_added', topic: 'customers' as const, entityId: party.id, before: null,
          after: { demoTools: true, count, automatic }, result: { count } }
      }
      const threshold = Number(db.prepare("SELECT overweight_limit_lb AS lb FROM settings WHERE id='default'").get()?.lb ?? 220)
      for (let index = 0; index < count; index++) {
        const name = pool.splice(draw(pool.length), 1)[0]
        const roll = draw(10)
        const jump = roll < 8 ? 'tandem' : roll === 8 ? 'fun_jumper' : 'aff'
        const status = draw(5)
        const arrived = status < 4
        const offset = arrived ? -draw(36) : draw(46)
        const scheduled = new Date(Math.max(Date.parse(start), Math.min(Date.parse(end) - 1, Date.parse(now) + offset * 60000))).toISOString()
        const weight = arrived && status !== 3 ? draw(8) === 0 ? Math.min(500, Math.max(225, threshold + 1) + draw(20)) : 115 + draw(96) : null
        const packageId = jump === 'tandem' ? 'demo-' + ['standard', 'photos', 'video', 'both', 'ultimate'][draw(5)]
          : jump === 'aff' ? 'demo-aff' : 'demo-sport'
        const exists = db.prepare('SELECT 1 FROM packages WHERE id=?').get(packageId)
        insert.run(randomUUID(), name, '303-555-01' + String(draw(100)).padStart(2, '0'), jump,
          arrived && draw(2) === 0 ? 'walk_in' : 'reservation', scheduled, exists ? packageId : null,
          weight, weight === null ? null : now, arrived ? 'arrived' : 'expected', Number(status < 2 || status === 3),
          status < 2 ? 'paid' : 'owes', now, now)
      }
      return { action: 'demo_arrivals_added', topic: 'customers', entityId: 'demo-tools', before: null,
        after: { demoTools: true, count, automatic }, result: { count } }
    })
  }
  function configureTimer(actor: string, next: { enabled: boolean; minutes: number }) {
    const before = status()
    commit(actor, () => ({ action: 'demo_auto_arrivals_changed', topic: 'settings', entityId: 'demo-tools',
      before, after: { ...next, demoTools: true }, result: null }))
    stop()
    minutes = next.minutes
    if (next.enabled) {
      timer = setInterval(() => {
        try {
          if (!allowed() || !db.prepare("SELECT 1 FROM accounts WHERE role='dzm' AND enabled=1 AND staff_id=?").get(actor)) stop()
          else {
            ticks++
            const asGroup = ticks % 5 === 0
            add(actor, asGroup ? Math.min(groups.limit(), 2 + draw(7)) : 1, true, asGroup)
          }
        } catch {
          stop()
          app.log.warn('Demo auto-arrivals stopped after an unsuccessful insert.')
        }
      }, minutes * 60000)
      timer.unref()
    }
    return status()
  }
  app.get('/api/admin/demo-tools', () => { ensureDemo(); return status() })
  app.post<{ Body: { count: number } }>('/api/admin/demo-tools/arrivals', {
    schema: { body: objectSchema({ count: integer(1, 20) }) },
  }, request => { ensureDemo(); return add(request.session!.staffId, request.body.count, false) })
  app.post<{ Body: { count: number } }>('/api/admin/demo-tools/groups', {
    schema: { body: objectSchema({ count: integer(2, 8) }) },
  }, request => { ensureDemo(); return add(request.session!.staffId, request.body.count, false, true) })
  app.patch<{ Body: { enabled: boolean; minutes: number } }>('/api/admin/demo-tools/auto', {
    schema: { body: objectSchema({ enabled: { type: 'boolean' }, minutes: integer(interval.min, interval.max) }) },
  }, request => {
    ensureDemo()
    return configureTimer(request.session!.staffId, request.body)
  })
  app.addHook('onReady', async () => {
    if (!Number.isInteger(startupMinutes) || startupMinutes < interval.min || startupMinutes > interval.max || !allowed()) return
    const actor = db.prepare("SELECT staff_id FROM accounts WHERE enabled=1 AND role='dzm' ORDER BY id LIMIT 1").get()
    if (actor) configureTimer(String(actor.staff_id), { enabled: true, minutes: startupMinutes })
  })
  app.addHook('onClose', stop)
  return allowed
}
