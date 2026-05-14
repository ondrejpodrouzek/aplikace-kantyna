# Database schema

11 tables in PostgreSQL, defined with Drizzle ORM. UUID v7 primary keys.
Row-Level Security on every tenant-scoped table for hard tenant isolation.

- Source of truth: [`apps/api/src/db/schema.ts`](../apps/api/src/db/schema.ts)
- Migrations: [`apps/api/drizzle/`](../apps/api/drizzle/)

## ER diagram

```
                    ┌─────────────┐
                    │   tenant    │ ◄────────────┐
                    │─────────────│              │
                    │ id (PK)     │              │ tenant_id
                    │ slug uniq   │              │ (denormalised in
                    │ name        │              │  every tenant-scoped
                    │ cutoff_def  │              │  table)
                    │ timezone    │              │
                    │ billing     │              │
                    └─────────────┘              │
                          ▲                      │
                          │                      │
        ┌─────────────────┼─────────────────┐    │
        │                 │                 │    │
   ┌────┴─────┐     ┌─────┴────┐      ┌─────┴────┴───┐
   │   user   │     │ menu_day │      │     dish     │
   │──────────│     │──────────│      │──────────────│
   │ id (PK)  │     │ id (PK)  │      │ id (PK)      │
   │ tenant_id│     │ tenant_id│      │ name         │
   │ email    │     │ date     │      │ description  │
   │ pwd_hash │     │ cutoff_at│      │ allergens[]  │
   │ name     │     │ pub'd_at │      │ nutrition    │
   │ role     │     │ remind_at│      │ price_cents  │
   │ active   │     │ holiday  │      │ active       │
   └──────────┘     └──────────┘      └──────────────┘
        ▲                ▲                    ▲
        │                │                    │
        │                │     ┌──────────────┘
        │                │     │
        │           ┌────┴─────┴───┐
        │           │  menu_item   │
        │           │──────────────│
        │           │ id (PK)      │
        │           │ tenant_id    │
        │           │ menu_day_id  │
        │           │ dish_id      │
        │           │ price_cents  │
        │           │ capacity     │
        │           │ position     │
        │           └──────────────┘
        │                  ▲
        │                  │
   ┌────┴───────┐    ┌─────┴───────┐
   │   order    │◄───┤ order_line  │
   │────────────│    │─────────────│
   │ id (PK)    │    │ id (PK)     │
   │ tenant_id  │    │ tenant_id   │
   │ user_id ───┘    │ order_id    │
   │ status     │    │ menu_item_id│
   │ total_cents│    │ qty         │
   │ placed_at  │    │ unit_price  │
   │ cancelled  │    │ dish_name❄  │ (snapshot)
   └────────────┘    └─────────────┘

   ┌───────────────┐    ┌──────────────────┐    ┌───────────────────┐
   │ credit_ledger │    │   audit_log      │    │  refresh_token    │
   │───────────────│    │──────────────────│    │───────────────────│
   │ id (PK)       │    │ id (PK)          │    │ id (PK)           │
   │ tenant_id     │    │ tenant_id (NULL) │    │ jti uniq          │
   │ user_id       │    │ actor_user_id    │    │ user_id           │
   │ delta_cents   │    │ action           │    │ family_id         │
   │ balance_cents │    │ entity, ent_id   │    │ parent_id         │
   │ reason        │    │ payload (jsonb)  │    │ issued/expires/   │
   │ ref_id, note  │    │ ip, user_agent   │    │  used_at/revoked  │
   └───────────────┘    └──────────────────┘    └───────────────────┘
   append-only          append-only             rotation chain

   ┌──────────────────────┐
   │   idempotency_key    │   (no RLS — looked up by user_id)
   │──────────────────────│
   │ key + user_id (PK)   │
   │ request_hash         │
   │ response_status/body │
   └──────────────────────┘
```

## Tables

