import type { FastifyPluginAsync } from 'fastify';
import { eq } from 'drizzle-orm';
import { tenants, users } from '../../db/schema.js';
import { DomainError } from '../../plugins/error-handler.js';

export const meRoutes: FastifyPluginAsync = async (app) => {
  app.get('/me', { preHandler: app.authenticate }, async (req) => {
    const session = req.session;
    // user table is RLS-protected — withTenantCtx sets app.tenant_id / app.role
    // from the JWT so the policy passes for the caller's own row (or via
    // operator/superadmin bypass for tenantless accounts).
    const data = await app.withTenantCtx(req, async (tx) => {
      const user = await tx.query.users.findFirst({ where: eq(users.id, session.sub) });
      if (!user) return null;
      let tenant: { id: string; slug: string; name: string } | null = null;
      if (user.tenantId) {
        const t = await tx.query.tenants.findFirst({ where: eq(tenants.id, user.tenantId) });
        if (t) tenant = { id: t.id, slug: t.slug, name: t.name };
      }
      return { user, tenant };
    });

    if (!data) {
      throw new DomainError(
        'https://errors.kantyna.app/auth/invalid-token',
        'User not found',
        401,
      );
    }

    return {
      id: data.user.id,
      email: data.user.email,
      name: data.user.name,
      role: data.user.role,
      tenant: data.tenant,
    };
  });
};
