import { and, asc, between, eq, gte, inArray, isNotNull, lte } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { dishes, menuDays, menuItems, tenants } from '../../db/schema.js';
import { DomainError } from '../../plugins/error-handler.js';

export interface MenuItemInput {
  dishId: string;
  priceCents: number;
  capacity?: number | null;
  position?: number;
}

export interface CreateMenuDayInput {
  tenantSlug: string;
  date: string; // YYYY-MM-DD
  cutoffAt: Date;
  holidayReason?: string | null;
  items: MenuItemInput[];
}

export interface MenuDayWithItems {
  id: string;
  tenantId: string;
  date: string;
  cutoffAt: Date;
  publishedAt: Date | null;
  holidayReason: string | null;
  items: Array<{
    id: string;
    dishId: string;
    dishName: string;
    priceCents: number;
    capacity: number | null;
    position: number;
  }>;
}

function notFound(detail: string): DomainError {
  return new DomainError('https://errors.kantyna.app/not-found', 'Not found', 404, detail);
}

export async function createMenuDay(
  db: Db,
  input: CreateMenuDayInput,
): Promise<MenuDayWithItems> {
  const tenant = await db.query.tenants.findFirst({ where: eq(tenants.slug, input.tenantSlug) });
  if (!tenant) throw notFound(`Tenant '${input.tenantSlug}' not found.`);

  const dishNamesById = new Map<string, string>();
  if (input.items.length > 0) {
    const dishIds = [...new Set(input.items.map((i) => i.dishId))];
    if (dishIds.length !== input.items.length) {
      throw new DomainError(
        'https://errors.kantyna.app/validation',
        'Duplicate dishes in menu',
        400,
        'Each dish can appear at most once per menu day.',
      );
    }
    const found = await db.select({ id: dishes.id, name: dishes.name }).from(dishes).where(inArray(dishes.id, dishIds));
    if (found.length !== dishIds.length) {
      const foundIds = new Set(found.map((d) => d.id));
      const missing = dishIds.filter((id) => !foundIds.has(id));
      throw new DomainError(
        'https://errors.kantyna.app/validation',
        'Unknown dish id(s)',
        400,
        missing.join(', '),
      );
    }
    for (const d of found) dishNamesById.set(d.id, d.name);
  }

  const [day] = await db
    .insert(menuDays)
    .values({
      tenantId: tenant.id,
      date: input.date,
      cutoffAt: input.cutoffAt,
      holidayReason: input.holidayReason ?? null,
    })
    .returning();
  if (!day) throw new DomainError('https://errors.kantyna.app/internal', 'Insert failed', 500);

  const inserted: MenuDayWithItems['items'] = [];
  if (input.items.length > 0) {
    const rows = await db
      .insert(menuItems)
      .values(
        input.items.map((it, idx) => ({
          tenantId: tenant.id,
          menuDayId: day.id,
          dishId: it.dishId,
          priceCents: it.priceCents,
          capacity: it.capacity ?? null,
          position: it.position ?? idx,
        })),
      )
      .returning();
    for (const r of rows) {
      inserted.push({
        id: r.id,
        dishId: r.dishId,
        dishName: dishNamesById.get(r.dishId) ?? '',
        priceCents: r.priceCents,
        capacity: r.capacity,
        position: r.position,
      });
    }
    inserted.sort((a, b) => a.position - b.position);
  }

  return {
    id: day.id,
    tenantId: day.tenantId,
    date: day.date,
    cutoffAt: day.cutoffAt,
    publishedAt: day.publishedAt,
    holidayReason: day.holidayReason,
    items: inserted,
  };
}

export async function publishMenuDay(db: Db, id: string): Promise<MenuDayWithItems> {
  const existing = await db.query.menuDays.findFirst({ where: eq(menuDays.id, id) });
  if (!existing) throw notFound('Menu day not found.');

  if (!existing.publishedAt) {
    await db.update(menuDays).set({ publishedAt: new Date() }).where(eq(menuDays.id, id));
  }
  return getMenuDayWithItems(db, id);
}

export async function getMenuDayWithItems(db: Db, id: string): Promise<MenuDayWithItems> {
  const day = await db.query.menuDays.findFirst({ where: eq(menuDays.id, id) });
  if (!day) throw notFound('Menu day not found.');

  const itemRows = await db
    .select({
      id: menuItems.id,
      dishId: menuItems.dishId,
      dishName: dishes.name,
      priceCents: menuItems.priceCents,
      capacity: menuItems.capacity,
      position: menuItems.position,
    })
    .from(menuItems)
    .innerJoin(dishes, eq(dishes.id, menuItems.dishId))
    .where(eq(menuItems.menuDayId, id))
    .orderBy(asc(menuItems.position));

  return {
    id: day.id,
    tenantId: day.tenantId,
    date: day.date,
    cutoffAt: day.cutoffAt,
    publishedAt: day.publishedAt,
    holidayReason: day.holidayReason,
    items: itemRows,
  };
}

export interface ListMenuDaysFilter {
  tenantId?: string;
  tenantSlug?: string;
  from?: string;
  to?: string;
  publishedOnly?: boolean;
}

export async function listMenuDays(
  db: Db,
  filter: ListMenuDaysFilter,
): Promise<MenuDayWithItems[]> {
  let tenantId = filter.tenantId;
  if (!tenantId && filter.tenantSlug) {
    const t = await db.query.tenants.findFirst({ where: eq(tenants.slug, filter.tenantSlug) });
    if (!t) throw notFound(`Tenant '${filter.tenantSlug}' not found.`);
    tenantId = t.id;
  }

  const conditions = [
    tenantId ? eq(menuDays.tenantId, tenantId) : undefined,
    filter.publishedOnly ? isNotNull(menuDays.publishedAt) : undefined,
    filter.from && filter.to
      ? between(menuDays.date, filter.from, filter.to)
      : filter.from
        ? gte(menuDays.date, filter.from)
        : filter.to
          ? lte(menuDays.date, filter.to)
          : undefined,
  ].filter((c): c is NonNullable<typeof c> => c !== undefined);

  const days = await db
    .select()
    .from(menuDays)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(asc(menuDays.date));

  if (days.length === 0) return [];

  const allItems = await db
    .select({
      id: menuItems.id,
      menuDayId: menuItems.menuDayId,
      dishId: menuItems.dishId,
      dishName: dishes.name,
      priceCents: menuItems.priceCents,
      capacity: menuItems.capacity,
      position: menuItems.position,
    })
    .from(menuItems)
    .innerJoin(dishes, eq(dishes.id, menuItems.dishId))
    .where(inArray(menuItems.menuDayId, days.map((d) => d.id)))
    .orderBy(asc(menuItems.position));

  const itemsByDay = new Map<string, MenuDayWithItems['items']>();
  for (const it of allItems) {
    const arr = itemsByDay.get(it.menuDayId) ?? [];
    arr.push({
      id: it.id,
      dishId: it.dishId,
      dishName: it.dishName,
      priceCents: it.priceCents,
      capacity: it.capacity,
      position: it.position,
    });
    itemsByDay.set(it.menuDayId, arr);
  }

  return days.map((d) => ({
    id: d.id,
    tenantId: d.tenantId,
    date: d.date,
    cutoffAt: d.cutoffAt,
    publishedAt: d.publishedAt,
    holidayReason: d.holidayReason,
    items: itemsByDay.get(d.id) ?? [],
  }));
}
