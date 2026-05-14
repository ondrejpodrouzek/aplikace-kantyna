import { sql } from 'drizzle-orm';
import type { DbClient, TxClient } from '../../src/db/client.js';
import {
  auditLog,
  creditLedger,
  dishes,
  idempotencyKeys,
  menuDays,
  menuItems,
  orderLines,
  orders,
  refreshTokens,
  tenants,
  users,
} from '../../src/db/schema.js';

/**
 * Run a callback inside a transaction with `app.role = superadmin` so RLS
 * policies on tenant-scoped tables allow setup / cleanup.
 */
export async function asSuperadmin<T>(
  db: DbClient,
  fn: (tx: TxClient) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.role', 'superadmin', true)`);
    return fn(tx);
  });
}

/** Truncate every table — order matters because of FKs. */
export async function resetSchema(db: DbClient): Promise<void> {
  await asSuperadmin(db, async (tx) => {
    await tx.delete(auditLog);
    await tx.delete(refreshTokens);
    await tx.delete(creditLedger);
    await tx.delete(orderLines);
    await tx.delete(orders);
    await tx.delete(idempotencyKeys);
    await tx.delete(menuItems);
    await tx.delete(menuDays);
    await tx.delete(dishes);
    await tx.delete(users);
    await tx.delete(tenants);
  });
}

export const testEnv = (databaseUrl: string) => ({
  NODE_ENV: 'test' as const,
  PORT: 0,
  LOG_LEVEL: 'fatal' as const,
  DATABASE_URL: databaseUrl,
  JWT_ACCESS_SECRET: 'a'.repeat(64),
  JWT_REFRESH_SECRET: 'b'.repeat(64),
  JWT_ACCESS_TTL: '15m',
  JWT_REFRESH_TTL: '7d',
  // Background worker / queue OFF in tests — we don't want a Redis dep.
  WORKER_ENABLED: false,
  // Mail is captured via a console transport whose output goes to the (silent)
  // logger; tests don't assert email content via the mailer itself.
  MAIL_TRANSPORT: 'console' as const,
  MAIL_FROM: 'Kantýna <noreply@kantyna.test>',
  MAIL_OPERATOR: 'operator@kantyna.test',
  SMTP_SECURE: false,
  OPERATOR_TIMEZONE: 'Europe/Prague',
});
