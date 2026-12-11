import { registerGroups } from './groups.js'
import { registerDemoTools } from './demo-tools.js'
import { registerTurnaround } from './turnaround.js'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import cookie from '@fastify/cookie'
import formbody from '@fastify/formbody'
import rateLimit from '@fastify/rate-limit'
import staticFiles from '@fastify/static'
import Fastify from 'fastify'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { HubStatus } from '../../../shared/src/hub.js'
import { Login } from './Login.js'
import { VersionConflict, createChangeWriter } from '../db/changes.js'
import { authStore, installPermissions, sessionCookie } from './auth.js'
import { createEventStream } from './events.js'
import { CustomerRequestError, registerCustomers } from './customers.js'
import { registerManifest } from './manifest.js'
import { registerReadiness } from './readiness.js'
import { registerWeather, weatherStore } from './weather.js'
import { registerAdmin } from './admin.js'
import { appearanceStore, registerAppearance } from './appearance.js'
import { flagStore } from '../db/flags.js'
import { ManifestError } from '../domain/manifest.js'
import type { TransitionGuard } from '../domain/manifest.js'

const securityPolicy = "default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"

const loginSchema = {
  body: {
    type: 'object',
    required: ['username', 'password'],
    additionalProperties: false,
    properties: {
      username: { type: 'string', minLength: 1, maxLength: 64 },
      password: { type: 'string', minLength: 1, maxLength: 128 },
    },
  },
} as const

