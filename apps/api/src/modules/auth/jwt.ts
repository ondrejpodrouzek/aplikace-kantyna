import { SignJWT, jwtVerify, type JWTPayload } from 'jose';

const issuer = 'kantyna';
const audience = 'kantyna-api';

export type TokenKind = 'access' | 'refresh';

export interface SessionClaims extends JWTPayload {
  sub: string;
  tid: string | null;
  role: 'diner' | 'tenant_admin' | 'operator' | 'superadmin';
  kind: TokenKind;
}

export interface JwtConfig {
  accessSecret: string;
  refreshSecret: string;
  accessTtl: string;
  refreshTtl: string;
}

function secretBytes(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export async function signToken(
  kind: TokenKind,
  payload: Omit<SessionClaims, 'kind' | 'iat' | 'exp' | 'iss' | 'aud' | 'jti'>,
  cfg: JwtConfig,
  jti?: string,
): Promise<string> {
  const secret = kind === 'access' ? cfg.accessSecret : cfg.refreshSecret;
  const ttl = kind === 'access' ? cfg.accessTtl : cfg.refreshTtl;
  const builder = new SignJWT({ ...payload, kind })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(ttl);
  if (jti) builder.setJti(jti);
  return builder.sign(secretBytes(secret));
}

export async function verifyToken(
  kind: TokenKind,
  token: string,
  cfg: JwtConfig,
): Promise<SessionClaims> {
  const secret = kind === 'access' ? cfg.accessSecret : cfg.refreshSecret;
  const { payload } = await jwtVerify<SessionClaims>(token, secretBytes(secret), { issuer, audience });
  if (payload.kind !== kind) {
    throw new Error(`token kind mismatch: expected ${kind}, got ${String(payload.kind)}`);
  }
  return payload;
}
