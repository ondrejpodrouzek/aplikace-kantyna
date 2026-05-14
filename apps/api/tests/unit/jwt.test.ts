import { describe, expect, it } from 'vitest';
import { signToken, verifyToken, type JwtConfig } from '../../src/modules/auth/jwt.js';

const cfg: JwtConfig = {
  accessSecret: 'a'.repeat(64),
  refreshSecret: 'b'.repeat(64),
  accessTtl: '15m',
  refreshTtl: '7d',
};

const claims = { sub: '0190f00f-aaaa-7000-8000-000000000001', tid: null, role: 'operator' as const };

describe('jwt', () => {
  it('signs and verifies an access token round-trip', async () => {
    const token = await signToken('access', claims, cfg);
    const decoded = await verifyToken('access', token, cfg);
    expect(decoded.sub).toBe(claims.sub);
    expect(decoded.role).toBe('operator');
    expect(decoded.kind).toBe('access');
  });

  it('rejects an access token verified as refresh (kind mismatch)', async () => {
    const token = await signToken('access', claims, cfg);
    await expect(verifyToken('refresh', token, cfg)).rejects.toThrow();
  });

  it('rejects a token signed with a different secret', async () => {
    const token = await signToken('access', claims, cfg);
    const otherCfg: JwtConfig = { ...cfg, accessSecret: 'z'.repeat(64) };
    await expect(verifyToken('access', token, otherCfg)).rejects.toThrow();
  });
});
