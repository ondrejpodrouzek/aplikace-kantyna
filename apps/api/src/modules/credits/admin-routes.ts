import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { users } from '../../db/schema.js';
import { DomainError } from '../../plugins/error-handler.js';
import { withIdempotency } from '../common/idempotency.js';
import { appendLedgerEntry, type LedgerEntryView } from './service.js';

const TopupBody = z.object({
  userId: z.string().uuid(),
  amountCents: z.number().int().min(1).max(10_000_000),
  note: z.string().max(500).optional(),
});

const AdjustBody = z.object({
  userId: z.string().uuid(),
  deltaCents: z
    .number()
    .int()
    .refine((n) => n !== 0, 'deltaCents must be non-zero'),
  note: z.string().max(500),
});

// Looking up a user by id goes through the tenant context (operator role
// bypasses user RLS) so the read is permitted under RLS.
async function resolveUserWithTenant(
  app: import('fastify').FastifyInstance,
  req: FastifyRequest,
  userId: string,
): Promise<{ id: string; tenantId: string }> {
  const user = await app.withTenantCtx(req, (tx) =>
    tx.query.users.findFirst({ where: eq(users.id, userId) }),
  );
  if (!user) {
    throw new DomainError('https://errors.kantyna.app/not-found', 'User not found', 404);
  }
  if (!user.tenantId) {
    throw new DomainError(
      'https://errors.kantyna.app/validation',
      'User has no tenant',
      400,
      'Credit ledger is per-tenant; cannot post entries for global users.',
    );
  }
  return { id: user.id, tenantId: user.tenantId };
}

export const creditsAdminRoutes: FastifyPluginAsync = async (app) => {
  app.post(
    '/topups',
    { preHandler: app.requireRole('operator', 'superadmin') },
    async (req, reply) => {
      const body = TopupBody.parse(req.body);
      const idempotencyKey = (req.headers['idempotency-key'] ?? '').toString().trim() || undefined;
      const user = await resolveUserWithTenant(app, req, body.userId);

      const result = await withIdempotency<LedgerEntryView>(
        app.db,
        req.session.sub,
        idempotencyKey,
        { userId: user.id, amountCents: body.amountCents, note: body.note ?? null },
        async () => {
          const entry = await app.withTenantCtx(req, (tx) =>
            appendLedgerEntry(tx, {
              tenantId: user.tenantId,
              userId: user.id,
              deltaCents: body.amountCents,
              reason: 'topup',
              note: body.note ?? null,
            }),
          );
          return { status: 201, body: entry };
        },
      );

      if (!result.reused) {
        await app.audit(req, {
          action: 'topup',
          tenantId: user.tenantId,
          entity: 'user',
          entityId: user.id,
          payload: { amountCents: body.amountCents, note: body.note ?? null, ledgerId: result.body.id },
        });
      }
      reply.code(result.status).send(result.body);
    },
  );

  app.post(
    '/credit-adjustments',
    { preHandler: app.requireRole('operator', 'superadmin') },
    async (req, reply) => {
      const body = AdjustBody.parse(req.body);
      const idempotencyKey = (req.headers['idempotency-key'] ?? '').toString().trim() || undefined;
      const user = await resolveUserWithTenant(app, req, body.userId);

      const result = await withIdempotency<LedgerEntryView>(
        app.db,
        req.session.sub,
        idempotencyKey,
        { userId: user.id, deltaCents: body.deltaCents, note: body.note },
        async () => {
          const entry = await app.withTenantCtx(req, (tx) =>
            appendLedgerEntry(tx, {
              tenantId: user.tenantId,
              userId: user.id,
              deltaCents: body.deltaCents,
              reason: 'adjust',
              note: body.note,
            }),
          );
          return { status: 201, body: entry };
        },
      );

      if (!result.reused) {
        await app.audit(req, {
          action: 'credit_adjust',
          tenantId: user.tenantId,
          entity: 'user',
          entityId: user.id,
          payload: { deltaCents: body.deltaCents, note: body.note, ledgerId: result.body.id },
        });
      }
      reply.code(result.status).send(result.body);
    },
  );
};
