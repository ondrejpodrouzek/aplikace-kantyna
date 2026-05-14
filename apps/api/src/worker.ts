import pino from 'pino';
import { loadEnv } from './env.js';
import { createDb } from './db/client.js';
import { createMailer } from './lib/mailer.js';
import { createQueues, createWorkers, type WorkerBundle, type QueueBundle } from './lib/queue.js';
import {
  cookingListJobHandler,
  type CookingListJobPayload,
} from './modules/jobs/cooking-list-job.js';
import { cutoffRemindersJobHandler } from './modules/jobs/cutoff-reminders-job.js';
import {
  orderConfirmationJobHandler,
  type OrderConfirmationPayload,
} from './modules/jobs/order-confirmation-job.js';
import { scheduleRecurringJobs } from './modules/jobs/scheduler.js';
import type { JobCtx } from './modules/jobs/context.js';

async function main(): Promise<void> {
  const env = loadEnv();
  if (!env.REDIS_URL) {
    throw new Error('Worker requires REDIS_URL to be set.');
  }

  const log = pino({
    level: env.LOG_LEVEL,
    ...(env.NODE_ENV === 'development'
      ? { transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss.l', ignore: 'pid,hostname' } } }
      : {}),
  });
  log.info({ pid: process.pid, redis: !!env.REDIS_URL }, 'worker boot');

  const { db, pool } = createDb(env.DATABASE_URL);
  const mailer = createMailer(env, log);
  const queues: QueueBundle = createQueues(env.REDIS_URL);

  const ctx: JobCtx = { db, mailer, env, log };
  const workers: WorkerBundle = createWorkers(env.REDIS_URL, {
    cookingList: async (job) => cookingListJobHandler(ctx, job.data as CookingListJobPayload),
    cutoffReminders: async () => cutoffRemindersJobHandler(ctx),
    orderConfirmation: async (job) =>
      orderConfirmationJobHandler(ctx, job.data as OrderConfirmationPayload),
  });

  await scheduleRecurringJobs(queues, env);
  log.info({ operatorTz: env.OPERATOR_TIMEZONE }, 'recurring jobs scheduled, worker ready');

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info({ signal }, 'worker shutting down');
    try {
      await workers.close();
      await queues.close();
      await mailer.close();
      await pool.end();
      process.exit(0);
    } catch (err) {
      log.error({ err }, 'worker shutdown error');
      process.exit(1);
    }
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('worker failed to start:', err);
  process.exit(1);
});
