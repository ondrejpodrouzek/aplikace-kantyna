import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { cookingList, invoicingReport } from './service.js';

const InvoicingQuery = z.object({
  tenant: z.string().min(1).max(64),
  month: z.string().regex(/^\d{4}-\d{2}$/, 'month must be YYYY-MM'),
});

const CookingListQuery = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD'),
});

export const reportsAdminRoutes: FastifyPluginAsync = async (app) => {
  app.get(
    '/reports/invoicing',
    { preHandler: app.requireRole('operator', 'superadmin') },
    async (req) => {
      const q = InvoicingQuery.parse(req.query);
      return app.withTenantCtx(req, (tx) => invoicingReport(tx, q.tenant, q.month));
    },
  );

  app.get(
    '/reports/cooking-list',
    { preHandler: app.requireRole('operator', 'superadmin') },
    async (req) => {
      const q = CookingListQuery.parse(req.query);
      return app.withTenantCtx(req, (tx) => cookingList(tx, q.date));
    },
  );
};
