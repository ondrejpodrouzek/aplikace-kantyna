import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../../src/modules/auth/password.js';

describe('password', () => {
  it('hash is not the plaintext', async () => {
    const hash = await hashPassword('correct horse battery staple');
    expect(hash).not.toContain('correct horse battery staple');
    expect(hash.startsWith('$argon2id$')).toBe(true);
  });

  it('verify returns true for the correct password', async () => {
    const hash = await hashPassword('password123');
    await expect(verifyPassword(hash, 'password123')).resolves.toBe(true);
  });

  it('verify returns false for a wrong password', async () => {
    const hash = await hashPassword('password123');
    await expect(verifyPassword(hash, 'wrong')).resolves.toBe(false);
  });

  it('verify returns false for a malformed hash instead of throwing', async () => {
    await expect(verifyPassword('not-a-hash', 'password123')).resolves.toBe(false);
  });
});
