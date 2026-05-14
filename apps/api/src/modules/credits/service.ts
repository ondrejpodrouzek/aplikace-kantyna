import { and, between, desc, eq, gte, lte, sql } from 'drizzle-orm';
import type { Db, TxClient } from '../../db/client.js';
import { creditLedger, type CreditEntry } from '../../db/schema.js';
import { DomainError } from '../../plugins/error-handler.js';

export type CreditReason = CreditEntry['reason'];

export interface AppendLedgerInput {
  tenantId: string;
  userId: string;
  deltaCents: number;
  reason: CreditReason;
  refId?: string | null;
  note?: string | null;
}

export interface LedgerEntryView {
  id: string;
  deltaCents: number;
  balanceCents: number;
  reason: CreditReason;
  refId: string | null;
  note: string | null;
  createdAt: Date;
}

/**
 * Append one ledger entry. Caller MUST already hold the tx (we need both the
 * advisory lock and the insert to be in the same Postgres transaction).
 *
 * Concurrency:
 * - `pg_advisory_xact_lock(hashtext(user_id))` serialises every writer for one
 *   user_id. Other users are unaffected.
 * - Inside the lock we read the latest balance and append `prev + delta`.
 * - The lock auto-releases at commit/rollback.
 */
export async function appendLedgerEntry(
  tx: TxClient,
  input: AppendLedgerInput,
): Promise<LedgerEntryView> {
  if (!Number.isInteger(input.deltaCents) || input.deltaCents === 0) {
    throw new DomainError(
      'https://errors.kantyna.app/validation',
      'Invalid ledger delta',
      400,
      'delta_cents must be a non-zero integer.',
    );
  }

  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${input.userId}))`);

  const last = await tx.query.creditLedger.findFirst({
    where: eq(creditLedger.userId, input.userId),
    orderBy: [desc(creditLedger.createdAt), desc(creditLedger.id)],
  });
  const prevBalance = last?.balanceCents ?? 0;
  const newBalance = prevBalance + input.deltaCents;

  const [row] = await tx
    .insert(creditLedger)
    .values({
      tenantId: input.tenantId,
      userId: input.userId,
      deltaCents: input.deltaCents,
      balanceCents: newBalance,
      reason: input.reason,
      refId: input.refId ?? null,
      note: input.note ?? null,
    })
    .returning();
  if (!row) throw new DomainError('https://errors.kantyna.app/internal', 'Insert failed', 500);

  return {
    id: row.id,
    deltaCents: row.deltaCents,
    balanceCents: row.balanceCents,
    reason: row.reason,
    refId: row.refId,
    note: row.note,
    createdAt: row.createdAt,
  };
}

export async function getBalance(db: Db, userId: string): Promise<number> {
  const last = await db.query.creditLedger.findFirst({
    where: eq(creditLedger.userId, userId),
    orderBy: [desc(creditLedger.createdAt), desc(creditLedger.id)],
  });
  return last?.balanceCents ?? 0;
}

export interface LedgerListFilter {
  from?: string;
  to?: string;
  limit?: number;
}

export async function listLedger(
  db: Db,
  userId: string,
  filter: LedgerListFilter = {},
): Promise<LedgerEntryView[]> {
  const conditions = [
    eq(creditLedger.userId, userId),
    filter.from && filter.to
      ? between(creditLedger.createdAt, new Date(filter.from), new Date(`${filter.to}T23:59:59.999Z`))
      : filter.from
        ? gte(creditLedger.createdAt, new Date(filter.from))
        : filter.to
          ? lte(creditLedger.createdAt, new Date(`${filter.to}T23:59:59.999Z`))
          : undefined,
  ].filter((c): c is NonNullable<typeof c> => c !== undefined);

  const rows = await db
    .select()
    .from(creditLedger)
    .where(and(...conditions))
    .orderBy(desc(creditLedger.createdAt), desc(creditLedger.id))
    .limit(filter.limit ?? 100);

  return rows.map((r) => ({
    id: r.id,
    deltaCents: r.deltaCents,
    balanceCents: r.balanceCents,
    reason: r.reason,
    refId: r.refId,
    note: r.note,
    createdAt: r.createdAt,
  }));
}
