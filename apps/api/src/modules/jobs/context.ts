import type { DbClient } from '../../db/client.js';
import type { Env } from '../../env.js';
import type { Mailer } from '../../lib/mailer.js';

export interface JobLogger {
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
}

export interface JobCtx {
  db: DbClient;
  mailer: Mailer;
  env: Env;
  log: JobLogger;
}
