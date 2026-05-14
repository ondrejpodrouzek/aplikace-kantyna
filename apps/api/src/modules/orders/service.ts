import { and, asc, between, desc, eq, gte, inArray, lte, ne, sum } from 'drizzle-orm';
import type { Db, TxClient } from '../../db/client.js';
import {
  dishes,
  menuDays,
  menuItems,
  orderLines,
  orders,
} from '../../db/schema.js';
import { DomainError } from '../../plugins/error-handler.js';
import { appendLedgerEntry } from '../credits/service.js';

export interface PlaceOrderLine {
  menuItemId: string;
  qty: number;
}

export interface PlaceOrderInput {
  tenantId: string;
  userId: string;
  lines: PlaceOrderLine[];
}

export interface OrderView {
  id: string;
  tenantId: string;
  userId: string;
  status: 'pending' | 'confirmed' | 'cancelled';
  totalCents: number;
  placedAt: Date;
  cancelledAt: Date | null;
  lines: Array<{
    id: string;
    menuItemId: string;
    qty: number;
    unitPriceCents: number;
    dishName: string;
  }>;
}

function cutoffPassed(date: string, cutoffAt: Date): DomainError {
  return new DomainError(
    'https://errors.kantyna.app/order/cutoff-passed',
    'Order window closed',
    409,
    `Menu for ${date} closed at ${cutoffAt.toISOString()}.`,
    { date, cutoffAt: cutoffAt.toISOString() },
  );
}

function capacityExceeded(menuItemId: string, remaining: number): DomainError {
  return new DomainError(
    'https://errors.kantyna.app/order/capacity-exceeded',
    'Capacity exceeded',
    409,
    `Only ${remaining} portion(s) left.`,
    { menuItemId, remaining },
  );
}

function unknownItem(missing: string[]): DomainError {
  return new DomainError(
    'https://errors.kantyna.app/order/unknown-item',
    'Unknown menu item(s)',
    400,
    missing.join(', '),
  );
}

function notPublished(menuDayId: string): DomainError {
  return new DomainError(
    'https://errors.kantyna.app/order/not-published',
    'Menu day not published',
    400,
    `Menu day ${menuDayId} is not available for ordering yet.`,
  );
}

function notFound(detail: string): DomainError {
  return new DomainError('https://errors.kantyna.app/not-found', 'Not found', 404, detail);
}

