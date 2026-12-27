import { and, eq, gt, isNull, sql } from 'drizzle-orm'
import type { Database } from './client'
import {
  passkey,
  recoveryLink,
  session,
  team,
  teamMembership,
  user,
} from './schema'
import type {
  ParticipantRow,
  RecoveryLinkRow,
  TeamRow,
  UserRole,
  UserRow,
} from './schema'
import { loadTeamRoster } from './teams'

/**
 * Data-layer accessors for Accounts, their passkeys, and their sessions.
 *
 * These sit over the same tables Better Auth writes to, and give the rest of
 * the app (and the tests) a small, typed, injectable seam onto the auth data —
 * mirroring the `createContentAccessors(store)` pattern used for content.
 */

export interface NewAccount {
  /** Defaults to a random UUID. */
  id?: string
  email: string
  name: string
  role?: UserRole
}

export async function createAccount(db: Database, input: NewAccount) {
  const now = new Date()
  const rows = await db
    .insert(user)
    .values({
      id: input.id ?? crypto.randomUUID(),
      email: input.email.toLowerCase(),
      name: input.name,
      emailVerified: false,
      role: input.role ?? 'coach',
      createdAt: now,
      updatedAt: now,
    })
    .returning()

  // INSERT ... RETURNING always returns exactly one row for a single-row insert.
  if (!rows[0]) {
    throw new Error(`createAccount: INSERT returned no rows for ${input.email}`)
  }
  return rows[0]
}

export async function getAccountByEmail(
  db: Database,
  email: string,
): Promise<UserRow | null> {
  const rows = await db
    .select()
    .from(user)
    .where(eq(sql`lower(${user.email})`, email.toLowerCase()))
    .limit(1)
  return rows.length > 0 && rows[0] ? rows[0] : null
}

export async function getAccountById(
  db: Database,
  id: string,
): Promise<UserRow | null> {
  const rows = await db.select().from(user).where(eq(user.id, id)).limit(1)
  return rows.length > 0 && rows[0] ? rows[0] : null
}

export interface NewPasskey {
  userId: string
  credentialID: string
  publicKey: string
  deviceType?: string
  backedUp?: boolean
  name?: string
}

export async function linkPasskey(db: Database, input: NewPasskey) {
  const rows = await db
    .insert(passkey)
    .values({
      id: crypto.randomUUID(),
      userId: input.userId,
      credentialID: input.credentialID,
      publicKey: input.publicKey,
      counter: 0,
      deviceType: input.deviceType ?? 'singleDevice',
      backedUp: input.backedUp ?? false,
      name: input.name,
      createdAt: new Date(),
    })
    .returning()

  if (!rows[0]) {
    throw new Error('linkPasskey: INSERT returned no rows')
  }
  return rows[0]
}

export async function getPasskeysForAccount(db: Database, userId: string) {
  return db.select().from(passkey).where(eq(passkey.userId, userId))
}

/**
 * Remove a specific passkey from an Account. The ownership check (userId ===
 * passkey.userId) ensures a coach cannot delete another coach's passkeys.
 */
export async function deletePasskey(
  db: Database,
  passkeyId: string,
  userId: string,
): Promise<void> {
  await db
    .delete(passkey)
    .where(and(eq(passkey.id, passkeyId), eq(passkey.userId, userId)))
}

export interface NewSession {
  userId: string
  token: string
  expiresAt: Date
}

export async function createSession(db: Database, input: NewSession) {
  const now = new Date()
  const rows = await db
    .insert(session)
    .values({
      id: crypto.randomUUID(),
      userId: input.userId,
      token: input.token,
      expiresAt: input.expiresAt,
      createdAt: now,
      updatedAt: now,
    })
    .returning()

  if (!rows[0]) {
    throw new Error('createSession: INSERT returned no rows')
  }
  return rows[0]
}

/**
 * Resolve the Account behind a live session token, or `null` when the token is
 * unknown or expired. This is the data-layer shape of "who is signed in".
 */
export async function getAccountBySessionToken(db: Database, token: string) {
  const rows = await db
    .select({ account: user, expiresAt: session.expiresAt })
    .from(session)
    .innerJoin(user, eq(session.userId, user.id))
    .where(eq(session.token, token))
    .limit(1)

  if (rows.length === 0 || !rows[0]) {
    return null
  }

  const row = rows[0]

  if (row.expiresAt.getTime() <= Date.now()) {
    return null
  }

  return row.account
}

export async function deleteSession(db: Database, token: string) {
  await db.delete(session).where(eq(session.token, token))
}