| Table | Purpose | Notable details |
|---|---|---|
| `tenant` | One company (Alfa, Beta, Gama) | `slug` unique, default cutoff 10:00, timezone, billing mode (`per_user` / `company_invoice`) |
| `user` | Account — diner / tenant_admin / operator / superadmin | Operators and superadmins have `tenant_id = NULL`. Email is unique **per tenant**, NULL-tenant accounts are unique globally |
| `dish` | Cross-tenant dish catalogue | Allergens as `text[]`, nutrition as `jsonb`, `default_price_cents` |
| `menu_day` | One day's menu for one tenant | Unique `(tenant_id, date)`. `cutoff_at` is the order deadline. `published_at = NULL` keeps it invisible. `reminders_sent_at` is a claim flag |
| `menu_item` | A specific dish on a specific day | Snapshot `price_cents` (independent from `dish.default_price_cents`), optional `capacity` |
| `order` | Order header | `status`: pending / confirmed / cancelled. `total_cents` is the sum of lines at order time |
| `order_line` | Line item of an order | **Snapshot** `unit_price_cents` and `dish_name_snapshot` — history stays correct even if price/name change later |
| `credit_ledger` | Append-only credit account per diner | Each row = `delta_cents` + `balance_cents` after. Concurrent writes serialised via `pg_advisory_xact_lock(user_id)` |
| `audit_log` | Who did what when | Append-only. Actions: login, login_failed, refresh, refresh_reuse, topup, credit_adjust, menu publish, order place/cancel |
| `refresh_token` | Per-token record for JWT rotation | `family_id` chains tokens from one login. `used_at` marks rotation; replaying a used token revokes the whole family (theft detection) |
| `idempotency_key` | Cached responses for the `Idempotency-Key` header | PK `(user_id, key)`. Same key + same body returns the cached response, different body returns 422 |

## Enums

```
user_role       diner | tenant_admin | operator | superadmin
billing_mode    per_user | company_invoice
order_status    pending | confirmed | cancelled
credit_reason   topup | order | refund | adjust
audit_action    auth.login | auth.login_failed | auth.refresh
                | auth.refresh_reuse_detected | topup | credit_adjust
                | menu_day.publish | order.place | order.cancel
```

## Design patterns

### Tenant isolation via RLS

Every tenant-scoped table has a `pgPolicy` that compares the row's `tenant_id`
against `current_setting('app.tenant_id')`. Operators and superadmins bypass
the filter via `current_setting('app.role') IN ('operator','superadmin')`.

Fail-closed: if the session sets neither GUC, the row is invisible. Forgetting
a `WHERE tenant_id = …` in the application layer is therefore not a tenant
leak — RLS still filters the result. The `orders` integration test exercises
this explicitly: an Alfa diner submitting a Beta `menuItemId` gets `400
unknown item` because RLS hides the row before the join.

The `tenant_ctx` plugin opens a transaction per request, sets `app.tenant_id`
and `app.role` from the JWT claims, runs the handler, and the GUCs reset on
commit/rollback.

### Denormalised `tenant_id`

Every tenant-scoped table carries `tenant_id` directly so the RLS policy can
compare row-local without joining through a parent. The application layer
copies it from the parent on insert (e.g. `menu_item.tenant_id` from
`menu_day.tenant_id`).

### Snapshot of historical values

`order_line.unit_price_cents` and `dish_name_snapshot` are written at order
time. Later price changes in `dish` or `menu_item` do not retroactively
change issued orders or invoicing reports.

### Append-only ledger

`credit_ledger` is never updated. Current balance =
`SELECT balance_cents … ORDER BY created_at DESC LIMIT 1` per
`(tenant_id, user_id)`. The `credit_ledger_user_created` index supports a
backward index scan, so the balance lookup is O(log n).

Refunds appear as new rows referencing the original `order_id` via `ref_id` —
the original debit is never mutated. Concurrent inserts for one user are
serialised by `pg_advisory_xact_lock(hashtext(user_id))`, so balance
computation cannot race. The ledger insert lives in the same transaction as
the order insert/cancel, so order and ledger never diverge.

### Refresh token rotation with theft detection

JWT `jti` maps 1:1 to `refresh_token.jti`. On rotation, the old row is marked
`used_at = now()` and a new token is issued with `parent_id = old.id` and the
same `family_id`. If the same `jti` is presented twice, the entire `family_id`
is revoked (`auth.refresh_reuse_detected` audit event) — assume token theft.

### UUID v7 primary keys

The [`uuid`](https://www.npmjs.com/package/uuid) `v7` function generates
time-sortable UUIDs. Better B-tree locality than v4 (sequential inserts hit
the same hot leaf), no collision risk like serial IDs, no central sequence
contention.

### Idempotency on POST `/orders` and POST `/admin/topups`

Clients pass `Idempotency-Key: <uuid>`. Same key + same request body returns
the cached response. Same key + different body returns 422 (key reuse with
divergent intent). Cleanup of old keys is a future job — for now the table
just grows.

## Inspecting the live database

The seed creates 3 tenants, 8 users, 6 dishes, 5 published menu days per
tenant, and 200 Kč starter credit per diner. Quick look:

```bash
psql "$DATABASE_URL" -c "\dt"
psql "$DATABASE_URL" -c "\d+ menu_day"
psql "$DATABASE_URL" -c "SELECT slug, name, billing_mode FROM tenant;"
```

Or open the database in pgAdmin / DBeaver and use the built-in ERD generator
to render an interactive diagram of the live schema.
