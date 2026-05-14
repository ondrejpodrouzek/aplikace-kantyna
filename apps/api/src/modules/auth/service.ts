import { and, eq, isNull, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import type { DbClient } from '../../db/client.js';
import { refreshTokens, tenants, users } from '../../db/schema.js';
import { DomainError } from '../../plugins/error-handler.js';
import { signToken, verifyToken, type JwtConfig, type SessionClaims } from './jwt.js';
import { verifyPassword } from './password.js';

export interface LoginInput {
  tenant?: string | undefined;
  email: string;
  password: string;
}

export interface SessionMeta {
  ipAddress?: string | null | undefined;
  userAgent?: string | null | undefined;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface LoginResult extends AuthTokens {
  userId: string;
  role: SessionClaims['role'];
  tenantId: string | null;
}

export class CredentialsError extends DomainError {
  constructor() {
    super(
      'https://errors.kantyna.app/auth/invalid-credentials',
      'Invalid credentials',
      401,
      'Email or password is incorrect.',
    );
  }
}

export class RefreshReuseError extends DomainError {
  constructor(
    public readonly userId: string,
    public readonly familyId: string,
  ) {
    super(
      'https://errors.kantyna.app/auth/refresh-reuse',
      'Refresh token reuse detected',
      401,
      'This refresh token has already been used. Session revoked. Please log in again.',
    );
  }
}

function refreshTtlSeconds(ttl: string): number {
  const m = /^(\d+)([smhd])$/.exec(ttl);
  if (!m) return 7 * 86_400;
  const n = Number(m[1]);
  switch (m[2]) {
    case 's': return n;
    case 'm': return n * 60;
    case 'h': return n * 3600;
    case 'd': return n * 86_400;
    default: return 7 * 86_400;
  }
}

function ttlToSeconds(ttl: string): number {
  const m = /^(\d+)([smhd])$/.exec(ttl);
  if (!m) return 900;
  const n = Number(m[1]);
  switch (m[2]) {
    case 's': return n;
    case 'm': return n * 60;
    case 'h': return n * 3600;
    case 'd': return n * 86_400;
    default: return 900;
  }
}

interface IssuedPair {
  accessToken: string;
  refreshToken: string;
  refreshJti: string;
  refreshFamilyId: string;
}

async function mintPair(
  cfg: JwtConfig,
  claims: { sub: string; tid: string | null; role: SessionClaims['role'] },
  familyId: string,
): Promise<IssuedPair> {
  const jti = uuidv7();
  const [accessToken, refreshToken] = await Promise.all([
    signToken('access', claims, cfg),
    signToken('refresh', claims, cfg, jti),
  ]);
  return { accessToken, refreshToken, refreshJti: jti, refreshFamilyId: familyId };
}

export async function login(
  db: DbClient,
  cfg: JwtConfig,
  input: LoginInput,
  meta: SessionMeta = {},
): Promise<LoginResult> {
  // The user table is RLS-protected; without a session we set the bootstrap
  // role so the lookup below is permitted. All other tenant-scoped tables
  // remain inaccessible from this transaction.
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.role', 'bootstrap', true)`);

    let tenantId: string | null = null;
    if (input.tenant) {
      const t = await tx.query.tenants.findFirst({ where: eq(tenants.slug, input.tenant) });
      if (!t) throw new CredentialsError();
      tenantId = t.id;
    }

    const tenantCondition = tenantId !== null ? eq(users.tenantId, tenantId) : isNull(users.tenantId);
    const user = await tx.query.users.findFirst({
      where: and(eq(users.email, input.email.toLowerCase()), tenantCondition),
    });
    if (!user || !user.active) throw new CredentialsError();

    const ok = await verifyPassword(user.passwordHash, input.password);
    if (!ok) throw new CredentialsError();

    await tx.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));

    const claims = { sub: user.id, tid: user.tenantId, role: user.role };
    const familyId = uuidv7();
    const pair = await mintPair(cfg, claims, familyId);

    const expiresAt = new Date(Date.now() + refreshTtlSeconds(cfg.refreshTtl) * 1000);
    await tx.insert(refreshTokens).values({
      jti: pair.refreshJti,
      userId: user.id,
      familyId,
      parentId: null,
      expiresAt,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    });

    return {
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      expiresIn: ttlToSeconds(cfg.accessTtl),
      userId: user.id,
      role: user.role,
      tenantId: user.tenantId,
    };
  });
}

export interface RefreshResult extends AuthTokens {
  userId: string;
  role: SessionClaims['role'];
  tenantId: string | null;
}

