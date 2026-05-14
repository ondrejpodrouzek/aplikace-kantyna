import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../../src/server.js';
import { createDb } from '../../src/db/client.js';
import {
  dishes,
  menuDays,
  menuItems,
  tenants,
  users,
} from '../../src/db/schema.js';
import { hashPassword } from '../../src/modules/auth/password.js';
import { asSuperadmin, resetSchema, testEnv } from './helpers.js';

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
const describeIf = TEST_DB_URL ? describe : describe.skip;

type LoginRes = { accessToken: string };

describeIf('credits & invoicing integration', () => {
  let app: FastifyInstance;
  let alfaDinerToken = '';
  let betaDinerToken = '';
  let operatorToken = '';
  let alfaDinerId = '';
  let betaDinerId = '';
  let alfaMenuItemId = '';
  let alfaItemPrice = 0;

  beforeAll(async () => {
    const env = testEnv(TEST_DB_URL!);

    const { db, pool } = createDb(env.DATABASE_URL);
    await resetSchema(db);

    const [alfa, beta] = await db
      .insert(tenants)
      .values([
        { slug: 'alfa', name: 'Alfa s.r.o.' },
        { slug: 'beta', name: 'Beta a.s.' },
      ])
      .returning();

    const passwordHash = await hashPassword('password123');
    const insertedUsers = await asSuperadmin(db, (tx) =>
      tx
        .insert(users)
        .values([
          { tenantId: alfa!.id, email: 'diner@alfa.test', name: 'Alfa Diner', role: 'diner', passwordHash },
          { tenantId: beta!.id, email: 'diner@beta.test', name: 'Beta Diner', role: 'diner', passwordHash },
          { tenantId: null, email: 'op@kantyna.test', name: 'Operator', role: 'operator', passwordHash },
        ])
        .returning(),
    );
    alfaDinerId = insertedUsers.find((u) => u.email === 'diner@alfa.test')!.id;
    betaDinerId = insertedUsers.find((u) => u.email === 'diner@beta.test')!.id;

    const [dish] = await db
      .insert(dishes)
      .values([{ name: 'Svíčková', defaultPriceCents: 14500 }])
      .returning();

    const future = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await asSuperadmin(db, async (tx) => {
      const [alfaDay] = await tx
        .insert(menuDays)
        .values({
          tenantId: alfa!.id,
          date: '2026-05-20',
          cutoffAt: future,
          publishedAt: new Date(),
        })
        .returning();
      const [item] = await tx
        .insert(menuItems)
        .values([
          { tenantId: alfa!.id, menuDayId: alfaDay!.id, dishId: dish!.id, priceCents: 14500, position: 0 },
        ])
        .returning();
      alfaMenuItemId = item!.id;
      alfaItemPrice = 14500;
    });

    await pool.end();

    app = await buildServer(env);
    await app.ready();

    const alfaLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { tenant: 'alfa', email: 'diner@alfa.test', password: 'password123' },
    });
    alfaDinerToken = (alfaLogin.json() as LoginRes).accessToken;

    const betaLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { tenant: 'beta', email: 'diner@beta.test', password: 'password123' },
    });
    betaDinerToken = (betaLogin.json() as LoginRes).accessToken;

    const opLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'op@kantyna.test', password: 'password123' },
    });
    operatorToken = (opLogin.json() as LoginRes).accessToken;
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('balance starts at 0 for a fresh user', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/credits/balance',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { balanceCents: number }).balanceCents).toBe(0);
  });

  it('rejects diner POSTing to /admin/topups (403)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/topups',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
      payload: { userId: alfaDinerId, amountCents: 50000 },
    });
    expect(res.statusCode).toBe(403);
  });

  it('operator tops up: balance increases, ledger entry recorded', async () => {
    const topup = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/topups',
      headers: { authorization: `Bearer ${operatorToken}` },
      payload: { userId: alfaDinerId, amountCents: 50000, note: 'Welcome bonus' },
    });
    expect(topup.statusCode).toBe(201);
    const entry = topup.json() as { deltaCents: number; balanceCents: number; reason: string };
    expect(entry.deltaCents).toBe(50000);
    expect(entry.balanceCents).toBe(50000);
    expect(entry.reason).toBe('topup');

    const balance = await app.inject({
      method: 'GET',
      url: '/api/v1/credits/balance',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
    });
    expect((balance.json() as { balanceCents: number }).balanceCents).toBe(50000);
  });

  it('placing an order debits the ledger', async () => {
    const order = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
      payload: { lines: [{ menuItemId: alfaMenuItemId, qty: 1 }] },
    });
    expect(order.statusCode).toBe(201);

    const balance = await app.inject({
      method: 'GET',
      url: '/api/v1/credits/balance',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
    });
    expect((balance.json() as { balanceCents: number }).balanceCents).toBe(50000 - alfaItemPrice);

    const ledger = await app.inject({
      method: 'GET',
      url: '/api/v1/credits/ledger',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
    });
    const items = (ledger.json() as { items: Array<{ reason: string; deltaCents: number }> }).items;
    // Most recent first: the order debit, then the topup.
    expect(items[0]!.reason).toBe('order');
    expect(items[0]!.deltaCents).toBe(-alfaItemPrice);
    expect(items[1]!.reason).toBe('topup');
  });

  it('cancelling an order refunds the ledger; balance returns to pre-order', async () => {
    const place = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
      payload: { lines: [{ menuItemId: alfaMenuItemId, qty: 1 }] },
    });
    const orderId = (place.json() as { id: string }).id;
    const balanceBeforeCancel = await app.inject({
      method: 'GET',
      url: '/api/v1/credits/balance',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
    });
    const balAfterOrder = (balanceBeforeCancel.json() as { balanceCents: number }).balanceCents;

    const cancel = await app.inject({
      method: 'DELETE',
      url: `/api/v1/orders/${orderId}`,
      headers: { authorization: `Bearer ${alfaDinerToken}` },
    });
    expect(cancel.statusCode).toBe(200);

    const balanceAfterCancel = await app.inject({
      method: 'GET',
      url: '/api/v1/credits/balance',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
    });
    expect((balanceAfterCancel.json() as { balanceCents: number }).balanceCents).toBe(balAfterOrder + alfaItemPrice);
  });

  it('operator adjustment with negative delta works', async () => {
    const balanceBefore = await app.inject({
      method: 'GET',
      url: '/api/v1/credits/balance',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
    });
    const before = (balanceBefore.json() as { balanceCents: number }).balanceCents;

    const adjust = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/credit-adjustments',
      headers: { authorization: `Bearer ${operatorToken}` },
      payload: { userId: alfaDinerId, deltaCents: -7500, note: 'Manuální korekce' },
    });
    expect(adjust.statusCode).toBe(201);
    expect((adjust.json() as { deltaCents: number; reason: string }).reason).toBe('adjust');

    const balanceAfter = await app.inject({
      method: 'GET',
      url: '/api/v1/credits/balance',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
    });
    expect((balanceAfter.json() as { balanceCents: number }).balanceCents).toBe(before - 7500);
  });

  it('topup is idempotent on Idempotency-Key replay', async () => {
    const key = 'topup-key-1';
    const payload = { userId: betaDinerId, amountCents: 25000, note: 'Replay test' };

    const r1 = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/topups',
      headers: { authorization: `Bearer ${operatorToken}`, 'idempotency-key': key },
      payload,
    });
    expect(r1.statusCode).toBe(201);
    const id1 = (r1.json() as { id: string }).id;

    const r2 = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/topups',
      headers: { authorization: `Bearer ${operatorToken}`, 'idempotency-key': key },
      payload,
    });
    expect(r2.statusCode).toBe(201);
    expect((r2.json() as { id: string }).id).toBe(id1);

    const balance = await app.inject({
      method: 'GET',
      url: '/api/v1/credits/balance',
      headers: { authorization: `Bearer ${betaDinerToken}` },
    });
    // Only one topup applied despite two POSTs.
    expect((balance.json() as { balanceCents: number }).balanceCents).toBe(25000);
  });

  it('invoicing report aggregates this month + excludes cancelled', async () => {
    // current month for the running test (server side)
    const now = new Date();
    const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;

    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/reports/invoicing?tenant=alfa&month=${month}`,
      headers: { authorization: `Bearer ${operatorToken}` },
    });
    expect(res.statusCode).toBe(200);

    const body = res.json() as {
      tenant: { slug: string };
      users: Array<{ userId: string; orderCount: number; totalCents: number }>;
      totals: { orderCount: number; totalCents: number };
    };
    expect(body.tenant.slug).toBe('alfa');
    // alfa diner placed two confirmed orders this month (one cancelled, doesn't count)
    const alfaRow = body.users.find((u) => u.userId === alfaDinerId);
    expect(alfaRow).toBeDefined();
    expect(alfaRow!.orderCount).toBe(1); // first confirmed only; second was cancelled
    expect(alfaRow!.totalCents).toBe(alfaItemPrice);
    expect(body.totals.totalCents).toBe(alfaItemPrice);
  });

  it('rejects unknown user for topup (404)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/topups',
      headers: { authorization: `Bearer ${operatorToken}` },
      payload: { userId: '00000000-0000-7000-8000-000000000000', amountCents: 1000 },
    });
    expect(res.statusCode).toBe(404);
  });

  it('rejects topup for tenantless user (operator account, 400)', async () => {
    // operator user has no tenant — ledger is per-tenant, so this must fail.
    // We need the operator's user id; fetch via /me.
    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { authorization: `Bearer ${operatorToken}` },
    });
    const opUserId = (me.json() as { id: string }).id;

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/topups',
      headers: { authorization: `Bearer ${operatorToken}` },
      payload: { userId: opUserId, amountCents: 1000 },
    });
    expect(res.statusCode).toBe(400);
  });
});
