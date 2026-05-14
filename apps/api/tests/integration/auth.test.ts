import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../../src/server.js';
import { createDb } from '../../src/db/client.js';
import { tenants, users } from '../../src/db/schema.js';
import { hashPassword } from '../../src/modules/auth/password.js';
import { asSuperadmin, resetSchema, testEnv } from './helpers.js';

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
const describeIf = TEST_DB_URL ? describe : describe.skip;

describeIf('auth integration: login → /me', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    const env = testEnv(TEST_DB_URL!);

    const { db, pool } = createDb(env.DATABASE_URL);
    await resetSchema(db);
    const passwordHash = await hashPassword('password123');
    await asSuperadmin(db, async (tx) => {
      const [t] = await tx.insert(tenants).values({ slug: 'alfa', name: 'Alfa s.r.o.' }).returning();
      await tx.insert(users).values({
        tenantId: t!.id,
        email: 'diner@alfa.test',
        name: 'Anna',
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

  it('rejects /me without a token', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/me' });
    expect(res.statusCode).toBe(401);
  });

  it('logs in, returns access + refresh, /me echoes the user', async () => {
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { tenant: 'alfa', email: 'diner@alfa.test', password: 'password123' },
    });
    expect(login.statusCode).toBe(200);
    const body = login.json() as {
      accessToken: string;
      refreshToken: string;
      user: { role: string; tenantId: string | null };
    };
    expect(body.accessToken).toBeTruthy();
    expect(body.refreshToken).toBeTruthy();
    expect(body.user.role).toBe('diner');

    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { authorization: `Bearer ${body.accessToken}` },
    });
    expect(me.statusCode).toBe(200);
    const meBody = me.json() as { email: string; tenant: { slug: string } | null };
    expect(meBody.email).toBe('diner@alfa.test');
    expect(meBody.tenant?.slug).toBe('alfa');
  });

  it('rejects wrong password with 401 and a problem+json body', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { tenant: 'alfa', email: 'diner@alfa.test', password: 'nope-nope' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.headers['content-type']).toContain('application/problem+json');
  });
});
