# Kantýna

Lunch ordering API for three tenants (companies). See the project plan for
domain language, architecture decisions, and roadmap.

## Stack

- Node.js 20+ / TypeScript (strict)
- Fastify 5
- PostgreSQL 16 + Drizzle ORM
- Zod for validation, Argon2id for password hashing, JWT for sessions
- Vitest for tests

## Layout

```
apps/
  api/        # HTTP API (Fastify)
  web/        # Diner SPA (Vite + React + TanStack Query/Router)
packages/
  (reserved for shared domain / contracts packages)
```

## Prerequisites

- Node 20+
- A PostgreSQL 16 instance reachable via `DATABASE_URL`
- A Redis 7 instance reachable via `REDIS_URL` (optional — see below)
  - Easiest: `docker compose up -d` brings up both Postgres and Redis
  - Or: install locally / use hosted (Neon for Postgres, Upstash for Redis)
  - If `REDIS_URL` is unset, queues and the background worker are disabled and
    the API still works — emails just aren't sent and recurring jobs don't run

## First-time setup

```bash
cp .env.example .env
# edit .env — generate real JWT secrets

npm install
npm run db:migrate
npm run db:seed
npm run dev
```

API listens on `http://localhost:3000`. Try:

```bash
curl http://localhost:3000/health

# Login as a diner (tenant slug required)
curl -X POST http://localhost:3000/api/v1/auth/login \
  -H 'content-type: application/json' \
  -d '{"tenant":"alfa","email":"diner@alfa.test","password":"password123"}'

# Login as the operator (no tenant slug)
curl -X POST http://localhost:3000/api/v1/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"operator@kantyna.test","password":"password123"}'
```

## Endpoints (so far)

Auth:
- `POST /api/v1/auth/login` — `{ tenant?, email, password }` → access + refresh
- `POST /api/v1/auth/refresh` — `{ refreshToken }` → new pair
- `GET /api/v1/me` — current user + tenant

Diner (role: `diner` / `tenant_admin`):
- `GET /api/v1/menu-days?from&to` — published menu days for the caller's tenant
- `GET /api/v1/menu-days/:date` — published menu for a single date