export async function placeOrder(tx: TxClient, input: PlaceOrderInput): Promise<OrderView> {
  if (input.lines.length === 0) {
    throw new DomainError(
      'https://errors.kantyna.app/validation',
      'Empty order',
      400,
      'At least one line is required.',
    );
  }

  // Aggregate qty per menu_item (client could send the same item twice).
  const wantedQty = new Map<string, number>();
  for (const l of input.lines) {
    wantedQty.set(l.menuItemId, (wantedQty.get(l.menuItemId) ?? 0) + l.qty);
  }
  const itemIds = [...wantedQty.keys()];

  // Lock menu_item rows for this transaction. RLS filters non-tenant items out.
  // Also join in menu_day for cutoff + published checks.
  const rows = await tx
    .select({
      itemId: menuItems.id,
      tenantId: menuItems.tenantId,
      menuDayId: menuItems.menuDayId,
      priceCents: menuItems.priceCents,
      capacity: menuItems.capacity,
      dishId: menuItems.dishId,
      dishName: dishes.name,
      menuDate: menuDays.date,
      cutoffAt: menuDays.cutoffAt,
      publishedAt: menuDays.publishedAt,
    })
    .from(menuItems)
    .innerJoin(menuDays, eq(menuDays.id, menuItems.menuDayId))
    .innerJoin(dishes, eq(dishes.id, menuItems.dishId))
    .where(inArray(menuItems.id, itemIds))
    .for('update', { of: menuItems });

  if (rows.length !== itemIds.length) {
    const found = new Set(rows.map((r) => r.itemId));
    throw unknownItem(itemIds.filter((id) => !found.has(id)));
  }

  const now = new Date();
  for (const r of rows) {
    if (!r.publishedAt) throw notPublished(r.menuDayId);
    if (r.cutoffAt.getTime() <= now.getTime()) throw cutoffPassed(r.menuDate, r.cutoffAt);
  }

  // Compute existing reserved qty for the locked items (only non-cancelled).
  const capacityNeeded = rows.filter((r) => r.capacity !== null);
  if (capacityNeeded.length > 0) {
    const reservedRows = await tx
      .select({
        menuItemId: orderLines.menuItemId,
        reserved: sum(orderLines.qty).as('reserved'),
      })
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .where(
        and(
          inArray(orderLines.menuItemId, capacityNeeded.map((r) => r.itemId)),
          ne(orders.status, 'cancelled'),
        ),
      )
      .groupBy(orderLines.menuItemId);
    const reservedByItem = new Map<string, number>();
    for (const r of reservedRows) {
      // sum() returns numeric → string via pg; coerce.
      reservedByItem.set(r.menuItemId, Number(r.reserved ?? 0));
    }
    for (const r of capacityNeeded) {
      const already = reservedByItem.get(r.itemId) ?? 0;
      const wanting = wantedQty.get(r.itemId) ?? 0;
      const remaining = (r.capacity ?? 0) - already;
      if (wanting > remaining) throw capacityExceeded(r.itemId, Math.max(0, remaining));
    }
  }

  // Snapshot prices/names from locked rows; compute total.
  const byItemId = new Map(rows.map((r) => [r.itemId, r]));
  let totalCents = 0;
  for (const [itemId, qty] of wantedQty) {
    const r = byItemId.get(itemId)!;
    totalCents += r.priceCents * qty;
  }

  const [order] = await tx
    .insert(orders)
    .values({
      tenantId: input.tenantId,
      userId: input.userId,
      status: 'confirmed',
      totalCents,
      placedAt: now,
    })
    .returning();
  if (!order) throw new DomainError('https://errors.kantyna.app/internal', 'Insert failed', 500);

  const linesToInsert = [...wantedQty.entries()].map(([itemId, qty]) => {
    const r = byItemId.get(itemId)!;
    return {
      tenantId: input.tenantId,
      orderId: order.id,
      menuItemId: itemId,
      qty,
      unitPriceCents: r.priceCents,
      dishNameSnapshot: r.dishName,
    };
  });
  const insertedLines = await tx.insert(orderLines).values(linesToInsert).returning();

  // Debit the user's credit ledger inside the same transaction. If the ledger
  // write fails for any reason the whole order rolls back — no orphan order.
  await appendLedgerEntry(tx, {
    tenantId: input.tenantId,
    userId: input.userId,
    deltaCents: -totalCents,
    reason: 'order',
    refId: order.id,
  });

  return {
    id: order.id,
    tenantId: order.tenantId,
    userId: order.userId,
    status: order.status,
    totalCents: order.totalCents,
    placedAt: order.placedAt,
    cancelledAt: order.cancelledAt,
    lines: insertedLines.map((l) => ({
      id: l.id,
      menuItemId: l.menuItemId,
      qty: l.qty,
      unitPriceCents: l.unitPriceCents,
      dishName: l.dishNameSnapshot,
    })),
  };
}

export async function getOrderForUser(
  db: Db,
  orderId: string,
  userId: string,
): Promise<OrderView> {
  const order = await db.query.orders.findFirst({ where: eq(orders.id, orderId) });
  if (!order || order.userId !== userId) throw notFound('Order not found.');

  const lines = await db
    .select({
      id: orderLines.id,
      menuItemId: orderLines.menuItemId,
      qty: orderLines.qty,
      unitPriceCents: orderLines.unitPriceCents,
      dishName: orderLines.dishNameSnapshot,
    })
    .from(orderLines)
    .where(eq(orderLines.orderId, order.id))
    .orderBy(asc(orderLines.createdAt));

  return {
    id: order.id,
    tenantId: order.tenantId,
    userId: order.userId,
    status: order.status,
    totalCents: order.totalCents,
    placedAt: order.placedAt,
    cancelledAt: order.cancelledAt,
    lines,
  };
}

