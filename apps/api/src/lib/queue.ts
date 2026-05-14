import { Queue, Worker, type Job, type Processor } from 'bullmq';
import { Redis } from 'ioredis';

// Job names — keep them stable, BullMQ uses them as the routing key.
export const QUEUE_NAMES = {
  cookingList: 'cooking-list',
  cutoffReminders: 'cutoff-reminders',
  orderConfirmation: 'order-confirmation',
} as const;

export interface CookingListPayload {
  // Date in YYYY-MM-DD interpreted in OPERATOR_TIMEZONE.
  // Omit for "today" (the daily cron path).
  date?: string;
}

export interface CutoffRemindersPayload {
  // Empty — the periodic job scans all menu_days every run.
  _periodic?: true;
}

export interface OrderConfirmationPayload {
  orderId: string;
}

export interface QueueBundle {
  cookingList: Queue<CookingListPayload>;
  cutoffReminders: Queue<CutoffRemindersPayload>;
  orderConfirmation: Queue<OrderConfirmationPayload>;
  /** Shut down all queues + their Redis connection. */
  close: () => Promise<void>;
}

export interface WorkerBundle {
  workers: Worker[];
  close: () => Promise<void>;
}

export interface JobHandlers {
  cookingList: Processor<CookingListPayload>;
  cutoffReminders: Processor<CutoffRemindersPayload>;
  orderConfirmation: Processor<OrderConfirmationPayload>;
}

function makeConnection(redisUrl: string): Redis {
  // BullMQ requires maxRetriesPerRequest=null so commands don't time out during
  // long blocking calls (BRPOP, etc).
  return new Redis(redisUrl, { maxRetriesPerRequest: null });
}

export function createQueues(redisUrl: string): QueueBundle {
  const connection = makeConnection(redisUrl);
  const cookingList = new Queue<CookingListPayload>(QUEUE_NAMES.cookingList, { connection });
  const cutoffReminders = new Queue<CutoffRemindersPayload>(QUEUE_NAMES.cutoffReminders, { connection });
  const orderConfirmation = new Queue<OrderConfirmationPayload>(QUEUE_NAMES.orderConfirmation, { connection });
  return {
    cookingList,
    cutoffReminders,
    orderConfirmation,
    async close() {
      await Promise.all([cookingList.close(), cutoffReminders.close(), orderConfirmation.close()]);
      await connection.quit();
    },
  };
}

export function createWorkers(redisUrl: string, handlers: JobHandlers): WorkerBundle {
  const connection = makeConnection(redisUrl);
  const workers: Worker[] = [
    new Worker(QUEUE_NAMES.cookingList, handlers.cookingList, { connection, concurrency: 1 }),
    new Worker(QUEUE_NAMES.cutoffReminders, handlers.cutoffReminders, { connection, concurrency: 1 }),
    new Worker(QUEUE_NAMES.orderConfirmation, handlers.orderConfirmation, { connection, concurrency: 5 }),
  ];
  return {
    workers,
    async close() {
      await Promise.all(workers.map((w) => w.close()));
      await connection.quit();
    },
  };
}

export type AnyJob = Job<unknown>;
