import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { buildAuth } from './auth'
import {
  createAccount,
  createRecoveryLink,
  getAccountByEmail,
  getPasskeysForAccount,
  getRecoveryLinkByToken,
} from './db/accounts'
import type { Database } from './db/client'
import { createTestDb } from './db/testing'

// Each test boots an in-memory PGlite, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 })

// Cookie forwarding needs a live TanStack Start request.
vi.mock('better-auth/tanstack-start/solid', () => ({
  tanstackStartCookies: () => ({ id: 'test-cookies' }),
}))

const ORIGIN = 'http://localhost:3000'
const SETUP_SECRET = 'test-setup-secret'

function setup(db: Database) {
  return buildAuth(db, {
    BETTER_AUTH_URL: ORIGIN,
    BETTER_AUTH_SECRET: 'test-secret-that-is-long-enough-for-auth',
    ORGANIZER_EMAIL_ALLOWLIST: 'boss@example.com',
    ORGANIZER_SETUP_SECRET: SETUP_SECRET,
  })
}

/** A CBOR header: major type plus length (lengths below 65536 only). */
function cborHead(major: number, length: number) {
  if (length < 24) return Buffer.from([(major << 5) | length])
  if (length < 256) return Buffer.from([(major << 5) | 24, length])
  return Buffer.from([(major << 5) | 25, length >> 8, length & 0xff])
}
const bytes = (value: Buffer) =>
  Buffer.concat([cborHead(2, value.length), value])
const text = (value: string) =>
  Buffer.concat([cborHead(3, value.length), Buffer.from(value)])

/** What a browser sends back after a successful passkey prompt. */
function fakeAuthenticator(challenge: string) {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const jwk = publicKey.export({ format: 'jwk' })
  const credentialId = randomBytes(16)
  const coseKey = Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21]),
    bytes(Buffer.from(jwk.x ?? '', 'base64url')),
    Buffer.from([0x22]),
    bytes(Buffer.from(jwk.y ?? '', 'base64url')),
  ])
  const authData = Buffer.concat([
    createHash('sha256').update('localhost').digest(),
    Buffer.from([0x45]), // user present, user verified, credential included
    Buffer.alloc(4), // counter
    Buffer.alloc(16), // aaguid
    Buffer.from([0, credentialId.length]),
    credentialId,
    coseKey,
  ])
  const attestationObject = Buffer.concat([
    cborHead(5, 3),
    text('fmt'),
    text('none'),
    text('attStmt'),
    cborHead(5, 0),
    text('authData'),
    bytes(authData),
  ])
  const clientDataJSON = Buffer.from(
    JSON.stringify({ type: 'webauthn.create', challenge, origin: ORIGIN }),
  )
  return {
    id: credentialId.toString('base64url'),
    rawId: credentialId.toString('base64url'),
    type: 'public-key',
    clientExtensionResults: {},
    response: {
      clientDataJSON: clientDataJSON.toString('base64url'),
      attestationObject: attestationObject.toString('base64url'),
    },
  }
}

/**
 * Run the first half of a ceremony. `finish` completes it, so a test can
 * leave the prompt cancelled or interleave two ceremonies.
 */
async function startRegistration(db: Database, context: object) {
  const auth = setup(db)
  const query = new URLSearchParams({ context: JSON.stringify(context) })
  const options = await auth.handler(
    new Request(
      `${ORIGIN}/api/auth/passkey/generate-register-options?${query}`,
    ),
  )
  const cookie = options.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ')

  return {
    status: options.status,
    async finish() {
      const { challenge } = z
        .object({ challenge: z.string() })
        .parse(await options.json())
      const verified = await auth.handler(
        new Request(`${ORIGIN}/api/auth/passkey/verify-registration`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: ORIGIN,
            cookie,
          },
          body: JSON.stringify({ response: fakeAuthenticator(challenge) }),
        }),
      )
      return verified.status
    },
  }
}

async function passkeyCount(db: Database, email: string) {
  const account = await getAccountByEmail(db, email)
  if (!account) return 0
  return (await getPasskeysForAccount(db, account.id)).length
}

const signup = (email: string, setupSecret?: string) => ({
  type: 'signup',
  email,
  name: 'Coach Nova',
  setupSecret,
})

describe('passkey signup', () => {
  it('creates the Account and its passkey for a new email', async () => {
    const db = await createTestDb()

    const ceremony = await startRegistration(db, signup('New@Example.com'))

    expect(await ceremony.finish()).toBe(200)
    expect(await getAccountByEmail(db, 'new@example.com')).toMatchObject({
      email: 'new@example.com',
      role: 'coach',
    })
    expect(await passkeyCount(db, 'new@example.com')).toBe(1)
  })

  it.each(['coach@example.com', 'COACH@Example.com'])(
    'refuses to add a passkey to an existing Account via %s',
    async (email) => {
      const db = await createTestDb()
      await createAccount(db, { email: 'coach@example.com', name: 'Coach' })

      const ceremony = await startRegistration(db, signup(email))

      expect(ceremony.status).toBe(400)
      expect(await passkeyCount(db, 'coach@example.com')).toBe(0)
    },
  )

  it('leaves no Account behind when the prompt is cancelled', async () => {
    const db = await createTestDb()

    await startRegistration(db, signup('new@example.com'))

    expect(await getAccountByEmail(db, 'new@example.com')).toBeNull()
  })

  it('lets only one of two racing signups take an email', async () => {
    const db = await createTestDb()
    const first = await startRegistration(db, signup('new@example.com'))
    const second = await startRegistration(db, signup('new@example.com'))

    expect(await first.finish()).toBe(200)
    expect(await second.finish()).toBe(400)
    expect(await passkeyCount(db, 'new@example.com')).toBe(1)
  })

  it.each([undefined, 'wrong-secret'])(
    'refuses an allowlisted email with setup secret %s',
    async (secret) => {
      const db = await createTestDb()

      const ceremony = await startRegistration(
        db,
        signup('boss@example.com', secret),
      )

      expect(ceremony.status).toBe(400)
      expect(await getAccountByEmail(db, 'boss@example.com')).toBeNull()
    },
  )

  it('grants the organizer role with the setup secret', async () => {
    const db = await createTestDb()

    const ceremony = await startRegistration(
      db,
      signup('boss@example.com', SETUP_SECRET),
    )

    expect(await ceremony.finish()).toBe(200)
    expect(await getAccountByEmail(db, 'boss@example.com')).toMatchObject({
      role: 'organizer',
    })
  })
})

describe('passkey recovery', () => {
  async function createLink(db: Database) {
    const coach = await createAccount(db, {
      email: 'coach@example.com',
      name: 'Coach',
    })
    return createRecoveryLink(db, {
      targetUserId: coach.id,
      generatedByUserId: coach.id,
      expiresAt: new Date(Date.now() + 60_000),
    })
  }

  it('keeps the link usable when the prompt is cancelled', async () => {
    const db = await createTestDb()
    const { token } = await createLink(db)

    await startRegistration(db, { type: 'recovery', token })

    const link = await getRecoveryLinkByToken(db, token)
    expect(link?.usedAt).toBeNull()
  })

  it('adds one passkey per link, even for racing ceremonies', async () => {
    const db = await createTestDb()
    const { token } = await createLink(db)
    const first = await startRegistration(db, { type: 'recovery', token })
    const second = await startRegistration(db, { type: 'recovery', token })

    expect(await first.finish()).toBe(200)
    expect(await second.finish()).not.toBe(200)
    expect(await passkeyCount(db, 'coach@example.com')).toBe(1)
  })
})
