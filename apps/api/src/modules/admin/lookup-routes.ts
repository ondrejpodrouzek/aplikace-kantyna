import type { FastifyPluginAsync } from 'fastify';
import { and, asc, eq, ilike, or } from 'drizzle-orm';
import { z } from 'zod';
import { tenants, users } from '../../db/schema.js';
import { DomainError } from '../../plugins/error-handler.js';

const UserQuery = z.object({
  tenant: z.string().min(1).max(64).optional(),
  q: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const adminLookupRoutes: FastifyPluginAsync = async (app) => {
  // Tenant list: operator sees all, tenant_admin sees own only.
  app.get(
    '/tenants',
    { preHandler: app.requireRole('operator', 'superadmin', 'tenant_admin') },
    async (req) => {
      const session = req.session;
      if (session.role === 'tenant_admin') {
        if (!session.tid) {
          throw new DomainError(
            'https://errors.kantyna.app/auth/no-tenant',
            'No tenant on session',
            403,
          );
        }
        const t = await app.db.query.tenants.findFirst({ where: eq(tenants.id, session.tid) });
        return { items: t ? [t] : [] };
      }
      const all = await app.db.select().from(tenants).orderBy(asc(tenants.slug));
      return { items: all };
    },
  );

  // User search within a tenant. Operator must supply ?tenant=, tenant_admin
  // is locked to their own tenant regardless of the query parameter.
  app.get(
    '/users',
    { preHandler: app.requireRole('operator', 'superadmin', 'tenant_admin') },
    async (req) => {
      const q = UserQuery.parse(req.query);
      const session = req.session;

      let tenantId: string | null = null;
      if (session.role === 'tenant_admin') {
        if (!session.tid) {
          throw new DomainError('https://errors.kantyna.app/auth/no-tenant', 'No tenant', 403);
        }
        tenantId = session.tid;
      } else if (q.tenant) {
        const t = await app.db.query.tenants.findFirst({ where: eq(tenants.slug, q.tenant) });
        if (!t) {
          throw new DomainError('https://errors.kantyna.app/not-found', 'Tenant not found', 404);
        }
        tenantId = t.id;
      } else {
        throw new DomainError(
          'https://errors.kantyna.app/validation',
          'Missing tenant',
          400,
          'Operators must specify ?tenant=<slug>.',
        );
      }

      const search = q.q ? `%${q.q.toLowerCase()}%` : null;
      const conditions = [
        eq(users.tenantId, tenantId),
        search ? or(ilike(users.email, search), ilike(users.name, search)) : undefined,
      ].filter((c): c is NonNullable<typeof c> => c !== undefined);

      // User table is RLS-protected — withTenantCtx sets the role context so
      // the policy allows the read (operator/superadmin bypass, tenant_admin
      // gets their own tenant via the tenant_id condition).
      const rows = await app.withTenantCtx(req, (tx) =>
        tx
          .select({
            id: users.id,
            email: users.email,
            name: users.name,
            role: users.role,
            active: users.active,
          })
          .from(users)
          .where(and(...conditions))
          .orderBy(asc(users.name))
          .limit(q.limit),
      );
      return { items: rows };
    },
  );
};
