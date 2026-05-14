import { hash, verify } from '@node-rs/argon2';

// @node-rs/argon2 defaults to Argon2id. OWASP-recommended parameters as of 2024.
const params = {
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export async function hashPassword(plain: string): Promise<string> {
  return hash(plain, params);
}

export async function verifyPassword(stored: string, plain: string): Promise<boolean> {
  try {
    return await verify(stored, plain);
  } catch {
    return false;
  }
}
