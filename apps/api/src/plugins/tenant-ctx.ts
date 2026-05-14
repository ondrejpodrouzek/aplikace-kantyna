import fp from 'fastify-plugin';
import type { FastifyRequest } from 'fastify';
import { sql } from 'drizzle-orm';
import type { TxClient } from '../db/client.js';

declare module 'fastify' {
  interface FastifyInstance {
    /**
     * Run a callback inside a transaction whose Postgres session has
     * `app.tenant_id` and `app.role` set from the request's JWT session.
     * Tenant-scoped tables enforce isolation via RLS — anything done with
     * the bare `app.db` outside this helper will be denied by policy.
     */
    withTenantCtx: <T>(req: FastifyRequest, fn: (tx: TxClient) => Promise<T>) => Promise<T>;
  }
}

export const tenantCtxPlugin = fp(
  async (app) => {
    app.decorate('withTenantCtx', async function <T>(
      req: FastifyRequest,
      fn: (tx: TxClient) => Promise<T>,
    ): Promise<T> {
      const tid = req.session?.tid ?? '';
      const role = req.session?.role ?? '';
      return app.db.transaction(async (tx) => {
        // set_config(..., is_local=true) is equivalent to SET LOCAL but
        // safe with parameterised values (no string interpolation into SQL).
        await tx.execute(sql`SELECT set_config('app.tenant_id', ${tid}, true)`);
        await tx.execute(sql`SELECT set_config('app.role', ${role}, true)`);
        return fn(tx);
      });
    });
  },
  { name: 'tenant-ctx-plugin', dependencies: ['db-plugin', 'auth-plugin'] },
);
