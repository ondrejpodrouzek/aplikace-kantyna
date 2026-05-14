import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';

export const userRole = pgEnum('user_role', ['diner', 'tenant_admin', 'operator', 'superadmin']);
export const billingMode = pgEnum('billing_mode', ['per_user', 'company_invoice']);
export const orderStatus = pgEnum('order_status', ['pending', 'confirmed', 'cancelled']);
export const creditReason = pgEnum('credit_reason', ['topup', 'order', 'refund', 'adjust']);
export const auditAction = pgEnum('audit_action', [
  'auth.login',
  'auth.login_failed',
  'auth.refresh',
  'auth.refresh_reuse_detected',
  'topup',
  'credit_adjust',
  'menu_day.publish',
  'order.place',
  'order.cancel',
]);

// Policy expression shared by every tenant-scoped table.
// - Operator / superadmin bypass tenant filter (they manage cross-tenant).
// - Everyone else must have a matching app.tenant_id set in the session.
// - If neither setting is configured, the row is invisible — RLS is fail-closed.
const tenantPolicySql = sql`
  tenant_id::text = current_setting('app.tenant_id', true)
  OR current_setting('app.role', true) IN ('operator', 'superadmin')
`;

// User-table policy. Differs from tenant-scoped tables in two ways:
//   1. Tenant_id IS NULL rows (operator / superadmin accounts) are hidden
//      from regular users — only the privileged roles see them.
//   2. The `bootstrap` role is allowed so /auth/login can look up a user
//      by (tenant_slug, email) before any session is established.
const userPolicySql = sql`
  (tenant_id IS NOT NULL AND tenant_id::text = current_setting('app.tenant_id', true))
  OR current_setting('app.role', true) IN ('bootstrap', 'operator', 'superadmin')
`;

export const tenants = pgTable('tenant', {
  id: uuid('id').primaryKey().$defaultFn(() => uuidv7()),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  cutoffDefault: time('cutoff_default').notNull().default('10:00'),
  timezone: text('timezone').notNull().default('Europe/Prague'),
  billingMode: billingMode('billing_mode').notNull().default('per_user'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const users = pgTable(
  'user',
  {
    id: uuid('id').primaryKey().$defaultFn(() => uuidv7()),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'restrict' }),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    name: text('name').notNull(),
    role: userRole('role').notNull().default('diner'),
    active: boolean('active').notNull().default(true),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('user_email_per_tenant')
      .on(t.tenantId, t.email)
      .where(sql`${t.tenantId} IS NOT NULL`),
    uniqueIndex('user_email_global')
      .on(t.email)
      .where(sql`${t.tenantId} IS NULL`),
    pgPolicy('user_tenant_isolation', {
      as: 'permissive',
      for: 'all',
      to: 'public',
      using: userPolicySql,
      withCheck: userPolicySql,
    }),
  ],
).enableRLS();

export const dishes = pgTable('dish', {
  id: uuid('id').primaryKey().$defaultFn(() => uuidv7()),
  name: text('name').notNull(),
  description: text('description'),
  allergens: text('allergens').array().notNull().default(sql`'{}'::text[]`),
  nutrition: jsonb('nutrition'),
  defaultPriceCents: integer('default_price_cents').notNull(),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const menuDays = pgTable(
  'menu_day',
  {
    id: uuid('id').primaryKey().$defaultFn(() => uuidv7()),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'restrict' }),
    date: date('date').notNull(),
    cutoffAt: timestamp('cutoff_at', { withTimezone: true }).notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    // Set when the cutoff-reminders job has dispatched emails for this day.
    // Atomic UPDATE … SET reminders_sent_at = now() WHERE id = ? AND reminders_sent_at IS NULL
    // RETURNING id   — claim pattern, prevents double-sending under concurrent runs.
    remindersSentAt: timestamp('reminders_sent_at', { withTimezone: true }),
    holidayReason: text('holiday_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('menu_day_tenant_date').on(t.tenantId, t.date),
    pgPolicy('menu_day_tenant_isolation', {
      as: 'permissive',
      for: 'all',
      to: 'public',
      using: tenantPolicySql,
      withCheck: tenantPolicySql,
    }),
  ],
).enableRLS();

// menu_item has a denormalized tenant_id so RLS policies can compare directly
// without joining through menu_day. App layer copies it from the parent on insert.
export const menuItems = pgTable(
  'menu_item',
  {
    id: uuid('id').primaryKey().$defaultFn(() => uuidv7()),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'restrict' }),
    menuDayId: uuid('menu_day_id').notNull().references(() => menuDays.id, { onDelete: 'cascade' }),
    dishId: uuid('dish_id').notNull().references(() => dishes.id, { onDelete: 'restrict' }),
    priceCents: integer('price_cents').notNull(),
    capacity: integer('capacity'),
    position: integer('position').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('menu_item_dish_per_day').on(t.menuDayId, t.dishId),
    pgPolicy('menu_item_tenant_isolation', {
      as: 'permissive',
      for: 'all',
      to: 'public',
      using: tenantPolicySql,
      withCheck: tenantPolicySql,
    }),
  ],
).enableRLS();

