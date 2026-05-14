import fp from 'fastify-plugin';
import rateLimit from '@fastify/rate-limit';
import { Redis } from 'ioredis';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Env } from '../env.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** Tighter limit factory — apply via `{ config: { rateLimit: app.tightRateLimit() } }`. */
    tightRateLimit: (max: number, timeWindow?: string) => { max: number; timeWindow: string };
  }
}

export interface RateLimitPluginOptions {
  env: Env;
}

/**
 * Two-tier rate limiting:
 *  - GLOBAL: 200 req/min/IP across the API. Catches misbehaving clients.
 *  - PER-ROUTE TIGHT: routes opt in with `{ config: { rateLimit: { max, timeWindow } } }`.
 *    Used on /auth/* to slow brute-force.
 *
 * Storage:
 *  - Redis when REDIS_URL is set (shared across API instances)
 *  - In-memory otherwise (fine for single-process dev)
 *
 * Health + docs endpoints opt out so they remain probe-friendly.
 */
export const rateLimitPlugin = fp<RateLimitPluginOptions>(
  async (app: FastifyInstance, opts) => {
    const { env } = opts;
    const redis = env.REDIS_URL
      ? new Redis(env.REDIS_URL, {
          // Required by @fastify/rate-limit's connection check.
          enableOfflineQueue: false,
          maxRetriesPerRequest: 1,
        })
      : undefined;

    await app.register(rateLimit, {
      global: true,
      max: 200,
      timeWindow: '1 minute',
      ...(redis ? { redis } : {}),
      // Treat the JWT subject as the key when present so two diners behind the
      // same NAT don't compete. Fall back to IP otherwise.
      keyGenerator: (req: FastifyRequest) => {
        const sub = req.session?.sub;
        return sub ? `u:${sub}` : `ip:${req.ip}`;
      },
      // Skip health + docs.
      skipOnError: false,
      allowList: (req) => {
        const u = req.url ?? '';
        return (
          u === '/health' ||
          u === '/health/live' ||
          u === '/api/v1/openapi.json' ||
          u === '/api/v1/docs'
        );
      },
      // Emit a Problem Details body consistent with our other 4xx responses.
      errorResponseBuilder: (_req, ctx) => ({
        type: 'https://errors.kantyna.app/rate-limited',
        title: 'Too many requests',
        status: 429,
        detail: `Try again in ${Math.ceil(ctx.ttl / 1000)}s.`,
        retryAfterSeconds: Math.ceil(ctx.ttl / 1000),
      }),
    });

    app.decorate('tightRateLimit', (max: number, timeWindow = '1 minute') => ({
      max,
      timeWindow,
    }));

    if (redis) {
      app.addHook('onClose', async () => {
        await redis.quit();
      });
    }
  },
  { name: 'rate-limit-plugin' },
);