export async function deleteSessionForUser(
  db: Database,
  userId: string,
  token: string,
) {
  await db
    .delete(session)
    .where(and(eq(session.userId, userId), eq(session.token, token)))
}

// ---------------------------------------------------------------------------
// Recovery links — break-glass passkey recovery (see authentication ADR)
// ---------------------------------------------------------------------------

export interface NewRecoveryLink {
  targetUserId: string
  generatedByUserId: string
  expiresAt: Date
}

/** Generate a fresh recovery link row. The token is a random UUID. */
export async function createRecoveryLink(
  db: Database,
  input: NewRecoveryLink,
): Promise<RecoveryLinkRow> {
  const rows = await db
    .insert(recoveryLink)
    .values({
      id: crypto.randomUUID(),
      token: crypto.randomUUID(),
      targetUserId: input.targetUserId,
      generatedByUserId: input.generatedByUserId,
      expiresAt: input.expiresAt,
      createdAt: new Date(),
    })
    .returning()

  if (!rows[0]) {
    throw new Error('createRecoveryLink: INSERT returned no rows')
  }
  return rows[0]
}

export async function getRecoveryLinkByToken(
  db: Database,
  token: string,
): Promise<RecoveryLinkRow | null> {
  const rows = await db
    .select()
    .from(recoveryLink)
    .where(eq(recoveryLink.token, token))
    .limit(1)
  return rows.length > 0 && rows[0] ? rows[0] : null
}

/**
 * Validate a recovery link without using it up.
 * Returns the link on success; throws a descriptive error otherwise.
 */
export async function checkRecoveryLink(
  db: Database,
  token: string,
): Promise<RecoveryLinkRow> {
  const link = await getRecoveryLinkByToken(db, token)
  if (!link) throw new Error('Recovery link not found')
  if (link.usedAt) throw new Error('Recovery link already used')
  if (link.expiresAt.getTime() <= Date.now())
    throw new Error('Recovery link expired')
  return link
}

/**
 * Validate and atomically consume a recovery link.
 * Returns the targetUserId on success; throws a descriptive error otherwise.
 * The single conditional UPDATE means only one caller can ever win.
 */
export async function consumeRecoveryLink(
  db: Database,
  token: string,
): Promise<string> {
  const now = new Date()
  const rows = await db
    .update(recoveryLink)
    .set({ usedAt: now })
    .where(
      and(
        eq(recoveryLink.token, token),
        isNull(recoveryLink.usedAt),
        gt(recoveryLink.expiresAt, now),
      ),
    )
    .returning()
  if (rows[0]) return rows[0].targetUserId

  // Nothing was updated: report why.
  await checkRecoveryLink(db, token)
  throw new Error('Recovery link already used')
}

// ---------------------------------------------------------------------------
// GDPR data-subject rights — export and erasure
// ---------------------------------------------------------------------------

export interface TeamExportEntry extends TeamRow {
  participants: Array<ParticipantRow>
}

export interface AccountExport {
  account: Pick<UserRow, 'id' | 'name' | 'email' | 'role' | 'createdAt'>
  teams: Array<TeamExportEntry>
}

/**
 * Collect everything belonging to this Account: their profile, Teams, and
 * Participants. Only the requesting Account's own data is ever returned.
 */
export async function exportAccountData(
  db: Database,
  userId: string,
): Promise<AccountExport> {
  const accountRow = await getAccountById(db, userId)
  if (!accountRow) throw new Error('exportAccountData: account not found')

  const roster = await loadTeamRoster(db, { type: 'account', userId })
  const teams: Array<TeamExportEntry> = roster.map((entry) => ({
    ...entry.team,
    participants: entry.participants,
  }))

  return {
    account: {
      id: accountRow.id,
      name: accountRow.name,
      email: accountRow.email,
      role: accountRow.role,
      createdAt: accountRow.createdAt,
    },
    teams,
  }
}

/**
 * Erase an Account and all associated data. Teams owned by this Account are
 * deleted first (cascading to their Participants and Memberships), then the
 * user row itself is deleted (cascading to Sessions, Passkeys, and auth
 * provider records).
 */
export async function deleteAccount(
  db: Database,
  userId: string,
): Promise<void> {
  const membershipRows = await db
    .select({ teamId: teamMembership.teamId })
    .from(teamMembership)
    .where(eq(teamMembership.userId, userId))

  for (const row of membershipRows) {
    await db.delete(team).where(eq(team.id, row.teamId))
  }

  await db.delete(user).where(eq(user.id, userId))
}
