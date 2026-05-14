import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { DomainError } from '../../plugins/error-handler.js';
import { withIdempotency } from '../common/idempotency.js';
import {
  cancelOrderForUser,
  getOrderForUser,
  listOrdersForUser,
  placeOrder,
  type OrderView,
} from './service.js';

const LineBody = z.object({
  menuItemId: z.string().uuid(),
  qty: z.number().int().min(1).max(20).default(1),
});

const PlaceBody = z.object({
  lines: z.array(LineBody).min(1).max(20),
});

const IdParams = z.object({ id: z.string().uuid() });

const ListQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

function noTenant(): DomainError {
  return new DomainError(
    'https://errors.kantyna.app/auth/no-tenant',
    'No tenant on session',
    403,
    'Only tenant-scoped users can place orders.',
  );
}

export const ordersRoutes: FastifyPluginAsync = async (app) => {
  app.post('/orders', { preHandler: app.requireRole('diner') }, async (req, reply) => {
    const tenantId = req.session.tid;
    const userId = req.session.sub;
    if (!tenantId) throw noTenant();

    const body = PlaceBody.parse(req.body);
    const idempotencyKey = (req.headers['idempotency-key'] ?? '').toString().trim() || undefined;

    const result = await withIdempotency<OrderView>(
      app.db,
      userId,
      idempotencyKey,
      { tenantId, userId, lines: body.lines },
      async () => {
        const order = await app.withTenantCtx(req, (tx) =>
          placeOrder(tx, { tenantId, userId, lines: body.lines }),
        );
        return { status: 201, body: order };
      },
    );

    if (!result.reused) {
      await app.audit(req, {
        action: 'order.place',
        entity: 'order',
        entityId: result.body.id,
        payload: { totalCents: result.body.totalCents, lineCount: result.body.lines.length },
      });
    }

    // Fire-and-forget confirmation email. Stable jobId ensures replay-safe
    // enqueue if the same order somehow lands here twice.
    if (app.queues && !result.reused) {
      try {
        await app.queues.orderConfirmation.add(
          'send',
          { orderId: result.body.id },
          { jobId: `order-conf-${result.body.id}`, removeOnComplete: { age: 7 * 24 * 60 * 60, count: 200 } },
        );
      } catch (err) {
        req.log.warn({ err, orderId: result.body.id }, 'failed to enqueue order confirmation');
      }
    }

    reply.code(result.status).send(result.body);
  });

  app.get('/orders', { preHandler: app.requireRole('diner') }, async (req) => {
    const q = ListQuery.parse(req.query);
    const items = await app.withTenantCtx(req, (tx) =>
      listOrdersForUser(tx, req.session.sub, { from: q.from, to: q.to }),
    );
    return { items };
  });

  app.get('/orders/:id', { preHandler: app.requireRole('diner') }, async (req) => {
    const { id } = IdParams.parse(req.params);
    return app.withTenantCtx(req, (tx) => getOrderForUser(tx, id, req.session.sub));
  });

  app.delete('/orders/:id', { preHandler: app.requireRole('diner') }, async (req) => {
    const { id } = IdParams.parse(req.params);
    const { order, cancelledNow } = await app.withTenantCtx(req, (tx) =>
      cancelOrderForUser(tx, id, req.session.sub),
    );
    if (cancelledNow) {
      await app.audit(req, {
        action: 'order.cancel',
        entity: 'order',
        entityId: id,
        payload: { totalCents: order.totalCents },
      });
    }
    return order;
  });
};
