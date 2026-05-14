import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { DomainError } from '../../plugins/error-handler.js';
import { listMenuDays } from './service.js';

const ListQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const DateParams = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD'),
});

function noTenant(): DomainError {
  return new DomainError(
    'https://errors.kantyna.app/auth/no-tenant',
    'No tenant on session',
    403,
    'This endpoint is for tenant-scoped users.',
  );
}

export const menusDinerRoutes: FastifyPluginAsync = async (app) => {
  app.get('/menu-days', { preHandler: app.requireRole('diner', 'tenant_admin') }, async (req) => {
    const q = ListQuery.parse(req.query);
    const tenantId = req.session.tid;
    if (!tenantId) throw noTenant();
    const days = await app.withTenantCtx(req, (tx) =>
      listMenuDays(tx, {
        tenantId,
        from: q.from,
        to: q.to,
        publishedOnly: true,
      }),
    );
    return { items: days };
  });

  app.get('/menu-days/:date', { preHandler: app.requireRole('diner', 'tenant_admin') }, async (req) => {
    const { date } = DateParams.parse(req.params);
    const tenantId = req.session.tid;
    if (!tenantId) throw noTenant();
    const days = await app.withTenantCtx(req, (tx) =>
      listMenuDays(tx, {
        tenantId,
        from: date,
        to: date,
        publishedOnly: true,
      }),
    );
    const day = days[0];
    if (!day) {
      throw new DomainError(
        'https://errors.kantyna.app/not-found',
        'No menu for this date',
        404,
        `No published menu for ${date}.`,
      );
    }
    return day;
  });
};
