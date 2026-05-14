import '../src/lib/load-env.js';
import { eq, sql } from 'drizzle-orm';
import { createDb, type DbClient } from '../src/db/client.js';
import { creditLedger, dishes, menuDays, menuItems, tenants, users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { appendLedgerEntry } from '../src/modules/credits/service.js';

const DEMO_PASSWORD = 'password123';

const tenantsToSeed = [
  { slug: 'alfa', name: 'Alfa s.r.o.' },
  { slug: 'beta', name: 'Beta a.s.' },
  { slug: 'gama', name: 'Gama Group' },
] as const;

const usersToSeed = [
  { email: 'diner@alfa.test', name: 'Anna Strávník', role: 'diner', tenantSlug: 'alfa' },
  { email: 'admin@alfa.test', name: 'Adam HR', role: 'tenant_admin', tenantSlug: 'alfa' },
  { email: 'diner@beta.test', name: 'Beáta Strávník', role: 'diner', tenantSlug: 'beta' },
  { email: 'admin@beta.test', name: 'Bohuš HR', role: 'tenant_admin', tenantSlug: 'beta' },
  { email: 'diner@gama.test', name: 'Gita Strávník', role: 'diner', tenantSlug: 'gama' },
  { email: 'admin@gama.test', name: 'Gustav HR', role: 'tenant_admin', tenantSlug: 'gama' },
  { email: 'operator@kantyna.test', name: 'Provozovatel', role: 'operator', tenantSlug: null },
  { email: 'super@kantyna.test', name: 'Super Admin', role: 'superadmin', tenantSlug: null },
] as const;

const dishesToSeed = [
  { name: 'Svíčková na smetaně', description: 'Hovězí svíčková, knedlík, brusinky', allergens: ['gluten', 'milk', 'celery'], price: 14500 },
  { name: 'Smažený řízek s bramborem', description: 'Vepřový řízek, vařený brambor, citron', allergens: ['gluten', 'egg'], price: 13500 },
  { name: 'Houbové rizoto', description: 'Vegetariánské, parmazán', allergens: ['milk'], price: 11900 },
  { name: 'Kuřecí kari s rýží', description: 'Mírně pálivé, basmati rýže', allergens: ['milk'], price: 13900 },
  { name: 'Boloňské špagety', description: 'Italské, hovězí ragú', allergens: ['gluten', 'milk'], price: 12500 },
  { name: 'Pečený losos s grilovanou zeleninou', description: 'Bez příloh navíc', allergens: ['fish'], price: 16500 },
] as const;

function nextMonday(from = new Date()): Date {
  const d = new Date(from);
  d.setHours(0, 0, 0, 0);
  const day = d.getDay();
  const offset = ((1 + 7 - day) % 7) || 7;
  d.setDate(d.getDate() + offset);
  return d;
}

function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function seedTenantsAndUsers(db: DbClient): Promise<void> {
  const existing = await db.query.tenants.findFirst();
  if (existing) {
    console.log('seed: tenants already present, skipping.');
    return;
  }
  // user table is RLS-protected — wrap inserts in a superadmin context tx.
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.role', 'superadmin', true)`);
    const insertedTenants = await tx
      .insert(tenants)
      .values(tenantsToSeed.map((t) => ({ ...t })))
      .returning();
    const bySlug = new Map(insertedTenants.map((t) => [t.slug, t]));

    const passwordHash = await hashPassword(DEMO_PASSWORD);
    await tx.insert(users).values(
      usersToSeed.map((u) => ({
        email: u.email,
        name: u.name,
        role: u.role,
        passwordHash,
        tenantId: u.tenantSlug ? bySlug.get(u.tenantSlug)?.id ?? null : null,
      })),
    );
    console.log(`seed: ${insertedTenants.length} tenants + ${usersToSeed.length} users.`);
  });
}

async function seedDishes(db: DbClient): Promise<void> {
  const existing = await db.query.dishes.findFirst();
  if (existing) {
    console.log('seed: dishes already present, skipping.');
    return;
  }
  await db.insert(dishes).values(
    dishesToSeed.map((d) => ({
      name: d.name,
      description: d.description,
      allergens: [...d.allergens],
      defaultPriceCents: d.price,
    })),
  );
  console.log(`seed: ${dishesToSeed.length} dishes.`);
}

async function seedMenuWeek(db: DbClient): Promise<void> {
  // menu_day + menu_item are RLS-protected. Run the whole seed step in a
  // transaction with the superadmin role so policies allow the inserts.
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.role', 'superadmin', true)`);

    const existing = await tx.query.menuDays.findFirst();
    if (existing) {
      console.log('seed: menu days already present, skipping.');
      return;
    }

    const allTenants = await tx.select().from(tenants);
    const allDishes = await tx.select().from(dishes);
    if (allTenants.length === 0 || allDishes.length === 0) {
      console.log('seed: menu week needs tenants + dishes — skipping.');
      return;
    }

    const monday = nextMonday();
    const now = new Date();

    for (const t of allTenants) {
      for (let i = 0; i < 5; i++) {
        const date = new Date(monday);
        date.setDate(monday.getDate() + i);
        const cutoffAt = new Date(date);
        cutoffAt.setHours(8, 0, 0, 0); // 08:00 local for the same day

        const [day] = await tx
          .insert(menuDays)
          .values({
            tenantId: t.id,
            date: ymd(date),
            cutoffAt,
            publishedAt: now,
          })
          .returning();
        if (!day) continue;

        // Pick 3 dishes for this day, rotating per weekday.
        const picks = [0, 1, 2].map((j) => allDishes[(i + j) % allDishes.length]!);
        await tx.insert(menuItems).values(
          picks.map((dish, idx) => ({
            tenantId: t.id,
            menuDayId: day.id,
            dishId: dish.id,
            priceCents: dish.defaultPriceCents,
            position: idx,
          })),
        );
      }
    }
    console.log(`seed: planned 5 published days × ${allTenants.length} tenants = ${allTenants.length * 5} menu_days.`);
  });
}

const STARTER_CREDIT_CENTS = 20000; // 200 Kč per diner

async function seedStarterCredits(db: DbClient): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.role', 'superadmin', true)`);

    const existing = await tx.query.creditLedger.findFirst();
    if (existing) {
      console.log('seed: credit ledger already present, skipping.');
      return;
    }

    const diners = await tx
      .select({ id: users.id, tenantId: users.tenantId })
      .from(users)
      .where(eq(users.role, 'diner'));

    let count = 0;
    for (const d of diners) {
      if (!d.tenantId) continue;
      await appendLedgerEntry(tx, {
        tenantId: d.tenantId,
        userId: d.id,
        deltaCents: STARTER_CREDIT_CENTS,
        reason: 'topup',
        note: 'Initial demo credit',
      });
      count++;
    }
    console.log(`seed: ${count} starter top-ups (${STARTER_CREDIT_CENTS / 100} Kč each).`);
  });
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required.');

  const { db, pool } = createDb(url);
  try {
    await seedTenantsAndUsers(db);
    await seedDishes(db);
    await seedMenuWeek(db);
    await seedStarterCredits(db);
    console.log(`seed: done. Demo password → ${DEMO_PASSWORD}`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('seed failed:', err);
  process.exit(1);
});
