import fp from 'fastify-plugin';
import type { FastifyRequest } from 'fastify';
import { withSystemCtx } from '../lib/system-ctx.js';
import { appendAuditEntry, type AuditEntryInput } from '../modules/audit/service.js';

declare module 'fastify' {
  interface FastifyInstance {
    /**
     * Fire-and-forget audit write. Failures are logged but never thrown —
     * audit is best-effort recording; the user-facing action must not depend
     * on it. Runs in its own transaction with operator role so RLS doesn't
     * reject writes from system contexts (login failure, refresh) that have
     * no JWT session.
     */
    audit: (req: FastifyRequest, input: AuditEntryInput) => Promise<void>;
  }
}

export const auditPlugin = fp(
  async (app) => {
    app.decorate('audit', async function (req: FastifyRequest, input: AuditEntryInput) {
      const filled: AuditEntryInput = {
        ...input,
        actorUserId: input.actorUserId ?? req.session?.sub ?? null,
        tenantId: input.tenantId ?? req.session?.tid ?? null,
        ipAddress: input.ipAddress ?? req.ip ?? null,
        userAgent:
          input.userAgent ??
          (typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null),
      };
      try {
        await withSystemCtx(app.db, (tx) => appendAuditEntry(tx, filled));
      } catch (err) {
        app.log.warn({ err, action: filled.action }, 'audit log write failed');
      }
    });
  },
  { name: 'audit-plugin', dependencies: ['db-plugin'] },
);
