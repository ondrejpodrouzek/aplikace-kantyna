import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import sensible from '@fastify/sensible';
import { sql } from 'drizzle-orm';
import type { Env } from './env.js';
import { registerErrorHandler } from './plugins/error-handler.js';
import { dbPlugin } from './plugins/db.js';
import { authPlugin } from './plugins/auth.js';
import { tenantCtxPlugin } from './plugins/tenant-ctx.js';
import { mailerPlugin } from './plugins/mailer.js';
import { queuePlugin } from './plugins/queue.js';
import { auditPlugin } from './plugins/audit.js';
import { rateLimitPlugin } from './plugins/rate-limit.js';
import { authRoutes } from './modules/auth/routes.js';
import { meRoutes } from './modules/me/routes.js';
import { dishesAdminRoutes } from './modules/dishes/routes.js';
import { menusAdminRoutes } from './modules/menus/admin-routes.js';
import { menusDinerRoutes } from './modules/menus/diner-routes.js';
import { ordersRoutes } from './modules/orders/routes.js';
import { creditsDinerRoutes } from './modules/credits/diner-routes.js';
import { creditsAdminRoutes } from './modules/credits/admin-routes.js';
import { reportsAdminRoutes } from './modules/reports/routes.js';
import { auditAdminRoutes } from './modules/audit/routes.js';
import { adminLookupRoutes } from './modules/admin/lookup-routes.js';
import { docsRoutes } from './modules/docs/routes.js';

export async function buildServer(env: Env): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      env.NODE_ENV === 'development'
        ? {
            level: env.LOG_LEVEL,
            transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss.l', ignore: 'pid,hostname' } },
          }
        : { level: env.LOG_LEVEL },
    disableRequestLogging: false,
    ajv: { customOptions: { removeAdditional: 'all', coerceTypes: true } },
  });

  registerErrorHandler(app);

  await app.register(cookie);
  await app.register(cors, { origin: true, credentials: true });
  await app.register(sensible);
  await app.register(rateLimitPlugin, { env });
  await app.register(dbPlugin, { databaseUrl: env.DATABASE_URL });
  await app.register(authPlugin, {
    accessSecret: env.JWT_ACCESS_SECRET,
    refreshSecret: env.JWT_REFRESH_SECRET,
    accessTtl: env.JWT_ACCESS_TTL,
    refreshTtl: env.JWT_REFRESH_TTL,
  });
  await app.register(tenantCtxPlugin);
  await app.register(auditPlugin);
  await app.register(mailerPlugin, { env });
  await app.register(queuePlugin, { env });

  // Liveness: always 200 once the process is running. K8s uses this to know
  // when to restart a hung process — deliberately does NOT touch dependencies.
  app.get('/health/live', async () => ({ status: 'ok' }));

  // Readiness: 200 only when every dependency we need is reachable. Returns
  // 503 with a per-check breakdown so a load balancer drains traffic during
  // a partial outage instead of routing into a broken instance.
  app.get('/health', async (_req, reply) => {
    const checks: Record<string, { ok: boolean; error?: string; latencyMs?: number }> = {};
    let overall = true;

    const dbStart = Date.now();
    try {
      await app.db.execute(sql`select 1`);
      checks.db = { ok: true, latencyMs: Date.now() - dbStart };
    } catch (err) {
      overall = false;
      checks.db = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    if (env.REDIS_URL) {
      const redisStart = Date.now();
      try {
        if (app.queues) {
          const client = await app.queues.cookingList.client;
          await client.ping();
          checks.redis = { ok: true, latencyMs: Date.now() - redisStart };
        } else {
          checks.redis = { ok: false, error: 'queues not initialised' };
          overall = false;
        }
      } catch (err) {
        overall = false;
        checks.redis = { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }

    reply.code(overall ? 200 : 503).send({ status: overall ? 'ok' : 'degraded', checks });
  });

  await app.register(
    async (api) => {
      await api.register(docsRoutes);
      await api.register(authRoutes, { prefix: '/auth', env });
      await api.register(meRoutes);
      await api.register(menusDinerRoutes);
      await api.register(ordersRoutes);
      await api.register(creditsDinerRoutes);
      await api.register(
        async (admin) => {
          await admin.register(dishesAdminRoutes);
          await admin.register(menusAdminRoutes);
          await admin.register(creditsAdminRoutes);
          await admin.register(reportsAdminRoutes);
          await admin.register(auditAdminRoutes);
          await admin.register(adminLookupRoutes);
        },
        { prefix: '/admin' },
      );
    },
    { prefix: '/api/v1' },
  );

  return app;
}
