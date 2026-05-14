import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { createMenuDay, listMenuDays, publishMenuDay } from './service.js';

const ItemBody = z.object({
  dishId: z.string().uuid(),
  priceCents: z.number().int().min(0).max(1_000_000),
  capacity: z.number().int().min(1).max(10_000).nullable().optional(),
  position: z.number().int().min(0).max(1000).optional(),
});

const CreateBody = z.object({
  tenant: z.string().min(1).max(64),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD'),
  cutoffAt: z.string().datetime({ offset: true }),
  holidayReason: z.string().max(200).nullable().optional(),
  items: z.array(ItemBody).max(50).default([]),
});

const ListQuery = z.object({
  tenant: z.string().min(1).max(64).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  publishedOnly: z
    .union([z.literal('true'), z.literal('false')])
    .transform((v) => v === 'true')
    .optional(),
});

const IdParams = z.object({ id: z.string().uuid() });

export const menusAdminRoutes: FastifyPluginAsync = async (app) => {
  app.post('/menu-days', { preHandler: app.requireRole('operator', 'superadmin') }, async (req, reply) => {
    const body = CreateBody.parse(req.body);
    const day = await app.withTenantCtx(req, (tx) =>
      createMenuDay(tx, {
        tenantSlug: body.tenant,
        date: body.date,
        cutoffAt: new Date(body.cutoffAt),
        holidayReason: body.holidayReason ?? null,
        items: body.items,
      }),
    );
    reply.code(201).send(day);
  });

  app.get('/menu-days', { preHandler: app.requireRole('operator', 'superadmin') }, async (req) => {
    const q = ListQuery.parse(req.query);
    const days = await app.withTenantCtx(req, (tx) =>
      listMenuDays(tx, {
        tenantSlug: q.tenant,
        from: q.from,
        to: q.to,
        publishedOnly: q.publishedOnly,
      }),
    );
    return { items: days };
  });

  app.post(
    '/menu-days/:id/publish',
    { preHandler: app.requireRole('operator', 'superadmin') },
    async (req) => {
      const { id } = IdParams.parse(req.params);
      const day = await app.withTenantCtx(req, (tx) => publishMenuDay(tx, id));
      await app.audit(req, {
        action: 'menu_day.publish',
        tenantId: day.tenantId,
        entity: 'menu_day',
        entityId: day.id,
        payload: { date: day.date, items: day.items.length },
      });
      return day;
    },
  );
};
