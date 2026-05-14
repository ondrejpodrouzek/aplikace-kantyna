import type { FastifyPluginAsync } from 'fastify';
import { asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { dishes } from '../../db/schema.js';
import { DomainError } from '../../plugins/error-handler.js';

const CreateDishBody = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(2000).nullable().optional(),
  allergens: z.array(z.string().min(1).max(50)).default([]),
  nutrition: z.record(z.unknown()).nullable().optional(),
  defaultPriceCents: z.number().int().min(0).max(1_000_000),
  active: z.boolean().default(true),
});

const ListQuery = z.object({
  active: z
    .union([z.literal('true'), z.literal('false')])
    .transform((v) => v === 'true')
    .optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export const dishesAdminRoutes: FastifyPluginAsync = async (app) => {
  app.post('/dishes', { preHandler: app.requireRole('operator', 'superadmin') }, async (req, reply) => {
    const body = CreateDishBody.parse(req.body);
    const [created] = await app.db
      .insert(dishes)
      .values({
        name: body.name,
        description: body.description ?? null,
        allergens: body.allergens,
        nutrition: body.nutrition ?? null,
        defaultPriceCents: body.defaultPriceCents,
        active: body.active,
      })
      .returning();
    if (!created) {
      throw new DomainError('https://errors.kantyna.app/internal', 'Insert failed', 500);
    }
    reply.code(201).send(created);
  });

  app.get('/dishes', { preHandler: app.requireRole('operator', 'superadmin') }, async (req) => {
    const q = ListQuery.parse(req.query);
    const rows = await app.db
      .select()
      .from(dishes)
      .where(q.active === undefined ? undefined : eq(dishes.active, q.active))
      .orderBy(asc(dishes.name), desc(dishes.createdAt))
      .limit(q.limit);
    return { items: rows };
  });
};
