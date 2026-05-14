import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { DomainError } from '../../plugins/error-handler.js';
import { getBalance, listLedger } from './service.js';

const LedgerQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

function noTenant(): DomainError {
  return new DomainError(
    'https://errors.kantyna.app/auth/no-tenant',
    'No tenant on session',
    403,
    'Only tenant-scoped users have a credit balance.',
  );
}

export const creditsDinerRoutes: FastifyPluginAsync = async (app) => {
  app.get('/credits/balance', { preHandler: app.requireRole('diner', 'tenant_admin') }, async (req) => {
    if (!req.session.tid) throw noTenant();
    const balanceCents = await app.withTenantCtx(req, (tx) => getBalance(tx, req.session.sub));
    return { balanceCents };
  });

  app.get('/credits/ledger', { preHandler: app.requireRole('diner', 'tenant_admin') }, async (req) => {
    if (!req.session.tid) throw noTenant();
    const q = LedgerQuery.parse(req.query);
    const items = await app.withTenantCtx(req, (tx) =>
      listLedger(tx, req.session.sub, { from: q.from, to: q.to, limit: q.limit }),
    );
    return { items };
  });
};
