import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { tenants } from '../../db/schema.js';
import type { Env } from '../../env.js';
import {
  CredentialsError,
  RefreshReuseError,
  login,
  logout,
  refresh,
  refreshCookieMaxAgeSeconds,
} from './service.js';

const REFRESH_COOKIE = 'kantyna_refresh';
const REFRESH_COOKIE_PATH = '/api/v1/auth';

const LoginBody = z.object({
  tenant: z.string().min(1).max(64).optional(),
  email: z.string().email().transform((s) => s.toLowerCase()),
  password: z.string().min(8).max(200),
});

const RefreshBody = z
  .object({
    // Body-based refresh is still accepted for non-browser clients (curl,
    // mobile, server-to-server). Browsers use the httpOnly cookie below.
    refreshToken: z.string().min(20).optional(),
  })
  .optional();

function reqMeta(req: FastifyRequest): { ipAddress: string | null; userAgent: string | null } {
  return {
    ipAddress: req.ip ?? null,
    userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
  };
}

function setRefreshCookie(reply: FastifyReply, env: Env, token: string, maxAgeSeconds: number): void {
  reply.setCookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    // 'lax' is sent on top-level navigation and on same-site fetches — enough
    // for SPA + API on the same registrable domain. Cross-registrable-domain
    // production deployments will need 'none' + secure + a separate CSRF token.
    sameSite: 'lax',
    path: REFRESH_COOKIE_PATH,
    maxAge: maxAgeSeconds,
  });
}

function clearRefreshCookie(reply: FastifyReply): void {
  reply.clearCookie(REFRESH_COOKIE, { path: REFRESH_COOKIE_PATH });
}

export interface AuthRoutesOptions {
  env: Env;
}

export const authRoutes: FastifyPluginAsync<AuthRoutesOptions> = async (app, opts) => {
  const { env } = opts;

  app.post('/login', { config: { rateLimit: app.tightRateLimit(5) } }, async (req, reply) => {
    const body = LoginBody.parse(req.body);
    const meta = reqMeta(req);
    try {
      const result = await login(app.db, app.jwtConfig, body, meta);
      setRefreshCookie(reply, env, result.refreshToken, refreshCookieMaxAgeSeconds(app.jwtConfig));
      await app.audit(req, {
        action: 'auth.login',
        actorUserId: result.userId,
        tenantId: result.tenantId,
        payload: { email: body.email },
      });
      reply.code(200).send({
        accessToken: result.accessToken,
        // Body still carries refresh for non-browser clients. Browsers can
        // ignore it; the cookie is the canonical store going forward.
        refreshToken: result.refreshToken,
        expiresIn: result.expiresIn,
        user: { id: result.userId, role: result.role, tenantId: result.tenantId },
      });
    } catch (err) {
      if (err instanceof CredentialsError) {
        let tenantId: string | null = null;
        if (body.tenant) {
          const t = await app.db.query.tenants.findFirst({ where: eq(tenants.slug, body.tenant) });
          tenantId = t?.id ?? null;
        }
        await app.audit(req, {
          action: 'auth.login_failed',
          tenantId,
          payload: { email: body.email, tenantSlug: body.tenant ?? null },
        });
      }
      throw err;
    }
  });

  app.post('/refresh', { config: { rateLimit: app.tightRateLimit(30) } }, async (req, reply) => {
    const body = RefreshBody.parse(req.body ?? {});
    const cookieToken = (req.cookies as Record<string, string | undefined>)[REFRESH_COOKIE];
    const refreshToken = body?.refreshToken ?? cookieToken;
    if (!refreshToken) {
      reply.code(400).type('application/problem+json').send({
        type: 'https://errors.kantyna.app/auth/missing-refresh',
        title: 'Missing refresh token',
        status: 400,
        detail: 'Provide refreshToken in body or via the kantyna_refresh cookie.',
      });
      return;
    }
    const meta = reqMeta(req);
    try {
      const result = await refresh(app.db, app.jwtConfig, refreshToken, meta);
      setRefreshCookie(reply, env, result.refreshToken, refreshCookieMaxAgeSeconds(app.jwtConfig));
      await app.audit(req, {
        action: 'auth.refresh',
        actorUserId: result.userId,
        tenantId: result.tenantId,
      });
      reply.code(200).send({
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        expiresIn: result.expiresIn,
      });
    } catch (err) {
      if (err instanceof RefreshReuseError) {
        // Reuse: clear the cookie so the client doesn't keep replaying it.
        clearRefreshCookie(reply);
        await app.audit(req, {
          action: 'auth.refresh_reuse_detected',
          actorUserId: err.userId,
          payload: { familyId: err.familyId },
        });
      }
      throw err;
    }
  });

  app.post('/logout', async (req, reply) => {
    const cookieToken = (req.cookies as Record<string, string | undefined>)[REFRESH_COOKIE];
    const rawBody = req.body as { refreshToken?: unknown } | null | undefined;
    const bodyToken = typeof rawBody?.refreshToken === 'string' ? rawBody.refreshToken : null;
    await logout(app.db, app.jwtConfig, cookieToken ?? bodyToken);
    clearRefreshCookie(reply);
    reply.code(204).send();
  });
};