/**
 * Verify refresh token, rotate it, return new pair.
 *
 * Rotation rules (OAuth refresh-token rotation pattern):
 * - The JWT must verify and the jti must exist in `refresh_token`.
 * - If the row is already `used_at` set → token reuse. Revoke the whole
 *   family and throw RefreshReuseError. Caller (route) writes
 *   `auth.refresh_reuse_detected` to audit.
 * - If revoked → 401 (already invalidated).
 * - Otherwise mark used_at = now(), mint new pair sharing the family_id and
 *   chaining via parent_id.
 *
 * The whole sequence runs inside a transaction with SELECT … FOR UPDATE so
 * two concurrent refresh requests can't both succeed.
 */
/**
 * Best-effort logout: verify the refresh token, locate its row, revoke the
 * entire family. Always silent on invalid tokens — the cookie still gets
 * cleared in the route handler.
 */
export async function logout(
  db: DbClient,
  cfg: JwtConfig,
  refreshToken: string | null,
): Promise<void> {
  if (!refreshToken) return;
  let claims: SessionClaims;
  try {
    claims = await verifyToken('refresh', refreshToken, cfg);
  } catch {
    return;
  }
  if (!claims.jti) return;
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.role', 'bootstrap', true)`);
    const row = await tx.query.refreshTokens.findFirst({ where: eq(refreshTokens.jti, claims.jti!) });
    if (!row) return;
    await tx
      .update(refreshTokens)
      .set({ revokedAt: new Date(), revokedReason: 'logout' })
      .where(eq(refreshTokens.familyId, row.familyId));
  });
}

export function refreshCookieMaxAgeSeconds(cfg: JwtConfig): number {
  return refreshTtlSeconds(cfg.refreshTtl);
}

export async function refresh(
  db: DbClient,
  cfg: JwtConfig,
  refreshToken: string,
  meta: SessionMeta = {},
): Promise<RefreshResult> {
  let claims: SessionClaims;
  try {
    claims = await verifyToken('refresh', refreshToken, cfg);
  } catch {
    throw new DomainError(
      'https://errors.kantyna.app/auth/invalid-token',
      'Invalid or expired refresh token',
      401,
    );
  }

  const jti = claims.jti;
  if (!jti) {
    // Legacy tokens (issued before rotation existed) — reject so users re-login once.
    throw new DomainError(
      'https://errors.kantyna.app/auth/invalid-token',
      'Refresh token missing jti — please log in again',
      401,
    );
  }

  return db.transaction(async (tx) => {
    // Same bootstrap role as login — we need to read `user` (RLS) by id before
    // there's a session, and the refresh_token row is the trust boundary.
    await tx.execute(sql`SELECT set_config('app.role', 'bootstrap', true)`);

    const [row] = await tx
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.jti, jti))
      .for('update');

    if (!row) {
      throw new DomainError(
        'https://errors.kantyna.app/auth/invalid-token',
        'Unknown refresh token',
        401,
      );
    }
    if (row.revokedAt) {
      throw new DomainError(
        'https://errors.kantyna.app/auth/invalid-token',
        'Refresh token revoked',
        401,
      );
    }
    if (row.usedAt) {
      // Reuse detected — revoke every token sharing this family.
      await tx
        .update(refreshTokens)
        .set({ revokedAt: new Date(), revokedReason: 'reuse_detected' })
        .where(eq(refreshTokens.familyId, row.familyId));
      throw new RefreshReuseError(row.userId, row.familyId);
    }
    if (row.expiresAt.getTime() <= Date.now()) {
      throw new DomainError(
        'https://errors.kantyna.app/auth/invalid-token',
        'Refresh token expired',
        401,
      );
    }

    const user = await tx.query.users.findFirst({ where: eq(users.id, row.userId) });
    if (!user || !user.active) {
      throw new DomainError(
        'https://errors.kantyna.app/auth/invalid-token',
        'User no longer valid',
        401,
      );
    }

    // Mark old token used.
    await tx
      .update(refreshTokens)
      .set({ usedAt: new Date() })
      .where(eq(refreshTokens.id, row.id));

    const newClaims = { sub: user.id, tid: user.tenantId, role: user.role };
    const pair = await mintPair(cfg, newClaims, row.familyId);
    const expiresAt = new Date(Date.now() + refreshTtlSeconds(cfg.refreshTtl) * 1000);
    await tx.insert(refreshTokens).values({
      jti: pair.refreshJti,
      userId: user.id,
      familyId: row.familyId,
      parentId: row.id,
      expiresAt,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    });

    return {
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      expiresIn: ttlToSeconds(cfg.accessTtl),
      userId: user.id,
      role: user.role,
      tenantId: user.tenantId,
    };
  });
}
