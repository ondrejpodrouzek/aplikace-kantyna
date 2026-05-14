import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { buildServer } from '../../src/server.js';
import { createDb, type DbClient } from '../../src/db/client.js';
import {
  dishes,
  menuDays,
  menuItems,
  tenants,
  users,
} from '../../src/db/schema.js';
import { hashPassword } from '../../src/modules/auth/password.js';
import type { Mailer, MailMessage } from '../../src/lib/mailer.js';
import { cookingListJobHandler } from '../../src/modules/jobs/cooking-list-job.js';
import { cutoffRemindersJobHandler } from '../../src/modules/jobs/cutoff-reminders-job.js';
import { orderConfirmationJobHandler } from '../../src/modules/jobs/order-confirmation-job.js';
import type { JobCtx } from '../../src/modules/jobs/context.js';
import { asSuperadmin, resetSchema, testEnv } from './helpers.js';

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
const describeIf = TEST_DB_URL ? describe : describe.skip;

type LoginRes = { accessToken: string };

function mockMailer(): { mailer: Mailer; sent: MailMessage[] } {
  const sent: MailMessage[] = [];
  return {
    sent,
    mailer: {
      async send(msg) {
        sent.push(msg);
      },
      async close() {},
    },
  };
}

const silentLog = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

describeIf('jobs: cooking-list / cutoff reminders / order confirmation', () => {
  let app: FastifyInstance;
  let db: DbClient;
  let alfaDinerToken = '';
  let operatorToken = '';
  let alfaDinerId = '';
  let betaDinerId = '';
  let alfaMenuItemId = '';
  let betaMenuItemId = '';
  let alfaMenuDayId = '';
  let cutoffSoonItemId = '';
  let cutoffSoonMenuDayId = '';

  beforeAll(async () => {
    const env = testEnv(TEST_DB_URL!);
    db = createDb(env.DATABASE_URL).db;
    app = await buildServer(env);
    await app.ready();
  });

  beforeEach(async () => {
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
          { tenantId: alfa!.id, email: 'noorder@alfa.test', name: 'Alfa NoOrder', role: 'diner', passwordHash },
          { tenantId: beta!.id, email: 'diner@beta.test', name: 'Beta Diner', role: 'diner', passwordHash },
          { tenantId: null, email: 'op@kantyna.test', name: 'Operator', role: 'operator', passwordHash },
        ])
        .returning(),
    );
    alfaDinerId = insertedUsers.find((u) => u.email === 'diner@alfa.test')!.id;
    betaDinerId = insertedUsers.find((u) => u.email === 'diner@beta.test')!.id;

    const [svickova, rizoto] = await db
      .insert(dishes)
      .values([
        { name: 'Svíčková', defaultPriceCents: 14500 },
        { name: 'Rizoto', defaultPriceCents: 11900 },
      ])
      .returning();

    const today = new Date();
    const todayStr = today.toISOString().slice(0, 10);
    const futureCutoff = new Date(today.getTime() + 24 * 60 * 60 * 1000);
    const cutoffInOneHour = new Date(today.getTime() + 60 * 60 * 1000);

    await asSuperadmin(db, async (tx) => {
      const [alfaDay] = await tx
        .insert(menuDays)
        .values({
          tenantId: alfa!.id,
          date: todayStr,
          cutoffAt: futureCutoff,
          publishedAt: new Date(),
        })
        .returning();
      alfaMenuDayId = alfaDay!.id;

      const [betaDay] = await tx
        .insert(menuDays)
        .values({
          tenantId: beta!.id,
          date: todayStr,
          cutoffAt: futureCutoff,
          publishedAt: new Date(),
        })
        .returning();

      // A separate menu day with cutoff in 1h — inside the 2h reminder window.
      const tomorrowStr = new Date(today.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const [soonDay] = await tx
        .insert(menuDays)
        .values({
          tenantId: alfa!.id,
          date: tomorrowStr,
          cutoffAt: cutoffInOneHour,
          publishedAt: new Date(),
        })
        .returning();
      cutoffSoonMenuDayId = soonDay!.id;

      const items = await tx
        .insert(menuItems)
        .values([
          { tenantId: alfa!.id, menuDayId: alfaDay!.id, dishId: svickova!.id, priceCents: 14500, position: 0 },
          { tenantId: alfa!.id, menuDayId: alfaDay!.id, dishId: rizoto!.id, priceCents: 11900, position: 1 },
          { tenantId: beta!.id, menuDayId: betaDay!.id, dishId: svickova!.id, priceCents: 14500, position: 0 },
          { tenantId: alfa!.id, menuDayId: soonDay!.id, dishId: svickova!.id, priceCents: 14500, position: 0 },
        ])
        .returning();
      alfaMenuItemId = items[0]!.id;
      betaMenuItemId = items[2]!.id;
      cutoffSoonItemId = items[3]!.id;
    });

    // Log diners in (we need a token for the orders endpoint)
    const alfaLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { tenant: 'alfa', email: 'diner@alfa.test', password: 'password123' },
    });
    alfaDinerToken = (alfaLogin.json() as LoginRes).accessToken;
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

  it('cooking-list HTTP endpoint aggregates non-cancelled orders across tenants', async () => {
    // alfa diner orders 2× svíčková
    await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
      payload: { lines: [{ menuItemId: alfaMenuItemId, qty: 2 }] },
    });
    // beta diner: log in + order 1× svíčková
    const betaLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { tenant: 'beta', email: 'diner@beta.test', password: 'password123' },
    });
    const betaToken = (betaLogin.json() as LoginRes).accessToken;
    await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { authorization: `Bearer ${betaToken}` },
      payload: { lines: [{ menuItemId: betaMenuItemId, qty: 1 }] },
    });

    const today = new Date().toISOString().slice(0, 10);
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/reports/cooking-list?date=${today}`,
      headers: { authorization: `Bearer ${operatorToken}` },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      date: string;
      totalPortions: number;
      dishes: Array<{ name: string; qty: number; perTenant: Array<{ tenantSlug: string; qty: number }> }>;
    };
    expect(body.totalPortions).toBe(3);
    const svickova = body.dishes.find((d) => d.name === 'Svíčková');
    expect(svickova).toBeDefined();
    expect(svickova!.qty).toBe(3);
    expect(svickova!.perTenant).toHaveLength(2);
  });

  it('cooking-list job handler sends an email when there are orders', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
      payload: { lines: [{ menuItemId: alfaMenuItemId, qty: 1 }] },
    });

    const { mailer, sent } = mockMailer();
    const env = testEnv(TEST_DB_URL!);
    const today = new Date().toISOString().slice(0, 10);
    const ctx: JobCtx = { db, mailer, env, log: silentLog };

    await cookingListJobHandler(ctx, { date: today });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(env.MAIL_OPERATOR);
    expect(sent[0]!.subject).toContain(today);
    expect(sent[0]!.text).toContain('Svíčková');
  });

  it('cooking-list job handler emits nothing when no orders', async () => {
    const { mailer, sent } = mockMailer();
    const env = testEnv(TEST_DB_URL!);
    const ctx: JobCtx = { db, mailer, env, log: silentLog };

    await cookingListJobHandler(ctx, { date: '2026-12-25' });
    expect(sent).toHaveLength(0);
  });

  it('order confirmation handler emails the diner with line details', async () => {
    const place = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
      payload: { lines: [{ menuItemId: alfaMenuItemId, qty: 2 }] },
    });
    const orderId = (place.json() as { id: string }).id;

    const { mailer, sent } = mockMailer();
    const env = testEnv(TEST_DB_URL!);
    const ctx: JobCtx = { db, mailer, env, log: silentLog };
    await orderConfirmationJobHandler(ctx, { orderId });

    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('diner@alfa.test');
    expect(sent[0]!.subject).toContain('290,00');
    expect(sent[0]!.text).toContain('Svíčková');
    expect(sent[0]!.text).toContain('2×');
  });

  it('cutoff-reminders sends to diners without an order on the soon-cutoff menu day', async () => {
    // alfa diner ordered for the SOON menu day → should NOT get reminder
    await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { authorization: `Bearer ${alfaDinerToken}` },
      payload: { lines: [{ menuItemId: cutoffSoonItemId, qty: 1 }] },
    });
    // noorder@alfa.test did NOT order → SHOULD get reminder

    const { mailer, sent } = mockMailer();
    const env = testEnv(TEST_DB_URL!);
    const ctx: JobCtx = { db, mailer, env, log: silentLog };
    await cutoffRemindersJobHandler(ctx);

    const recipients = sent.map((m) => m.to);
    expect(recipients).toContain('noorder@alfa.test');
    expect(recipients).not.toContain('diner@alfa.test');

    // Second run is a no-op — reminders_sent_at is claimed.
    sent.length = 0;
    await cutoffRemindersJobHandler(ctx);
    expect(sent).toHaveLength(0);

    // Verify the claim is persisted.
    const day = await db.query.menuDays.findFirst({ where: eq(menuDays.id, cutoffSoonMenuDayId) });
    expect(day?.remindersSentAt).not.toBeNull();
  });

  it('cutoff-reminders skips menu days outside the 2h window', async () => {
    // alfaMenuDayId has cutoff 24h out — should not be picked up.
    const { mailer, sent } = mockMailer();
    const env = testEnv(TEST_DB_URL!);
    const ctx: JobCtx = { db, mailer, env, log: silentLog };
    await cutoffRemindersJobHandler(ctx);

    // The only candidate is cutoffSoonMenuDayId. alfaMenuDayId stays unclaimed.
    const farDay = await db.query.menuDays.findFirst({ where: eq(menuDays.id, alfaMenuDayId) });
    expect(farDay?.remindersSentAt).toBeNull();

    void betaDinerId; // referenced to silence unused warning
    void sent;
  });
});
