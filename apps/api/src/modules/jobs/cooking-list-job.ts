import { todayInTz } from '../../lib/format.js';
import { withSystemCtx } from '../../lib/system-ctx.js';
import { cookingListHtml } from '../../lib/email-html.js';
import { cookingList, type CookingListReport } from '../reports/service.js';
import type { JobCtx } from './context.js';

export interface CookingListJobPayload {
  date?: string;
}

export function formatCookingListEmail(report: CookingListReport): string {
  if (report.dishes.length === 0) {
    return `Pro ${report.date} nejsou žádné potvrzené objednávky.`;
  }
  const lines = [`Kuchyně — kolik čeho uvařit ${report.date}`, ''];
  for (const d of report.dishes) {
    lines.push(`• ${d.name}  —  ${d.qty}× celkem`);
    for (const t of d.perTenant) {
      lines.push(`    ${t.tenantSlug}: ${t.qty}×`);
    }
  }
  lines.push('');
  lines.push(`Celkem porcí: ${report.totalPortions}`);
  return lines.join('\n');
}

/**
 * Compute today's cooking-list and email it to MAIL_OPERATOR.
 * Skipped (logged only) when there are zero confirmed orders.
 */
export async function cookingListJobHandler(
  ctx: JobCtx,
  payload: CookingListJobPayload,
): Promise<void> {
  const date = payload.date ?? todayInTz(ctx.env.OPERATOR_TIMEZONE);
  const report = await withSystemCtx(ctx.db, (tx) => cookingList(tx, date));

  if (report.totalPortions === 0) {
    ctx.log.info({ date }, 'cooking-list: no orders, skipping email');
    return;
  }

  const text = formatCookingListEmail(report);
  const html = cookingListHtml({
    date: report.date,
    totalPortions: report.totalPortions,
    dishes: report.dishes.map((d) => ({
      name: d.name,
      qty: d.qty,
      perTenant: d.perTenant.map((t) => ({ tenantSlug: t.tenantSlug, qty: t.qty })),
    })),
  });
  await ctx.mailer.send({
    to: ctx.env.MAIL_OPERATOR,
    subject: `Kuchyně ${date} — ${report.totalPortions} porcí`,
    text,
    html,
  });
  ctx.log.info({ date, dishes: report.dishes.length, total: report.totalPortions }, 'cooking-list email sent');
}
