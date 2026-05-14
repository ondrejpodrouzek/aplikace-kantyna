import { asc, eq } from 'drizzle-orm';
import { menuDays, menuItems, orderLines, orders, users } from '../../db/schema.js';
import { withSystemCtx } from '../../lib/system-ctx.js';
import { confirmationHtml } from '../../lib/email-html.js';
import { formatCzechDateTime, formatCzk } from '../../lib/format.js';
import type { JobCtx } from './context.js';

export interface OrderConfirmationPayload {
  orderId: string;
}

export interface ConfirmationEmailArgs {
  userName: string;
  totalCents: number;
  placedAt: Date;
  timezone: string;
  lines: Array<{ dishName: string; qty: number; unitPriceCents: number; menuDate: string }>;
}

export function formatConfirmationEmail(args: ConfirmationEmailArgs): string {
  const lines = [
    `Ahoj ${args.userName},`,
    '',
    `tvoje objednávka byla potvrzena (${formatCzechDateTime(args.placedAt, args.timezone)}):`,
    '',
  ];
  for (const l of args.lines) {
    lines.push(`• ${l.menuDate}  ${l.qty}× ${l.dishName}  —  ${formatCzk(l.unitPriceCents * l.qty)}`);
  }
  lines.push('');
  lines.push(`Celkem: ${formatCzk(args.totalCents)}`);
  lines.push('');
  lines.push('Dobrou chuť, Kantýna');
  return lines.join('\n');
}

/**
 * Fetch the order with its lines + user + menu dates, format a Czech-language
 * confirmation, send via mailer. Idempotent in practice: if the job fires
 * twice, the user gets two identical emails — BullMQ jobId on the enqueue
 * side ensures we don't enqueue twice.
 */
export async function orderConfirmationJobHandler(
  ctx: JobCtx,
  payload: OrderConfirmationPayload,
): Promise<void> {
  const data = await withSystemCtx(ctx.db, async (tx) => {
    const order = await tx.query.orders.findFirst({ where: eq(orders.id, payload.orderId) });
    if (!order) return null;
    const user = await tx.query.users.findFirst({ where: eq(users.id, order.userId) });
    if (!user) return null;
    const lines = await tx
      .select({
        dishName: orderLines.dishNameSnapshot,
        qty: orderLines.qty,
        unitPriceCents: orderLines.unitPriceCents,
        menuDate: menuDays.date,
      })
      .from(orderLines)
      .innerJoin(menuItems, eq(menuItems.id, orderLines.menuItemId))
      .innerJoin(menuDays, eq(menuDays.id, menuItems.menuDayId))
      .where(eq(orderLines.orderId, order.id))
      .orderBy(asc(menuDays.date));
    return { order, user, lines };
  });

  if (!data) {
    ctx.log.warn({ orderId: payload.orderId }, 'order-confirmation: order or user not found, skipping');
    return;
  }

  const text = formatConfirmationEmail({
    userName: data.user.name,
    totalCents: data.order.totalCents,
    placedAt: data.order.placedAt,
    timezone: ctx.env.OPERATOR_TIMEZONE,
    lines: data.lines,
  });
  const html = confirmationHtml({
    userName: data.user.name,
    totalCents: data.order.totalCents,
    formattedPlacedAt: formatCzechDateTime(data.order.placedAt, ctx.env.OPERATOR_TIMEZONE),
    lines: data.lines.map((l) => ({
      dishName: l.dishName,
      qty: l.qty,
      menuDate: l.menuDate,
      lineTotalFormatted: formatCzk(l.unitPriceCents * l.qty),
    })),
    totalFormatted: formatCzk(data.order.totalCents),
  });
  await ctx.mailer.send({
    to: data.user.email,
    subject: `Kantýna: objednávka potvrzena (${formatCzk(data.order.totalCents)})`,
    text,
    html,
  });
  ctx.log.info({ orderId: data.order.id }, 'order confirmation sent');
}
