import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import type { FastifyInstance } from 'fastify'
import type { Role } from '../../../shared/src/hub.js'
import { writeTransaction } from '../db/connection.js'

const deriveKey = promisify(scrypt)
const cookieName = 'canopy_session'
const sessionSeconds = 12 * 60 * 60
const dummyHash = `${'0'.repeat(32)}:${'0'.repeat(128)}`

export interface Session {
  id: string
  staffId: string
  role: Role
}

declare module 'fastify' {
  interface FastifyRequest {
    session: Session | null
  }
  interface FastifyContextConfig {
    permissions?: readonly Role[]
  }
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex')
  const key = await deriveKey(password, salt, 64) as Buffer
  return `${salt}:${key.toString('hex')}`
}

export function authStore(db: DatabaseSync) {
  const byUsername = db.prepare(`
    SELECT id, password_hash, role FROM accounts WHERE username = ? AND enabled = 1
  `)
  const sessionQuery = db.prepare(`
    SELECT s.id, a.staff_id AS staffId, a.role
    FROM sessions s JOIN accounts a ON a.id = s.account_id
    WHERE s.token_hash = ? AND a.enabled = 1 AND s.expires_at > ?
  `)
  const insert = db.prepare('INSERT INTO sessions (id, account_id, token_hash, expires_at) VALUES (?, ?, ?, ?)')
  const clearExpired = db.prepare('DELETE FROM sessions WHERE expires_at <= ?')
  const revoke = db.prepare('DELETE FROM sessions WHERE id = ?')

  return {
    async login(username: string, password: string) {
      const account = byUsername.get(username.trim()) as { id: string; password_hash: string; role: Role } | undefined
      const [salt, encodedKey] = (account?.password_hash ?? dummyHash).split(':')
      const suppliedKey = await deriveKey(password, salt, 64) as Buffer
      const storedKey = Buffer.from(encodedKey, 'hex')
      if (storedKey.length !== suppliedKey.length || !timingSafeEqual(storedKey, suppliedKey) || account?.role !== 'dzm') {
        return null
      }

      const token = randomBytes(32).toString('base64url')
      const now = Date.now()
      const expiration = new Date(now + sessionSeconds * 1000).toISOString()
      writeTransaction(db, () => {
        clearExpired.run(new Date(now).toISOString())
        insert.run(randomUUID(), account.id, digest(token), expiration)
      })
      return token
    },
    session(token?: string) {
      if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null
      return (sessionQuery.get(digest(token), new Date().toISOString()) as unknown as Session | undefined) ?? null
    },
    revoke(id: string) {
      revoke.run(id)
    },
  }
}

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

export function installPermissions(app: FastifyInstance, auth: ReturnType<typeof authStore>) {
  app.decorateRequest('session', null)
  app.addHook('onRequest', async (request, reply) => {
    const isLogin = request.routeOptions.url === '/login' && ['GET', 'HEAD', 'POST'].includes(request.method)
    const session = auth.session(request.cookies[cookieName])
    request.session = session

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const origin = request.headers.origin
      if (request.headers['sec-fetch-site'] === 'cross-site' || (origin && origin !== `${request.protocol}://${request.host}`)) {
        return reply.code(403).send({ code: 'FORBIDDEN', message: 'Request must come from the hub.' })
      }
    }

    if (isLogin) return
    if (!session) {
      if (request.routeOptions.url === '/' && ['GET', 'HEAD'].includes(request.method)) {
        return reply.redirect('/login', 303)
      }
      return reply.code(401).send({ code: 'AUTH_REQUIRED', message: 'Sign in to continue.' })
    }

    const permissions = request.routeOptions.config.permissions ?? ['dzm']
    if (session.role !== 'dzm' || !permissions.includes(session.role)) {
      return reply.code(403).send({ code: 'FORBIDDEN', message: 'Your role cannot access this route.' })
    }
  })
}


export const sessionCookie = {
  name: cookieName,
  maxAge: sessionSeconds,
  options: { path: '/', httpOnly: true, sameSite: 'strict' as const, secure: 'auto' as const },
}
