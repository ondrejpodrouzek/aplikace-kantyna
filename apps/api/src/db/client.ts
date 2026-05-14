import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

export type DbClient = ReturnType<typeof drizzle<typeof schema>>;

// The transaction client (`tx` arg of db.transaction). Has the same query
// surface as DbClient but is bound to a transaction — required for tenant
// RLS context which depends on SET LOCAL.
export type TxClient = Parameters<Parameters<DbClient['transaction']>[0]>[0];

// Either the root client or a transaction client — service functions can be
// called from both contexts. Tenant-scoped tables practically require the tx
// (because of RLS context), but the type accepts either.
export type Db = DbClient | TxClient;

export interface DbHandle {
  db: DbClient;
  pool: pg.Pool;
}

export function createDb(databaseUrl: string): DbHandle {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 10 });
  const db = drizzle(pool, { schema });
  return { db, pool };
}

export { schema };