export async function listOrdersForUser(
  db: Db,
  userId: string,
  filter: { from?: string; to?: string } = {},
): Promise<OrderView[]> {
  const conditions = [
    eq(orders.userId, userId),
    filter.from && filter.to
      ? between(orders.placedAt, new Date(filter.from), new Date(`${filter.to}T23:59:59.999Z`))
      : filter.from
        ? gte(orders.placedAt, new Date(filter.from))
        : filter.to
          ? lte(orders.placedAt, new Date(`${filter.to}T23:59:59.999Z`))
          : undefined,
  ].filter((c): c is NonNullable<typeof c> => c !== undefined);

  const orderRows = await db
    .select()
    .from(orders)
    .where(and(...conditions))
    .orderBy(desc(orders.placedAt));

  if (orderRows.length === 0) return [];

  const lineRows = await db
    .select()
    .from(orderLines)
    .where(inArray(orderLines.orderId, orderRows.map((o) => o.id)))
    .orderBy(asc(orderLines.createdAt));

  const linesByOrder = new Map<string, OrderView['lines']>();
  for (const l of lineRows) {
    const arr = linesByOrder.get(l.orderId) ?? [];
    arr.push({
      id: l.id,
      menuItemId: l.menuItemId,
      qty: l.qty,
      unitPriceCents: l.unitPriceCents,
      dishName: l.dishNameSnapshot,
    });
    linesByOrder.set(l.orderId, arr);
  }

  return orderRows.map((o) => ({
    id: o.id,
    tenantId: o.tenantId,
    userId: o.userId,
    status: o.status,
    totalCents: o.totalCents,
    placedAt: o.placedAt,
    cancelledAt: o.cancelledAt,
    lines: linesByOrder.get(o.id) ?? [],
  }));
}

export interface CancelOrderResult {
  order: OrderView;
  /** False when the order was already cancelled and this call was a no-op. */
  cancelledNow: boolean;
}

export async function cancelOrderForUser(
  tx: TxClient,
  orderId: string,
  userId: string,
): Promise<CancelOrderResult> {
  const order = await tx.query.orders.findFirst({ where: eq(orders.id, orderId) });
  if (!order || order.userId !== userId) throw notFound('Order not found.');

  if (order.status === 'cancelled') {
    return { order: await getOrderForUser(tx, orderId, userId), cancelledNow: false };
  }

  // Cutoff check: any single line whose menu_day cutoff has passed blocks cancel.
  const lines = await tx
    .select({ cutoffAt: menuDays.cutoffAt, date: menuDays.date })
    .from(orderLines)
    .innerJoin(menuItems, eq(menuItems.id, orderLines.menuItemId))
    .innerJoin(menuDays, eq(menuDays.id, menuItems.menuDayId))
    .where(eq(orderLines.orderId, order.id));

  const now = new Date();
  for (const l of lines) {
    if (l.cutoffAt.getTime() <= now.getTime()) {
      throw cutoffPassed(l.date, l.cutoffAt);
    }
  }

  await tx
    .update(orders)
    .set({ status: 'cancelled', cancelledAt: now })
    .where(eq(orders.id, order.id));

  // Refund the original total. We use the order's stored totalCents (snapshot)
  // rather than re-deriving from line items so refunds match the original debit
  // exactly, even if line prices drift in some later edit.
  await appendLedgerEntry(tx, {
    tenantId: order.tenantId,
    userId: order.userId,
    deltaCents: order.totalCents,
    reason: 'refund',
    refId: order.id,
  });

  return { order: await getOrderForUser(tx, orderId, userId), cancelledNow: true };
}

