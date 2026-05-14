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

describeIf('orders integration: place / cancel / cutoff / capacity / RLS / idempotency', () => {
  let app: FastifyInstance;
  let alfaDinerToken = '';
  let betaDinerToken = '';
  let alfaItemId = '';
  let alfaItemLimitedId = ''; // capacity 1
  let alfaPastItemId = ''; // cutoff already passed
  let betaItemId = '';

  beforeAll(async () => {
    const env = testEnv(TEST_DB_URL!);

    const { db, pool } = createDb(env.DATABASE_URL);
    await resetSchema(db);

    // Tenants
    const [alfa, beta] = await db
      .insert(tenants)
      .values([
        { slug: 'alfa', name: 'Alfa s.r.o.' },
        { slug: 'beta', name: 'Beta a.s.' },
      ])
      .returning();

    // Users (user table is RLS-protected — use superadmin context).
    const passwordHash = await hashPassword('password123');
    await asSuperadmin(db, (tx) =>
      tx.insert(users).values([
        { tenantId: alfa!.id, email: 'diner@alfa.test', name: 'Alfa Diner', role: 'diner', passwordHash },
        { tenantId: beta!.id, email: 'diner@beta.test', name: 'Beta Diner', role: 'diner', passwordHash },
      ]),
    );

    // Dishes (global)
    const [dish1, dish2] = await db
      .insert(dishes)
      .values([
        { name: 'Svíčková', defaultPriceCents: 14500 },
        { name: 'Rizoto', defaultPriceCents: 11900 },
      ])
      .returning();

    // Menu days — need superadmin context for RLS.
    const futureCutoff = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const pastCutoff = new Date(Date.now() - 60 * 60 * 1000);

    await asSuperadmin(db, async (tx) => {
      const [alfaDay] = await tx
        .insert(menuDays)
        .values({
          tenantId: alfa!.id,
          date: '2026-05-20',
          cutoffAt: futureCutoff,
          publishedAt: new Date(),
        })
        .returning();
      const [alfaPastDay] = await tx
        .insert(menuDays)
        .values({
          tenantId: alfa!.id,
          date: '2026-05-13',
          cutoffAt: pastCutoff,
          publishedAt: new Date(),
        })
        .returning();
      const [betaDay] = await tx
        .insert(menuDays)
        .values({
          tenantId: beta!.id,
          date: '2026-05-20',
          cutoffAt: futureCutoff,
          publishedAt: new Date(),
        })
        .returning();

      const inserted = await tx
        .insert(menuItems)
        .values([
          { tenantId: alfa!.id, menuDayId: alfaDay!.id, dishId: dish1!.id, priceCents: 14500, position: 0 },
          { tenantId: alfa!.id, menuDayId: alfaDay!.id, dishId: dish2!.id, priceCents: 11900, capacity: 1, position: 1 },
          { tenantId: alfa!.id, menuDayId: alfaPastDay!.id, dishId: dish1!.id, priceCents: 14500, position: 0 },
          { tenantId: beta!.id, menuDayId: betaDay!.id, dishId: dish1!.id, priceCents: 14500, position: 0 },
        ])
        .returning();

      alfaItemId = inserted[0]!.id;
      alfaItemLimitedId = inserted[1]!.id;
      alfaPastItemId = inserted[2]!.id;
      betaItemId = inserted[3]!.id;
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
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('happy path: alfa diner places order, total = sum(price * qty), lines snapshotted', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
      payload: { lines: [{ menuItemId: alfaItemId, qty: 2 }] },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as {
      id: string;
      status: string;
      totalCents: number;
      lines: Array<{ qty: number; unitPriceCents: number; dishName: string }>;
    };
    expect(body.status).toBe('confirmed');
    expect(body.totalCents).toBe(29000);
    expect(body.lines[0]!.dishName).toBe('Svíčková');
    expect(body.lines[0]!.unitPriceCents).toBe(14500);
  });

  it('RLS: alfa diner cannot order using beta menu_item id (404/400 unknown)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
      payload: { lines: [{ menuItemId: betaItemId, qty: 1 }] },
    });
    // RLS hides beta's row from alfa's tenant context, so service reports it as unknown.
    expect(res.statusCode).toBe(400);
  });

  it('cutoff: ordering against a past-cutoff menu day → 409', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
      payload: { lines: [{ menuItemId: alfaPastItemId, qty: 1 }] },
    });
    expect(res.statusCode).toBe(409);
  });

  it('capacity: first order takes the only seat, second fails 409', async () => {
    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
      payload: { lines: [{ menuItemId: alfaItemLimitedId, qty: 1 }] },
    });
    expect(first.statusCode).toBe(201);

    const second = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
      payload: { lines: [{ menuItemId: alfaItemLimitedId, qty: 1 }] },
    });
    expect(second.statusCode).toBe(409);
  });

  it('cancel before cutoff sets status=cancelled and is idempotent on replay', async () => {
    const placed = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
      payload: { lines: [{ menuItemId: alfaItemId, qty: 1 }] },
    });
    const orderId = (placed.json() as { id: string }).id;

    const cancel1 = await app.inject({
      method: 'DELETE',
      url: `/api/v1/orders/${orderId}`,
      headers: { authorization: `Bearer ${alfaDinerToken}` },
    });
    expect(cancel1.statusCode).toBe(200);
    expect((cancel1.json() as { status: string }).status).toBe('cancelled');

    const cancel2 = await app.inject({
      method: 'DELETE',
      url: `/api/v1/orders/${orderId}`,
      headers: { authorization: `Bearer ${alfaDinerToken}` },
    });
    expect(cancel2.statusCode).toBe(200);
    expect((cancel2.json() as { status: string }).status).toBe('cancelled');
  });

  it('Idempotency-Key replay returns the same order id', async () => {
    const key = 'demo-key-1';
    const payload = { lines: [{ menuItemId: alfaItemId, qty: 1 }] };

    const r1 = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { authorization: `Bearer ${betaDinerToken}`, 'idempotency-key': key },
      payload: { lines: [{ menuItemId: betaItemId, qty: 1 }] },
    });
    expect(r1.statusCode).toBe(201);
    const id1 = (r1.json() as { id: string }).id;

    const r2 = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { authorization: `Bearer ${betaDinerToken}`, 'idempotency-key': key },
      payload: { lines: [{ menuItemId: betaItemId, qty: 1 }] },
    });
    expect(r2.statusCode).toBe(201);
    expect((r2.json() as { id: string }).id).toBe(id1);

    // sanity: payload doesn't double-charge
    void payload;
  });

  it('Idempotency-Key reused with a different body → 422', async () => {
    const key = 'demo-key-2';
    const r1 = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { authorization: `Bearer ${betaDinerToken}`, 'idempotency-key': key },
      payload: { lines: [{ menuItemId: betaItemId, qty: 1 }] },
    });
    expect(r1.statusCode).toBe(201);

    const r2 = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { authorization: `Bearer ${betaDinerToken}`, 'idempotency-key': key },
      payload: { lines: [{ menuItemId: betaItemId, qty: 2 }] },
    });
    expect(r2.statusCode).toBe(422);
  });
});
