import type { Env } from '../../env.js';
import type { QueueBundle } from '../../lib/queue.js';

/**
 * Idempotent — BullMQ deduplicates repeatable jobs by their repeat options,
 * so calling this on every server start is safe and re-registers nothing.
 */
export async function scheduleRecurringJobs(queues: QueueBundle, env: Env): Promise<void> {
  await queues.cookingList.add(
    'daily',
    {},
    {
      // Every day at 06:00 in the operator's timezone.
      repeat: { pattern: '0 6 * * *', tz: env.OPERATOR_TIMEZONE },
      removeOnComplete: { age: 7 * 24 * 60 * 60, count: 50 },
      removeOnFail: { age: 30 * 24 * 60 * 60, count: 100 },
    },
  );

  await queues.cutoffReminders.add(
    'periodic',
    {},
    {
      // Every 15 minutes — the handler scans for menu_days due in the next 2h.
      repeat: { every: 15 * 60 * 1000 },
      removeOnComplete: { age: 24 * 60 * 60, count: 50 },
      removeOnFail: { age: 7 * 24 * 60 * 60, count: 100 },
    },
  );
}
