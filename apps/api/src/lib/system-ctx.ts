import { sql } from 'drizzle-orm';
import type { DbClient, TxClient } from '../db/client.js';

/**
 * Run a callback in a transaction with `app.role = operator` so the system
 * worker can read/write tenant-scoped tables across tenants (cooking-list
 * aggregation, cutoff reminders dispatch, etc.).
 *
 * Used by background jobs and any non-request path that doesn't have a
 * Fastify request to derive context from.
 */
export async function withSystemCtx<T>(
  db: DbClient,
  fn: (tx: TxClient) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.role', 'operator', true)`);
    return fn(tx);
  });
}

/**
 * Run a callback in a transaction with `app.role = bootstrap`. This is the
 * narrow context used by the auth flow to look up the user by
 * (tenant_slug, email) before any session is established. Other RLS-protected
 * tables (menu, orders, ledger) do NOT grant access to `bootstrap` — only the
 * `user` table policy lets it through.
 */
export async function withBootstrapCtx<T>(
  db: DbClient,
  fn: (tx: TxClient) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.role', 'bootstrap', true)`);
    return fn(tx);
  });
}
