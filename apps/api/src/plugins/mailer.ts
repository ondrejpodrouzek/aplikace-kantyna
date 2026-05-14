import fp from 'fastify-plugin';
import type { Env } from '../env.js';
import { createMailer, type Mailer } from '../lib/mailer.js';

declare module 'fastify' {
  interface FastifyInstance {
    mailer: Mailer;
  }
}

export interface MailerPluginOptions {
  env: Env;
}

export const mailerPlugin = fp<MailerPluginOptions>(
  async (app, opts) => {
    const mailer = createMailer(opts.env, app.log);
    app.decorate('mailer', mailer);
    app.addHook('onClose', async () => {
      await mailer.close();
    });
  },
  { name: 'mailer-plugin' },
);
