import fp from 'fastify-plugin';
import type { Env } from '../env.js';
import {
  createQueues,
  createWorkers,
  type QueueBundle,
  type WorkerBundle,
} from '../lib/queue.js';
import {
  cookingListJobHandler,
  type CookingListJobPayload,
} from '../modules/jobs/cooking-list-job.js';
import { cutoffRemindersJobHandler } from '../modules/jobs/cutoff-reminders-job.js';
import {
  orderConfirmationJobHandler,
  type OrderConfirmationPayload,
} from '../modules/jobs/order-confirmation-job.js';
import { scheduleRecurringJobs } from '../modules/jobs/scheduler.js';
import type { JobCtx } from '../modules/jobs/context.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** null when REDIS_URL is unset — enqueue calls become no-ops. */
    queues: QueueBundle | null;
  }
}

export interface QueuePluginOptions {
  env: Env;
}

export const queuePlugin = fp<QueuePluginOptions>(
  async (app, opts) => {
    const { env } = opts;

    if (!env.REDIS_URL) {
      app.log.warn('REDIS_URL not set — queues and worker disabled.');
      app.decorate('queues', null);
      return;
    }

    const queues = createQueues(env.REDIS_URL);
    app.decorate('queues', queues);

    let workers: WorkerBundle | null = null;
    if (env.WORKER_ENABLED) {
      const ctx: JobCtx = {
        db: app.db,
        mailer: app.mailer,
        env,
        log: app.log,
      };
      workers = createWorkers(env.REDIS_URL, {
        cookingList: async (job) =>
          cookingListJobHandler(ctx, job.data as CookingListJobPayload),
        cutoffReminders: async () => cutoffRemindersJobHandler(ctx),
        orderConfirmation: async (job) =>
          orderConfirmationJobHandler(ctx, job.data as OrderConfirmationPayload),
      });
      app.log.info('background worker started');
    } else {
      app.log.info('worker disabled (WORKER_ENABLED=false) — queues active but not draining');
    }

    await scheduleRecurringJobs(queues, env);
    app.log.info({ operatorTz: env.OPERATOR_TIMEZONE }, 'recurring jobs scheduled');

    app.addHook('onClose', async () => {
      if (workers) await workers.close();
      await queues.close();
    });
  },
  { name: 'queue-plugin', dependencies: ['db-plugin', 'mailer-plugin'] },
);