Diner orders (role: `diner`):
- `POST /api/v1/orders` — `{ lines: [{ menuItemId, qty }] }`. Optional `Idempotency-Key` header.
- `GET /api/v1/orders?from&to` — caller's own order history
- `GET /api/v1/orders/:id` — single order
- `DELETE /api/v1/orders/:id` — cancel (only before that menu day's cutoff)

Diner credits (role: `diner` / `tenant_admin`):
- `GET /api/v1/credits/balance` — current balance (integer haléře)
- `GET /api/v1/credits/ledger?from&to&limit` — append-only history, newest first

Operator (role: `operator` / `superadmin`):
- `POST /api/v1/admin/dishes` / `GET /api/v1/admin/dishes`
- `POST /api/v1/admin/menu-days` — plan one day for a tenant (with embedded items)
- `GET /api/v1/admin/menu-days?tenant&from&to`
- `POST /api/v1/admin/menu-days/:id/publish`
- `POST /api/v1/admin/topups` — `{ userId, amountCents, note? }`. Idempotency-Key honoured.
- `POST /api/v1/admin/credit-adjustments` — `{ userId, deltaCents, note }`. Any non-zero delta.
- `GET /api/v1/admin/reports/invoicing?tenant=alfa&month=2026-05` — per-user totals + tenant grand total for one calendar month (interpreted in the tenant's timezone)
- `GET /api/v1/admin/reports/cooking-list?date=2026-05-13` — per-dish portions across all tenants, with per-tenant breakdown

## Background jobs

Three BullMQ queues run inside the API process (set `WORKER_ENABLED=false`
on the API pod to split into a separate worker once you scale):

| Queue | Schedule | Purpose |
| --- | --- | --- |
| `cooking-list` | Daily 06:00 in `OPERATOR_TIMEZONE` | Aggregates today's confirmed orders across tenants and emails the cooking-list to `MAIL_OPERATOR`. |
| `cutoff-reminders` | Every 15 min | Finds menu days with `cutoff_at` in the next 2 h that haven't reminded yet, atomically claims them via `UPDATE … SET reminders_sent_at = now() WHERE … RETURNING id`, and emails diners who haven't ordered. |
| `order-confirmation` | On demand | Enqueued from `POST /orders`; sends a Czech-language summary to the diner. Stable `jobId = order-conf-<orderId>` makes the enqueue replay-safe. |

The mailer abstraction (`src/lib/mailer.ts`) has two transports:
- `console` (default in dev) — every send is logged via the Fastify logger, no real SMTP needed
- `smtp` — nodemailer with the `SMTP_*` envs

Tests inject a mock `Mailer` so they never touch real SMTP.

## Tenant isolation

Tenant-scoped tables (`menu_day`, `menu_item`, `order`, `order_line`) have
Postgres Row-Level Security enabled. Every request that touches them runs
inside `app.withTenantCtx(req, ...)`, which opens a transaction and sets
`app.tenant_id` + `app.role` session GUCs from the JWT. Policies pass when:

- `tenant_id` matches `app.tenant_id` (regular users), **or**
- `app.role` is `operator` / `superadmin` (cross-tenant management).

If the app layer forgets a `WHERE tenant_id = …`, RLS still filters the
result to the caller's tenant. The `orders` integration test exercises this
explicitly: an alfa-tenant diner submitting a beta-tenant `menuItemId` gets
`400 unknown item` because RLS hides the row.

Tables outside RLS (`tenant`, `user`, `dish`, `idempotency_key`) are filtered
in app code — those are accessed during auth/global flows.

## Credit ledger invariants

`credit_ledger` is append-only. Each row holds a `delta_cents` and the
`balance_cents` **after** applying that delta. Properties this enforces:

- The current balance is `SELECT balance_cents … ORDER BY created_at DESC
  LIMIT 1` — no scanning the whole history.
- All movements are auditable. Refunds appear as separate rows referencing
  the original `order_id` via `ref_id` — they never mutate the original
  debit.
- Concurrent writers for one user are serialised by
  `pg_advisory_xact_lock(hashtext(user_id))`, so balance computation cannot
  race. Different users do not block each other.
- The `credit_ledger` insert lives in the same transaction as the order
  insert / cancel update — order and ledger never diverge.

Negative balances are allowed (a diner can go into the red). Operator
sees this through the invoicing report; no hard block in MVP.

## API documentation

The OpenAPI 3.1 contract is generated from a Zod-backed registry at startup.

- **`GET /api/v1/openapi.json`** — machine-readable spec (for client codegen, contract tests, Postman import)
- **`GET /api/v1/docs`** — Swagger UI rendered from the spec
- `apps/api/tests/unit/openapi.test.ts` smoke-tests that the doc generates and contains the core paths

## Health endpoints

- **`GET /health/live`** — liveness probe, always 200 once the process boots; never touches Postgres or Redis. Use for k8s `livenessProbe`.
- **`GET /health`** — readiness probe, runs `SELECT 1` against Postgres and `PING` against Redis. Returns 503 with a per-check breakdown when any dependency is unreachable, so a load balancer drains traffic.

## Scripts

- `npm run dev` — start API with hot reload (`http://localhost:3000`)
- `npm run dev:web` — start the diner SPA (`http://localhost:5173`, proxies `/api/*` to the API)
- `npm run build` — workspace build (API typecheck + Vite production bundle)
- `npm run typecheck` — TS strict check across workspaces
- `npm run test` — Vitest
- `npm run db:generate` — generate Drizzle migration from schema diff
- `npm run db:migrate` — apply migrations
- `npm run db:seed` — seed three tenants and demo users

Inside `apps/api`:
- `npm run dev:worker --workspace=@kantyna/api` — run the background worker only (no HTTP listener)
- `npm run start:worker --workspace=@kantyna/api` — production worker entrypoint

### Try the SPA

```bash
# in two terminals
npm run dev        # API on :3000
npm run dev:web    # SPA on :5173
```

Open `http://localhost:5173`. Log in with:
- Firma slug: `alfa`, e-mail: `diner@alfa.test`, heslo: `password123`

You'll land on the menu, can order, see history, see your credit balance.

## Deploy

### Docker

`apps/api/Dockerfile` is a 3-stage build. Build once, run as either the HTTP
API or the background worker (same image, different `CMD`):

```bash
# Build
docker build -f apps/api/Dockerfile -t kantyna-api .

# Run API
docker run --rm -p 3000:3000 \
  -e DATABASE_URL=postgres://... \
  -e REDIS_URL=redis://... \
  -e JWT_ACCESS_SECRET=... -e JWT_REFRESH_SECRET=... \
  -e MAIL_TRANSPORT=smtp -e SMTP_HOST=... -e SMTP_PORT=587 \
  kantyna-api

# Run worker (override the default command)
docker run --rm \
  -e DATABASE_URL=... -e REDIS_URL=... -e JWT_ACCESS_SECRET=... -e JWT_REFRESH_SECRET=... \
  kantyna-api node apps/api/dist/worker.js
```

Set `WORKER_ENABLED=false` on the API container so it doesn't drain queues
when you have a dedicated worker container.

### Fly.io (sketch)

Two processes from one image (`fly.toml` snippet):

```toml
app = "kantyna"
primary_region = "ams"

[build]
  dockerfile = "apps/api/Dockerfile"

[processes]
  api = "node apps/api/dist/main.js"
  worker = "node apps/api/dist/worker.js"

[http_service]
  internal_port = 3000
  processes = ["api"]
  auto_stop_machines = false
  min_machines_running = 1

[[services.http_checks]]
  path = "/health"
  interval = "10s"
  timeout = "5s"
```

Use [Fly Postgres](https://fly.io/docs/postgres/) or Neon for the DB, and the
managed Upstash add-on for Redis. Set secrets with `fly secrets set ...`.

### Railway / Render

Similar pattern: one repo → two services from the same image, one running
`main.js`, the other `worker.js`. Both managed-DB providers are fine.

### Hosted DB checklist

- Postgres 16 with at least 1 GB and PITR / daily snapshots
- Connection limit ≥ 20 (pool max in `db/client.ts` is 10 per process)
- Redis 7 with persistence (`appendonly yes`) — BullMQ tolerates restarts but
  durability avoids losing scheduled jobs

## Production checklist

Before flipping DNS, walk this list:

- [ ] **Secrets generated**: `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are
      ≥ 64 random bytes each, set as platform secrets (not in any committed file).
- [ ] **Mail transport** is `smtp` with real credentials; send a test email
      from the operator account before launch.
- [ ] **Migrations applied** against the production DB (`npm run db:migrate`)
      and seed is **not** run there (production data only).
- [ ] **CORS** origin pinned to the production SPA host instead of `true`.
- [ ] **Backups**: PITR enabled on Postgres + tested restore once.
- [ ] **Healthcheck** wired to `/health` (not `/health/live`) so degraded
      instances are pulled from rotation.
- [ ] **Worker split**: at least one container running `worker.js`; verify
      the daily cooking-list and cutoff reminder jobs appear in BullMQ.
- [ ] **Monitoring**: route Fastify logs into your aggregator; set up alerts
      on `auth.refresh_reuse_detected` audit rows (token theft signal).
- [ ] **Allergen review**: every dish in the catalogue has explicit
      allergen tags. Wrong tag is a liability.
- [ ] **Time zone sanity**: `OPERATOR_TIMEZONE` and `tenant.timezone`
      reflect reality; daily jobs fire at the expected wall-clock time after
      DST transitions.
- [ ] **Rate limiting**: not implemented yet — fronting reverse proxy
      (Cloudflare / nginx) needs to enforce per-IP limits on `/auth/*`.
- [ ] **Refresh-token rotation** is live (it is); after a public launch,
      consider httpOnly cookies for refresh tokens instead of localStorage.

## Known limitations (future work)

- `user` and `tenant` tables aren't behind RLS — filtering is app-level only.
- No rate limiting in the app; rely on a fronting proxy.
- Operator UI doesn't yet have a menu day creation form — use the API directly.
- Tokens live in localStorage on the SPA. Reasonable for MVP, but moving to
  httpOnly cookies removes a class of XSS attack at the cost of CSRF setup.
