import { passkey } from '@better-auth/passkey'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { getAuthoritativeSessionFromCtx } from 'better-auth/api'
import { tanstackStartCookies } from 'better-auth/tanstack-start/solid'
import { getDb } from './db/client'
import type { Database } from './db/client'
import * as schema from './db/schema'
import {
  completeRegistration,
  parseAllowlist,
  resolveRegistrationUser,
} from './registration'

export function buildAuth(
  db: Database,
  env: {
    BETTER_AUTH_URL?: string
    BETTER_AUTH_SECRET?: string
    PASSKEY_RP_ID?: string
    ORGANIZER_EMAIL_ALLOWLIST?: string
    ORGANIZER_SETUP_SECRET?: string
  },
) {
  const organizers = {
    allowlist: parseAllowlist(env.ORGANIZER_EMAIL_ALLOWLIST),
    setupSecret: env.ORGANIZER_SETUP_SECRET,
  }

  return betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, { provider: 'pg', schema }),
    // No email is sent anywhere in this app (see authentication ADR); email is
    // stored as contact info + the identifier a passkey binds to.
    emailAndPassword: { enabled: false },
    plugins: [
      passkey({
        rpID: env.PASSKEY_RP_ID ?? 'localhost',
        rpName: 'WRO Denmark',
        origin: env.BETTER_AUTH_URL ?? 'http://localhost:3000',
        registration: {
          // Passkey-first: a visitor enrolls a passkey with no prior session.
          requireSession: false,
          resolveUser: ({ context }) =>
            resolveRegistrationUser(db, organizers, context),
          afterVerification: async ({ ctx, user, context }) => {
            // A signed-in user is adding a passkey to their own Account.
            // The context is client input, so it must not be acted on.
            if (await getAuthoritativeSessionFromCtx(ctx)) return
            await completeRegistration(db, organizers, user.id, context)
          },
        },
      }),
      // Must stay last: wires cookie writes into TanStack Start's system.
      tanstackStartCookies(),
    ],
  })
}

type AuthInstance = ReturnType<typeof buildAuth>

let cached: AuthInstance | undefined

/**
 * Build (once) the Better Auth instance. Kept lazy so importing this module
 * never touches `DATABASE_URL` or opens a connection — the auth/dashboard
 * routes are excluded from prerender, and this must not run during the build.
 */
export async function getAuth(): Promise<AuthInstance> {
  if (cached) {
    return cached
  }

  const [db, { env }] = await Promise.all([getDb(), import('~/env')])
  cached = buildAuth(db, env)
  return cached
}
