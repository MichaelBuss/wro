import { APIError } from 'better-auth/api'
import { z } from 'zod'
import {
  checkRecoveryLink,
  consumeRecoveryLink,
  createAccount,
  getAccountByEmail,
  getAccountById,
} from './db/accounts'
import type { Database } from './db/client'

/**
 * Passkey registration without a session. It runs in two steps:
 * - `resolveRegistrationUser` runs before the passkey prompt and writes
 *   nothing, so a cancelled prompt leaves no trace.
 * - `completeRegistration` runs after the passkey is verified. It creates the
 *   Account or uses up the recovery link.
 *
 * Anyone can call both, so signup must never resolve to an existing Account.
 */

const signupContextSchema = z.object({
  type: z.literal('signup'),
  email: z.email().toLowerCase(),
  name: z.string().min(1),
  setupSecret: z.string().optional(),
})

/** Break-glass re-enrollment with a single-use token from an organizer. */
const recoveryContextSchema = z.object({
  type: z.literal('recovery'),
  token: z.string().min(1),
})

const registrationContextSchema = z.discriminatedUnion('type', [
  signupContextSchema,
  recoveryContextSchema,
])

export interface OrganizerBootstrap {
  allowlist: ReadonlySet<string>
  setupSecret: string | undefined
}

/**
 * Parse ORGANIZER_EMAIL_ALLOWLIST into a Set of lower-cased emails.
 * Empty string / undefined → empty Set (no one gets the organizer role by env).
 */
export function parseAllowlist(raw: string | undefined): ReadonlySet<string> {
  if (!raw) return new Set()
  return new Set(
    raw
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  )
}

function reject(message: string) {
  return new APIError('BAD_REQUEST', { message })
}

function parseContext(context: string | null | undefined) {
  return registrationContextSchema.parse(JSON.parse(context || '{}'))
}

async function decideSignup(
  db: Database,
  organizers: OrganizerBootstrap,
  signup: z.infer<typeof signupContextSchema>,
) {
  if (await getAccountByEmail(db, signup.email)) {
    throw reject(
      'Der findes allerede en konto med denne email. Log ind, eller bed en arrangør om et gendannelseslink.',
    )
  }
  if (!organizers.allowlist.has(signup.email)) return 'coach'
  // Emails are not verified, so the address alone must not grant the role.
  if (
    !organizers.setupSecret ||
    signup.setupSecret !== organizers.setupSecret
  ) {
    throw reject('Denne email kræver et opsætningslink.')
  }
  return 'organizer'
}

/** Decide which user the new passkey is for. Writes nothing. */
export async function resolveRegistrationUser(
  db: Database,
  organizers: OrganizerBootstrap,
  context: string | null | undefined,
) {
  const parsed = parseContext(context)

  if (parsed.type === 'recovery') {
    const link = await checkRecoveryLink(db, parsed.token)
    const account = await getAccountById(db, link.targetUserId)
    if (!account) throw reject('Recovery target account not found')
    return { id: account.id, name: account.name }
  }

  await decideSignup(db, organizers, parsed)
  // The id the Account gets if the passkey is verified.
  return { id: crypto.randomUUID(), name: parsed.name }
}

/**
 * Commit a verified registration for `userId`, the id chosen by
 * `resolveRegistrationUser`. Checks everything again, because another request
 * may have taken the email or the link in the meantime.
 */
export async function completeRegistration(
  db: Database,
  organizers: OrganizerBootstrap,
  userId: string,
  context: string | null | undefined,
): Promise<void> {
  const parsed = parseContext(context)

  if (parsed.type === 'recovery') {
    const targetUserId = await consumeRecoveryLink(db, parsed.token)
    if (targetUserId !== userId) throw reject('Recovery link mismatch')
    return
  }

  const role = await decideSignup(db, organizers, parsed)
  const { email, name } = parsed
  await createAccount(db, { id: userId, email, name, role })
}
