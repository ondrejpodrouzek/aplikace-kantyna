import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { dishes, menuDays, menuItems, orderLines, orders, tenants, users } from '../../db/schema.js';
import { DomainError } from '../../plugins/error-handler.js';

export interface InvoicingUserRow {
  userId: string;
  name: string;
  email: string;
  orderCount: number;
  totalCents: number;
}

export interface InvoicingReport {
  tenant: { id: string; slug: string; name: string };
  period: { month: string; from: string; to: string; timezone: string };
  users: InvoicingUserRow[];
  totals: { orderCount: number; totalCents: number };
}

function badMonth(): DomainError {
  return new DomainError(
    'https://errors.kantyna.app/validation',
    'Invalid month',
    400,
    'month must be in YYYY-MM format.',
  );
}

/**
 * Aggregate non-cancelled orders for one tenant, one calendar month.
 * Month boundaries are interpreted in the tenant's local timezone via SQL
 * `AT TIME ZONE` so the report aligns with how the customer reads "May 2026".
 */
export async function invoicingReport(
  db: Db,
  tenantSlug: string,
  month: string,
): Promise<InvoicingReport> {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) throw badMonth();
  const year = Number(match[1]);
  const m = Number(match[2]);
  if (m < 1 || m > 12) throw badMonth();

  const tenant = await db.query.tenants.findFirst({ where: eq(tenants.slug, tenantSlug) });
  if (!tenant) {
    throw new DomainError('https://errors.kantyna.app/not-found', 'Tenant not found', 404);
  }

  const fromDateStr = `${year}-${String(m).padStart(2, '0')}-01`;
  const nextYear = m === 12 ? year + 1 : year;
  const nextMonth = m === 12 ? 1 : m + 1;
  const toDateStr = `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`;

  const userTotals = await db
    .select({
      userId: orders.userId,
      orderCount: sql<number>`count(*)::int`.as('order_count'),
      totalCents: sql<number>`coalesce(sum(${orders.totalCents}), 0)::int`.as('total_cents'),
    })
    .from(orders)
    .where(
      and(
        eq(orders.tenantId, tenant.id),
        ne(orders.status, 'cancelled'),
        sql`${orders.placedAt} >= (${fromDateStr}::date AT TIME ZONE ${tenant.timezone})`,
        sql`${orders.placedAt} <  (${toDateStr}::date AT TIME ZONE ${tenant.timezone})`,
      ),
    )
    .groupBy(orders.userId);

  const userInfo =
    userTotals.length > 0
      ? await db
          .select({ id: users.id, name: users.name, email: users.email })
          .from(users)
          .where(inArray(users.id, userTotals.map((u) => u.userId)))
      : [];
  const userById = new Map(userInfo.map((u) => [u.id, u]));

  const userRows: InvoicingUserRow[] = userTotals
    .map((u) => {
      const info = userById.get(u.userId);
      return {
        userId: u.userId,
        name: info?.name ?? '',
        email: info?.email ?? '',
        orderCount: Number(u.orderCount),
        totalCents: Number(u.totalCents),
      };
    })
    .sort((a, b) => b.totalCents - a.totalCents);

  const totals = userRows.reduce(
    (acc, row) => ({
      orderCount: acc.orderCount + row.orderCount,
      totalCents: acc.totalCents + row.totalCents,
    }),
    { orderCount: 0, totalCents: 0 },
  );

  return {
    tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name },
    period: { month, from: fromDateStr, to: toDateStr, timezone: tenant.timezone },
    users: userRows,
    totals,
  };
}

export interface CookingListTenantSlice {
  tenantId: string;
  tenantSlug: string;
  qty: number;
}

export interface CookingListDish {
  dishId: string;
  name: string;
  qty: number;
  perTenant: CookingListTenantSlice[];
}

export interface CookingListReport {
  date: string;
  dishes: CookingListDish[];
  totalPortions: number;
}

/**
 * Cooking-list — for one date, sum of ordered qty per (dish, tenant) plus
 * a per-dish grand total. Confirmed orders only (cancelled excluded).
 *
 * Caller must run inside a transaction with `app.role = operator` (or
 * `superadmin`) so RLS allows reading menu_item / order_line across tenants.
 */
export async function cookingList(db: Db, date: string): Promise<CookingListReport> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new DomainError(
      'https://errors.kantyna.app/validation',
      'Invalid date',
      400,
      'date must be in YYYY-MM-DD format.',
    );
  }

  const rows = await db
    .select({
      dishId: dishes.id,
      dishName: dishes.name,
      tenantId: tenants.id,
      tenantSlug: tenants.slug,
      qty: sql<number>`coalesce(sum(${orderLines.qty}), 0)::int`.as('qty'),
    })
    .from(menuItems)
    .innerJoin(menuDays, eq(menuDays.id, menuItems.menuDayId))
    .innerJoin(dishes, eq(dishes.id, menuItems.dishId))
    .innerJoin(tenants, eq(tenants.id, menuDays.tenantId))
    .innerJoin(orderLines, eq(orderLines.menuItemId, menuItems.id))
    .innerJoin(orders, eq(orders.id, orderLines.orderId))
    .where(and(eq(menuDays.date, date), ne(orders.status, 'cancelled')))
    .groupBy(dishes.id, dishes.name, tenants.id, tenants.slug);

  const byDish = new Map<string, CookingListDish>();
  let totalPortions = 0;
  for (const r of rows) {
    const qty = Number(r.qty);
    if (qty <= 0) continue;
    totalPortions += qty;
    const entry = byDish.get(r.dishId);
    if (entry) {
      entry.qty += qty;
      entry.perTenant.push({ tenantId: r.tenantId, tenantSlug: r.tenantSlug, qty });
    } else {
      byDish.set(r.dishId, {
        dishId: r.dishId,
        name: r.dishName,
        qty,
        perTenant: [{ tenantId: r.tenantId, tenantSlug: r.tenantSlug, qty }],
      });
    }
  }

  const dishesList = [...byDish.values()]
    .map((d) => ({
      ...d,
      perTenant: d.perTenant.sort((a, b) => a.tenantSlug.localeCompare(b.tenantSlug)),
    }))
    .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));

  return { date, dishes: dishesList, totalPortions };
}
