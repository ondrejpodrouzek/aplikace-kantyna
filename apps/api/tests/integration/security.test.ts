import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../../src/server.js';
import { createDb, type DbClient } from '../../src/db/client.js';
import { tenants, users } from '../../src/db/schema.js';
import { hashPassword } from '../../src/modules/auth/password.js';
import { asSuperadmin, resetSchema, testEnv } from './helpers.js';

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
const describeIf = TEST_DB_URL ? describe : describe.skip;

type LoginRes = { accessToken: string; refreshToken: string };

async function loginAs(
  app: FastifyInstance,
  payload: { tenant?: string; email: string; password: string },
): Promise<LoginRes> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload,
  });
  return res.json() as LoginRes;
}

describeIf('security: refresh rotation + audit log', () => {
  let app: FastifyInstance;
  let db: DbClient;
  let operatorToken = '';
  let dinerId = '';

  beforeAll(async () => {
    const env = testEnv(TEST_DB_URL!);
    db = createDb(env.DATABASE_URL).db;
    app = await buildServer(env);
    await app.ready();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  beforeAll(async () => {
    await resetSchema(db);
    const [alfa] = await db
      .insert(tenants)
      .values([{ slug: 'alfa', name: 'Alfa s.r.o.' }])
      .returning();
    const passwordHash = await hashPassword('password123');
    const inserted = await asSuperadmin(db, (tx) =>
      tx
        .insert(users)
        .values([
          { tenantId: alfa!.id, email: 'diner@alfa.test', name: 'Diner', role: 'diner', passwordHash },
          { tenantId: null, email: 'op@kantyna.test', name: 'Operator', role: 'operator', passwordHash },
        ])
        .returning(),
    );
    dinerId = inserted.find((u) => u.email === 'diner@alfa.test')!.id;

    const op = await loginAs(app, { email: 'op@kantyna.test', password: 'password123' });
    operatorToken = op.accessToken;
  });

  it('login + refresh rotates the token; old refresh becomes invalid', async () => {
    const login = await loginAs(app, { tenant: 'alfa', email: 'diner@alfa.test', password: 'password123' });

    const r1 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: login.refreshToken },
    });
    expect(r1.statusCode).toBe(200);
    const next = r1.json() as LoginRes;
    expect(next.refreshToken).not.toBe(login.refreshToken);
    expect(next.accessToken).toBeTruthy();
  });

  it('replaying a used refresh token revokes the family — subsequent attempts 401', async () => {
    const login = await loginAs(app, { tenant: 'alfa', email: 'diner@alfa.test', password: 'password123' });

    // First rotation: succeeds.
    const r1 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: login.refreshToken },
    });
    expect(r1.statusCode).toBe(200);
    const rotated = r1.json() as LoginRes;

    // Replay the ORIGINAL (already-used) token → reuse detected.
    const replay = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: login.refreshToken },
    });
    expect(replay.statusCode).toBe(401);

    // The rotated token, which was previously valid, is now revoked too.
    const afterFamilyRevoke = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: rotated.refreshToken },
    });
    expect(afterFamilyRevoke.statusCode).toBe(401);
  });

  it('audit log captures login, login_failed, refresh_reuse_detected', async () => {
    await loginAs(app, { tenant: 'alfa', email: 'diner@alfa.test', password: 'password123' });

    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { tenant: 'alfa', email: 'diner@alfa.test', password: 'WRONG' },
    });

    // operator can list audit log filtered by tenant
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/audit-log?tenant=alfa',
      headers: { authorization: `Bearer ${operatorToken}` },
    });
    expect(res.statusCode).toBe(200);
    const items = (res.json() as { items: Array<{ action: string }> }).items;
    const actions = items.map((i) => i.action);
    expect(actions).toContain('auth.login');
    expect(actions).toContain('auth.login_failed');
    expect(actions).toContain('auth.refresh_reuse_detected'); // from previous test
  });

  it('operator topup writes an audit entry referencing the user + ledger row', async () => {
    const before = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/audit-log?action=topup',
      headers: { authorization: `Bearer ${operatorToken}` },
    });
    const beforeCount = (before.json() as { items: unknown[] }).items.length;

    const top = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/topups',
      headers: { authorization: `Bearer ${operatorToken}` },
      payload: { userId: dinerId, amountCents: 12345, note: 'audit-test' },
    });
    expect(top.statusCode).toBe(201);
    const topId = (top.json() as { id: string }).id;

    const after = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/audit-log?action=topup',
      headers: { authorization: `Bearer ${operatorToken}` },
    });
    const items = (after.json() as {
      items: Array<{ action: string; entityId: string; payload: { amountCents: number; ledgerId: string } | null }>;
    }).items;
    expect(items.length).toBeGreaterThan(beforeCount);
    const topupEntry = items.find((i) => i.entityId === dinerId && i.payload?.ledgerId === topId);
    expect(topupEntry).toBeDefined();
    expect(topupEntry!.payload!.amountCents).toBe(12345);
  });

  it('Idempotency-Key replay on topup does NOT duplicate the audit row', async () => {
    const key = 'audit-idem-1';
    const payload = { userId: dinerId, amountCents: 5555, note: 'idem' };

    await app.inject({
      method: 'POST',
      url: '/api/v1/admin/topups',
      headers: { authorization: `Bearer ${operatorToken}`, 'idempotency-key': key },
      payload,
    });
    await app.inject({
      method: 'POST',
      url: '/api/v1/admin/topups',
      headers: { authorization: `Bearer ${operatorToken}`, 'idempotency-key': key },
      payload,
    });

    const log = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/audit-log?action=topup',
      headers: { authorization: `Bearer ${operatorToken}` },
    });
    const items = (log.json() as {
      items: Array<{ payload: { amountCents: number } | null }>;
    }).items;
    const matching = items.filter((i) => i.payload?.amountCents === 5555);
    expect(matching).toHaveLength(1);
  });
});
