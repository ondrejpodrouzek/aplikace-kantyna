import { config } from 'dotenv';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Side-effecting module: searches upward from process.cwd() for the first
 * `.env` it finds and loads it. Solves the npm workspaces gotcha where
 * `cwd` is `apps/api/` but the operator keeps a single `.env` in the
 * monorepo root.
 *
 * `dotenv` doesn't override variables already in process.env, so existing
 * shell exports still win.
 */
function findUp(name: string, startDir: string): string | null {
  let dir = startDir;
  // Bound the climb: never more than 10 ancestors.
  for (let i = 0; i < 10; i++) {
    const candidate = join(dir, name);
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

const envPath = findUp('.env', process.cwd());
if (envPath) {
  config({ path: envPath });
}
