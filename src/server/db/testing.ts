import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import { vi } from 'vitest'
import type { Database } from './client'
import * as schema from './schema'

// PGlite boots a WASM Postgres and runs every migration, which can take many
// seconds on a busy machine. Raise the timeouts for the spec files that import
// this helper only; the rest of the suite keeps Vitest's defaults.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

/**
 * Spin up a fresh, isolated in-process Postgres (PGlite) with the committed
 * Drizzle migrations applied. Used as the injectable test database so specs run
 * against real SQL and the real schema — no Docker, no mocks.
 */
export async function createTestDb(): Promise<Database> {
  const client = new PGlite()
  const db = drizzle(client, { schema })
  await migrate(db, { migrationsFolder: './drizzle' })
  return db
}
