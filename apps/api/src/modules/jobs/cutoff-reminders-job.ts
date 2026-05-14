import { and, eq, gte, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { menuDays, orderLines, orders, menuItems, users } from '../../db/schema.js';
import { withSystemCtx } from '../../lib/system-ctx.js';
import { reminderHtml } from '../../lib/email-html.js';
import { formatCzechDateTime } from '../../lib/format.js';
import type { JobCtx } from './context.js';

const REMINDER_WINDOW_MS = 2 * 60 * 60 * 1000; // 2 hours

export interface CutoffReminderRecipient {
  userId: string;
  email: string;
  name: string;
  tenantId: string;
}

export function formatReminderEmail(args: {
  userName: string;
  menuDate: string;
  cutoffAt: Date;
  timezone: string;
}): string {
  return [
    `Ahoj ${args.userName},`,
    '',
    `připomínáme, že objednávkové okno pro ${args.menuDate} se uzavírá ${formatCzechDateTime(args.cutoffAt, args.timezone)}.`,
    'Pokud chceš oběd, zajdi na nás, ať to neutečeš.',
    '',
    'Dobrou chuť, Kantýna',
  ].join('\n');
}

/**
 * Find every published menu_day whose cutoff_at lies in [now, now + 2h] and
 * for which reminders haven't been sent yet. For each, atomically "claim" it
 * (UPDATE … SET reminders_sent_at = now() WHERE id = ? AND reminders_sent_at
 * IS NULL RETURNING id) so a concurrent run doesn't double-dispatch.
 *
 * For every claimed day, email each active diner in the tenant who does not
 * already have a non-cancelled line on this menu day.
 */
export async function cutoffRemindersJobHandler(ctx: JobCtx): Promise<void> {
  const now = new Date();
  const windowEnd = new Date(now.getTime() + REMINDER_WINDOW_MS);

  const candidates = await withSystemCtx(ctx.db, (tx) =>
    tx
      .select({
        id: menuDays.id,
        tenantId: menuDays.tenantId,
        date: menuDays.date,
        cutoffAt: menuDays.cutoffAt,
      })
      .from(menuDays)
      .where(
        and(
          isNotNull(menuDays.publishedAt),
          isNull(menuDays.remindersSentAt),
          gte(menuDays.cutoffAt, now),
          lte(menuDays.cutoffAt, windowEnd),
        ),
      ),
  );

  if (candidates.length === 0) {
    ctx.log.info('cutoff-reminders: no menu days due in the next 2h');
    return;
  }

  for (const day of candidates) {
    const claimed = await withSystemCtx(ctx.db, (tx) =>
      tx
        .update(menuDays)
        .set({ remindersSentAt: new Date() })
        .where(and(eq(menuDays.id, day.id), isNull(menuDays.remindersSentAt)))
        .returning({ id: menuDays.id }),
    );
    if (claimed.length === 0) continue; // another worker won the race

    const recipients = await withSystemCtx(ctx.db, (tx) =>
      tx
        .select({ id: users.id, email: users.email, name: users.name })
        .from(users)
        .where(
          and(
            eq(users.tenantId, day.tenantId),
            eq(users.role, 'diner'),
            eq(users.active, true),
            sql`NOT EXISTS (
              SELECT 1
              FROM ${orders} o
              INNER JOIN ${orderLines} ol ON ol.${sql.raw('order_id')} = o.${sql.raw('id')}
              INNER JOIN ${menuItems} mi ON mi.${sql.raw('id')} = ol.${sql.raw('menu_item_id')}
              WHERE o.${sql.raw('user_id')} = ${users.id}
                AND mi.${sql.raw('menu_day_id')} = ${day.id}
                AND o.${sql.raw('status')} != 'cancelled'
            )`,
          ),
        ),
    );

    for (const r of recipients) {
      try {
        const text = formatReminderEmail({
          userName: r.name,
          menuDate: day.date,
          cutoffAt: day.cutoffAt,
          timezone: ctx.env.OPERATOR_TIMEZONE,
        });
        const html = reminderHtml({
          userName: r.name,
          menuDate: day.date,
          formattedCutoff: formatCzechDateTime(day.cutoffAt, ctx.env.OPERATOR_TIMEZONE),
        });
        await ctx.mailer.send({
          to: r.email,
          subject: `Kantýna: ${day.date} — uzávěrka se blíží`,
          text,
          html,
        });
      } catch (err) {
        ctx.log.warn({ err, userId: r.id, menuDayId: day.id }, 'reminder email failed');
      }
    }
    ctx.log.info({ menuDayId: day.id, sent: recipients.length }, 'cutoff reminders dispatched');
  }
}
