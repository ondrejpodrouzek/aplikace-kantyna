import fp from 'fastify-plugin';
import type { FastifyPluginAsync, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { DomainError } from './error-handler.js';
import { type JwtConfig, type SessionClaims, verifyToken } from '../modules/auth/jwt.js';

export type UserRole = SessionClaims['role'];

declare module 'fastify' {
  interface FastifyInstance {
    jwtConfig: JwtConfig;
    authenticate: preHandlerAsyncHookHandler;
    requireRole: (...roles: UserRole[]) => preHandlerAsyncHookHandler;
  }
  interface FastifyRequest {
    session: SessionClaims;
  }
}

const plugin: FastifyPluginAsync<JwtConfig> = async (app, opts) => {
  app.decorate('jwtConfig', opts);

  const authenticate: preHandlerAsyncHookHandler = async function (req: FastifyRequest) {
    const header = req.headers.authorization;
    if (!header || !header.toLowerCase().startsWith('bearer ')) {
      throw new DomainError(
        'https://errors.kantyna.app/auth/missing-token',
        'Missing bearer token',
        401,
        'Provide an Authorization: Bearer <token> header.',
      );
    }
    const token = header.slice('bearer '.length).trim();
    try {
      const claims = await verifyToken('access', token, opts);
      req.session = claims;
    } catch (err) {
      throw new DomainError(
        'https://errors.kantyna.app/auth/invalid-token',
        'Invalid or expired token',
        401,
        err instanceof Error ? err.message : undefined,
      );
    }
  };
  app.decorate('authenticate', authenticate);

  app.decorate('requireRole', function requireRole(...roles: UserRole[]): preHandlerAsyncHookHandler {
    return async function (req) {
      // Idempotent: authenticate runs only once even if chained.
      if (!req.session) await authenticate.call(this, req, {} as never);
      if (!roles.includes(req.session.role)) {
        throw new DomainError(
          'https://errors.kantyna.app/auth/forbidden',
          'Forbidden',
          403,
          `Required role: ${roles.join(' or ')}.`,
        );
      }
    };
  });
};

export const authPlugin = fp(plugin, { name: 'auth-plugin' });
