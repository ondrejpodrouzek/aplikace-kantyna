import fp from 'fastify-plugin';
import { createDb, type DbClient } from '../db/client.js';

declare module 'fastify' {
  interface FastifyInstance {
    db: DbClient;
  }
}

export interface DbPluginOptions {
  databaseUrl: string;
}

export const dbPlugin = fp<DbPluginOptions>(
  async (app, opts) => {
    const { db, pool } = createDb(opts.databaseUrl);
    app.decorate('db', db);
    app.addHook('onClose', async () => {
      await pool.end();
    });
  },
  { name: 'db-plugin' },
);
