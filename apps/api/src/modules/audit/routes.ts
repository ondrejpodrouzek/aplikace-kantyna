import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { listAuditEntries } from './service.js';

const AuditAction = z.enum([
  'auth.login',
  'auth.login_failed',
  'auth.refresh',
  'auth.refresh_reuse_detected',
  'topup',
  'credit_adjust',
  'menu_day.publish',
  'order.place',
  'order.cancel',
]);

const Query = z.object({
  tenant: z.string().min(1).max(64).optional(),
  action: AuditAction.optional(),
  actorUserId: z.string().uuid().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export const auditAdminRoutes: FastifyPluginAsync = async (app) => {
  // Both operator (cross-tenant) and tenant_admin (own tenant only — enforced
  // by RLS, not by app code) can read the audit log.
  app.get(
    '/audit-log',
    { preHandler: app.requireRole('operator', 'superadmin', 'tenant_admin') },
    async (req) => {
      const q = Query.parse(req.query);
      const items = await app.withTenantCtx(req, (tx) =>
        listAuditEntries(tx, {
          tenantSlug: q.tenant,
          action: q.action,
          actorUserId: q.actorUserId,
          from: q.from,
          to: q.to,
          limit: q.limit,
        }),
      );
      return { items };
    },
  );
};
