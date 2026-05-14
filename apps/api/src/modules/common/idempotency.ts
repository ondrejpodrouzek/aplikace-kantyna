import { and, eq } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import type { Db } from '../../db/client.js';
import { idempotencyKeys } from '../../db/schema.js';
import { DomainError } from '../../plugins/error-handler.js';

export function hashBody(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

/**
 * Run `doWork` with Idempotency-Key semantics.
 *
 *  - No key → run once, return result directly.
 *  - Key present, first time → insert a placeholder row, run work, store
 *    response. Concurrent retries see the placeholder.
 *  - Key present, same hash, response stored → replay stored response.
 *  - Key present, same hash, response NOT stored yet → 425 (in-flight).
 *  - Key present, different hash → 422 (key reused with different body).
 *  - Key present, work threw → drop the placeholder so the client can retry.
 *
 * Successful failure responses are NOT stored — a retry re-runs the work.
 * If the underlying state changed between retries (e.g. cutoff passed), the
 * second attempt's response can differ. That's a deliberate trade-off:
 * storing error bodies for replay creates its own confusion when the system
 * later succeeds for the same key.
 */
export async function withIdempotency<T>(
  db: Db,
  userId: string,
  key: string | undefined,
  requestPayload: object,
  doWork: () => Promise<{ status: number; body: T }>,
): Promise<{ status: number; body: T; reused: boolean }> {
  if (!key) {
    const result = await doWork();
    return { ...result, reused: false };
  }

  const requestHash = hashBody(JSON.stringify(requestPayload));
  const existing = await db.query.idempotencyKeys.findFirst({
    where: and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key)),
  });

  if (existing) {
    if (existing.requestHash !== requestHash) {
      throw new DomainError(
        'https://errors.kantyna.app/idempotency/conflict',
        'Idempotency-Key reused with a different body',
        422,
      );
    }
    if (existing.responseStatus !== null && existing.responseBody !== null) {
      return {
        status: existing.responseStatus,
        body: existing.responseBody as T,
        reused: true,
      };
    }
    throw new DomainError(
      'https://errors.kantyna.app/idempotency/in-flight',
      'Idempotency-Key request still in flight',
      425,
      'Retry shortly.',
    );
  }

  await db.insert(idempotencyKeys).values({ key, userId, requestHash });

  let result: { status: number; body: T };
  try {
    result = await doWork();
  } catch (err) {
    await db
      .delete(idempotencyKeys)
      .where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key)));
    throw err;
  }

  await db
    .update(idempotencyKeys)
    .set({
      responseStatus: result.status,
      responseBody: result.body as never,
      completedAt: new Date(),
    })
    .where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key)));

  return { ...result, reused: false };
}