export async function createHub(db: DatabaseSync, serveWeb = true, transitionGuards: readonly TransitionGuard[] = [],
  options: { production?: boolean; demoRandom?: () => number; demoAutoArrivalsMinutes?: number } = {}) {
  const app = Fastify({ logger: false, bodyLimit: 16 * 1024, ajv: { customOptions: { coerceTypes: false, removeAdditional: false } } })
  const auth = authStore(db)
  const events = createEventStream()
  const commitChange = createChangeWriter(db, events.publish)
  const { name: cookieName, maxAge, options: cookieOptions } = sessionCookie
  // Login renders before protected app assets are available.
  const fonts = readFileSync(resolve('web/src/fonts.css'), 'utf8').replace(
    /url\('\.\/(fonts\/[a-z0-9.-]+)'\)/g, (_match, file: string) =>
      `url(data:font/woff2;base64,${readFileSync(resolve('web/src', file)).toString('base64')})`,
  )
  const loginStyles = [fonts, ...['tokens.css', 'theme.css'].map(file =>
    readFileSync(resolve('web/src', file), 'utf8'))].join('\n')
  const loginPolicy = `${securityPolicy.replace("font-src 'self'", 'font-src data:')}; style-src`
  const styleHash = (css: string) => `'sha256-${createHash('sha256').update(css).digest('base64')}'`

  const weather = weatherStore(db)
  const appearance = appearanceStore(db)

  await app.register(cookie)
  await app.register(formbody)
  await app.register(rateLimit, { global: false })
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store')
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Referrer-Policy', 'same-origin')
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    reply.header('Content-Security-Policy', `${securityPolicy}; style-src 'self'`)
  })
  installPermissions(app, auth)
  app.addHook('preClose', async () => events.disconnect())

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof CustomerRequestError || error instanceof ManifestError) {
      return reply.code(error.statusCode).send({ code: error.code, message: error.message })
    }
    if (error instanceof VersionConflict) {
      return reply.code(409).send({ code: 'VERSION_CONFLICT', message: error.message, currentVersion: error.currentVersion })
    }
    const status = (error as { statusCode?: number }).statusCode
    if (status === 400 && request.url.startsWith('/api/admin/')) {
      const validation = (error as { validation?: { instancePath: string; message?: string; params: { missingProperty?: string } }[] }).validation?.[0]
      if (validation) {
        const field = (validation.params.missingProperty ?? validation.instancePath.slice(1))
          .replace(/[A-Z]/g, letter => ` ${letter.toLowerCase()}`)
        return reply.code(400).send({ code: 'INVALID_ADMIN_VALUE', message: `Check ${field || 'the submitted fields'}: ${validation.message ?? 'invalid value'}.` })
      }
    }
    if (status === 429) return reply.code(429).send({ code: 'RATE_LIMITED', message: 'Too many sign-in attempts. Try again shortly.' })
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ code: 'INVALID_REQUEST', message: 'The request could not be accepted.' })
    }
    return reply.code(500).send({ code: 'INTERNAL_ERROR', message: 'The hub could not complete the request.' })
  })

  function loginPage(invalid: boolean, theme: string) {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Sign in | Canopy Manifest</title><style>${theme}</style></head>
      <body>${renderToStaticMarkup(createElement(Login, { invalid }))}</body></html>`
  }

  app.get('/login', async (request, reply) => {
    if (request.session?.role === 'dzm') return reply.redirect('/', 303)
    const theme = `${loginStyles}\n${appearance.initialStyle().css}`
    return reply.header('Content-Security-Policy', `${loginPolicy} ${styleHash(theme)}`)
      .type('text/html').send(loginPage(false, theme))
  })

  app.post<{ Body: { username: string; password: string } }>('/login', {
    schema: loginSchema,
    config: { rateLimit: { max: 15, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const token = await auth.login(request.body.username, request.body.password)
    if (!token) {
      const theme = `${loginStyles}\n${appearance.initialStyle().css}`
      return reply.code(401).header('Content-Security-Policy', `${loginPolicy} ${styleHash(theme)}`)
        .type('text/html').send(loginPage(true, theme))
    }
    if (request.session) {
      auth.revoke(request.session.id)
      events.disconnect(request.session.id)
    }
    return reply.setCookie(cookieName, token, { ...cookieOptions, maxAge }).redirect('/', 303)
  })

  app.post('/logout', async (request, reply) => {
    const session = request.session!
    auth.revoke(session.id)
    events.disconnect(session.id)
    return reply.clearCookie(cookieName, cookieOptions).redirect('/login', 303)
  })

  app.get('/health', async () => ({ ok: true }))

  app.get('/api/status', async (): Promise<HubStatus> => ({
    asOf: new Date().toISOString(), weatherHold: weather.status(), appearance: appearance.current(),
  }))

  app.get('/api/events', (request, reply) => {
    const session = request.session!
    reply.hijack()
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) reply.raw.setHeader(name, value)
    }
    reply.raw.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
    reply.raw.setHeader('X-Accel-Buffering', 'no')
    reply.raw.flushHeaders()
    events.subscribe(reply.raw, session.id, () => auth.session(request.cookies[cookieName])?.role === 'dzm')
  })

  registerCustomers(app, db, commitChange)
  registerGroups(app, db, commitChange)
  const flags = flagStore(db)
  const actor = db.prepare("SELECT staff_id FROM accounts WHERE role = 'dzm' AND enabled = 1 ORDER BY id LIMIT 1").get()
  if (actor && flags.needsReconciliation()) {
    commitChange(String(actor.staff_id), now => ({
      action: 'flags_reconciled_on_startup', topic: 'flags', entityId: 'startup',
      before: null, after: null, related: flags.reconcile(now), result: null,
    }))
  }
  registerManifest(app, db, commitChange, [weather.guard, flags.guard, ...transitionGuards])
  const demoTools = registerDemoTools(app, db, commitChange, options.production ?? process.env.NODE_ENV === 'production',
    options.demoRandom, options.demoAutoArrivalsMinutes)
  registerAdmin(app, db, commitChange, demoTools)
  registerAppearance(app, appearance, commitChange)
  registerReadiness(app, db, commitChange)
  registerTurnaround(app, db, commitChange)
  registerWeather(app, db, commitChange)

  if (serveWeb) {
    const webRoot = resolve('dist/client')
    await app.register(staticFiles, {
      root: resolve(webRoot, 'assets'),
      prefix: '/assets/',
      redirect: false,
      index: false,
    })
    app.get('/', async (_request, reply) => {
      const { css, seed } = appearance.initialStyle()
      const html = readFileSync(resolve(webRoot, 'index.html'), 'utf8')
        .replace('</head>', `<style id="canopy-initial-theme" data-seed="${seed}">${css}</style></head>`)
      return reply.header('Content-Security-Policy', `${securityPolicy}; style-src 'self' ${styleHash(css)}`)
        .type('text/html').send(html)
    })
  }

  return { app, commitChange }
}