export const orders = pgTable(
  'order',
  {
    id: uuid('id').primaryKey().$defaultFn(() => uuidv7()),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'restrict' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
    status: orderStatus('status').notNull().default('confirmed'),
    totalCents: integer('total_cents').notNull(),
    placedAt: timestamp('placed_at', { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    pgPolicy('order_tenant_isolation', {
      as: 'permissive',
      for: 'all',
      to: 'public',
      using: tenantPolicySql,
      withCheck: tenantPolicySql,
    }),
  ],
).enableRLS();

export const orderLines = pgTable(
  'order_line',
  {
    id: uuid('id').primaryKey().$defaultFn(() => uuidv7()),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'restrict' }),
    orderId: uuid('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
    menuItemId: uuid('menu_item_id').notNull().references(() => menuItems.id, { onDelete: 'restrict' }),
    qty: integer('qty').notNull().default(1),
    unitPriceCents: integer('unit_price_cents').notNull(),
    dishNameSnapshot: text('dish_name_snapshot').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    pgPolicy('order_line_tenant_isolation', {
      as: 'permissive',
      for: 'all',
      to: 'public',
      using: tenantPolicySql,
      withCheck: tenantPolicySql,
    }),
  ],
).enableRLS();

// credit_ledger is append-only. Each row is one balance-changing event with
// a `delta_cents` and the `balance_cents` AFTER applying it. The latest row
// for a (tenant_id, user_id) is the source of truth for the balance.
// Inserts are serialized per user via pg_advisory_xact_lock so concurrent
// writers can't pick the same prev-balance and corrupt the chain.
export const creditLedger = pgTable(
  'credit_ledger',
  {
    id: uuid('id').primaryKey().$defaultFn(() => uuidv7()),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'restrict' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
    deltaCents: integer('delta_cents').notNull(),
    balanceCents: integer('balance_cents').notNull(),
    reason: creditReason('reason').notNull(),
    refId: uuid('ref_id'),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Latest balance lookup: ORDER BY created_at DESC LIMIT 1 per user.
    // Drizzle generates a regular btree; Postgres can scan it backwards for DESC.
    index('credit_ledger_user_created').on(t.userId, t.createdAt),
    pgPolicy('credit_ledger_tenant_isolation', {
      as: 'permissive',
      for: 'all',
      to: 'public',
      using: tenantPolicySql,
      withCheck: tenantPolicySql,
    }),
  ],
).enableRLS();

// audit_log records who did what when. Append-only, never updated. RLS so
// tenant_admin sees only their tenant; operator/superadmin sees everything.
// `tenant_id` is nullable because some actions (operator login from a
// no-tenant account) don't have one — the policy explicitly allows NULL rows
// to be read by operator/superadmin and hides them from regular users.
export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().$defaultFn(() => uuidv7()),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: auditAction('action').notNull(),
    entity: text('entity'),
    entityId: uuid('entity_id'),
    payload: jsonb('payload'),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('audit_log_tenant_created').on(t.tenantId, t.createdAt),
    index('audit_log_actor_created').on(t.actorUserId, t.createdAt),
    pgPolicy('audit_log_tenant_isolation', {
      as: 'permissive',
      for: 'all',
      to: 'public',
      using: sql`
        (tenant_id IS NOT NULL AND tenant_id::text = current_setting('app.tenant_id', true))
        OR current_setting('app.role', true) IN ('operator', 'superadmin')
      `,
      withCheck: sql`
        (tenant_id IS NOT NULL AND tenant_id::text = current_setting('app.tenant_id', true))
        OR current_setting('app.role', true) IN ('operator', 'superadmin')
      `,
    }),
  ],
).enableRLS();

// refresh_token: persistent record of each issued refresh token. We track
// rotation chains so a stolen-and-replayed token can be detected.
//   - `family_id` groups every token derived from one initial login. When a
//     token marked `used_at` is presented again, we revoke the whole family.
//   - `parent_id` chains the rotation in order for forensics.
//   - `jti` is the JWT id stored as the token's `jti` claim — what the
//     /auth/refresh endpoint looks up. Unique so duplicates are impossible.
export const refreshTokens = pgTable(
  'refresh_token',
  {
    id: uuid('id').primaryKey().$defaultFn(() => uuidv7()),
    jti: text('jti').notNull().unique(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    familyId: uuid('family_id').notNull(),
    parentId: uuid('parent_id'),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedReason: text('revoked_reason'),
    userAgent: text('user_agent'),
    ipAddress: text('ip_address'),
  },
  (t) => [
    index('refresh_token_family').on(t.familyId),
    index('refresh_token_user').on(t.userId, t.issuedAt),
  ],
);

// idempotency_keys: stores the request hash + cached response per key.
// No RLS — looked up by user_id directly, and replay protection works the same
// regardless of tenant context. The user_id FK is the trust boundary.
export const idempotencyKeys = pgTable('idempotency_key', {
  key: text('key').notNull(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  requestHash: text('request_hash').notNull(),
  responseStatus: integer('response_status'),
  responseBody: jsonb('response_body'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
}, (t) => ({
  pk: uniqueIndex('idempotency_key_pk').on(t.userId, t.key),
}));

export type Tenant = typeof tenants.$inferSelect;
export type NewTenant = typeof tenants.$inferInsert;
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Dish = typeof dishes.$inferSelect;
export type NewDish = typeof dishes.$inferInsert;
export type MenuDay = typeof menuDays.$inferSelect;
export type NewMenuDay = typeof menuDays.$inferInsert;
export type MenuItem = typeof menuItems.$inferSelect;
export type NewMenuItem = typeof menuItems.$inferInsert;
export type Order = typeof orders.$inferSelect;
export type NewOrder = typeof orders.$inferInsert;
export type OrderLine = typeof orderLines.$inferSelect;
export type NewOrderLine = typeof orderLines.$inferInsert;
export type IdempotencyKey = typeof idempotencyKeys.$inferSelect;
export type CreditEntry = typeof creditLedger.$inferSelect;
export type NewCreditEntry = typeof creditLedger.$inferInsert;
export type AuditEntry = typeof auditLog.$inferSelect;
export type NewAuditEntry = typeof auditLog.$inferInsert;
export type RefreshToken = typeof refreshTokens.$inferSelect;
export type NewRefreshToken = typeof refreshTokens.$inferInsert;
export type AuditAction = (typeof auditAction.enumValues)[number];
