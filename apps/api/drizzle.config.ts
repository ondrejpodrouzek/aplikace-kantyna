import './src/lib/load-env.js';
import { defineConfig } from 'drizzle-kit';

// generate (offline) only needs the schema; migrate/push need a live DATABASE_URL.
const url = process.env.DATABASE_URL ?? 'postgres://placeholder:placeholder@localhost:5432/placeholder';

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: { url },
  strict: true,
  verbose: true,
});
