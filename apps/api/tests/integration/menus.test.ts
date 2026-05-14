import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../../src/server.js';
import { createDb } from '../../src/db/client.js';
import { tenants, users } from '../../src/db/schema.js';
import { hashPassword } from '../../src/modules/auth/password.js';
import { asSuperadmin, resetSchema, testEnv } from './helpers.js';

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
const describeIf = TEST_DB_URL ? describe : describe.skip;

type LoginRes = { accessToken: string };

describeIf('menus integration: operator plans week, diner sees published only', () => {
  let app: FastifyInstance;
  let operatorToken = '';
  let dinerToken = '';
  let dishId = '';

  beforeAll(async () => {
    const env = testEnv(TEST_DB_URL!);

    const { db, pool } = createDb(env.DATABASE_URL);
    await resetSchema(db);

    const passwordHash = await hashPassword('password123');
    const tenant = await asSuperadmin(db, async (tx) => {
      const [row] = await tx.insert(tenants).values({ slug: 'alfa', name: 'Alfa s.r.o.' }).returning();
      await tx.insert(users).values([
        { tenantId: row!.id, email: 'diner@alfa.test', name: 'Diner', role: 'diner', passwordHash },
        { tenantId: null, email: 'op@kantyna.test', name: 'Operator', role: 'operator', passwordHash },
      ]);
      return row!;
    });
    void tenant;
    await pool.end();

    app = await buildServer(env);
    await app.ready();

    const opLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'op@kantyna.test', password: 'password123' },
    });
    operatorToken = (opLogin.json() as LoginRes).accessToken;

    const dinerLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { tenant: 'alfa', email: 'diner@alfa.test', password: 'password123' },
    });
    dinerToken = (dinerLogin.json() as LoginRes).accessToken;
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('rejects diner creating a dish (403)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/dishes',
      headers: { authorization: `Bearer ${dinerToken}` },
      payload: { name: 'Svíčková', defaultPriceCents: 14500 },
    });
    expect(res.statusCode).toBe(403);
  });

  it('operator creates a dish', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/dishes',
      headers: { authorization: `Bearer ${operatorToken}` },
      payload: {
        name: 'Svíčková na smetaně',
        description: 'Hovězí svíčková s knedlíkem',
        allergens: ['gluten', 'milk', 'celery'],
        defaultPriceCents: 14500,
      },
    });
    expect(res.statusCode).toBe(201);
    dishId = (res.json() as { id: string }).id;
    expect(dishId).toBeTruthy();
  });

  it('operator creates an UNpublished menu day; diner cannot see it', async () => {
    const create = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/menu-days',
      headers: { authorization: `Bearer ${operatorToken}` },
      payload: {
        tenant: 'alfa',
        date: '2026-05-14',
        cutoffAt: '2026-05-14T08:00:00+02:00',
        items: [{ dishId, priceCents: 14500, capacity: 30, position: 0 }],
      },
    });
    expect(create.statusCode).toBe(201);

    const dinerView = await app.inject({
      method: 'GET',
      url: '/api/v1/menu-days?from=2026-05-14&to=2026-05-14',
      headers: { authorization: `Bearer ${dinerToken}` },
    });
    expect(dinerView.statusCode).toBe(200);
    expect((dinerView.json() as { items: unknown[] }).items).toHaveLength(0);
  });

  it('operator publishes; diner now sees the menu day with items', async () => {
    const days = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/menu-days?tenant=alfa&from=2026-05-14&to=2026-05-14',
      headers: { authorization: `Bearer ${operatorToken}` },
    });
    const menuDayId = (days.json() as { items: Array<{ id: string }> }).items[0]!.id;

    const pub = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/menu-days/${menuDayId}/publish`,
      headers: { authorization: `Bearer ${operatorToken}` },
    });
    expect(pub.statusCode).toBe(200);

    const dinerView = await app.inject({
      method: 'GET',
      url: '/api/v1/menu-days/2026-05-14',
      headers: { authorization: `Bearer ${dinerToken}` },
    });
    expect(dinerView.statusCode).toBe(200);
    const body = dinerView.json() as { date: string; items: Array<{ dishName: string; priceCents: number }> };
    expect(body.date).toBe('2026-05-14');
    expect(body.items).toHaveLength(1);
    expect(body.items[0]!.dishName).toContain('Svíčková');
    expect(body.items[0]!.priceCents).toBe(14500);
  });

  it('rejects creating a menu day with an unknown dish id (400)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/menu-days',
      headers: { authorization: `Bearer ${operatorToken}` },
      payload: {
        tenant: 'alfa',
        date: '2026-05-15',
        cutoffAt: '2026-05-15T08:00:00+02:00',
        items: [{ dishId: '00000000-0000-7000-8000-000000000000', priceCents: 10000 }],
      },
    });
    expect(res.statusCode).toBe(400);
  });
});
