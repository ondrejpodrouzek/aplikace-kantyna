import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../../src/server.js';
import { createDb } from '../../src/db/client.js';
import { tenants, users } from '../../src/db/schema.js';
import { hashPassword } from '../../src/modules/auth/password.js';
import { asSuperadmin, resetSchema, testEnv } from './helpers.js';

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
const describeIf = TEST_DB_URL ? describe : describe.skip;

describeIf('rate limiting on /auth/* + global passthrough', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    const env = testEnv(TEST_DB_URL!);
    const { db, pool } = createDb(env.DATABASE_URL);
    await resetSchema(db);
    const passwordHash = await hashPassword('password123');
    await asSuperadmin(db, async (tx) => {
      const [alfa] = await tx
        .insert(tenants)
        .values([{ slug: 'alfa', name: 'Alfa s.r.o.' }])
        .returning();
      await tx.insert(users).values({
        tenantId: alfa!.id,
        email: 'diner@alfa.test',
        name: 'Diner',
        role: 'diner',
        passwordHash,
      });
    });
    await pool.end();

    app = await buildServer(env);
    await app.ready();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('returns 429 after 5 login attempts in the window', async () => {
    // First 5 attempts with wrong creds: rate limiter passes through, login
    // returns 401. From the 6th onward the limiter intervenes with 429.
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { tenant: 'alfa', email: 'diner@alfa.test', password: 'wrong-password' },
      });
      statuses.push(res.statusCode);
    }
    const blocked = statuses.filter((s) => s === 429);
    expect(blocked.length).toBeGreaterThanOrEqual(3); // 8 - 5 = 3 expected 429s
    // The 429 body must be Problem Details with a retryAfterSeconds hint.
    const last = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { tenant: 'alfa', email: 'diner@alfa.test', password: 'wrong-password' },
    });
    expect(last.statusCode).toBe(429);
    const body = last.json() as { type: string; retryAfterSeconds: number };
    expect(body.type).toContain('rate-limited');
    expect(body.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('health endpoints are never rate-limited', async () => {
    // Hit /health/live many times in a row — should always be 200.
    const all = await Promise.all(
      Array.from({ length: 50 }).map(() => app.inject({ method: 'GET', url: '/health/live' })),
    );
    expect(all.every((r) => r.statusCode === 200)).toBe(true);
  });

  it('openapi.json + docs are not rate-limited', async () => {
    const all = await Promise.all(
      Array.from({ length: 30 }).map(() =>
        app.inject({ method: 'GET', url: '/api/v1/openapi.json' }),
      ),
    );
    expect(all.every((r) => r.statusCode === 200)).toBe(true);
  });
});
