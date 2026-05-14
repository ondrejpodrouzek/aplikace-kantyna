import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { auditLog, tenants, users, type AuditAction } from '../../db/schema.js';

export interface AuditEntryInput {
  tenantId?: string | null | undefined;
  actorUserId?: string | null | undefined;
  action: AuditAction;
  entity?: string | null | undefined;
  entityId?: string | null | undefined;
  payload?: unknown;
  ipAddress?: string | null | undefined;
  userAgent?: string | null | undefined;
}

export async function appendAuditEntry(db: Db, input: AuditEntryInput): Promise<void> {
  await db.insert(auditLog).values({
    tenantId: input.tenantId ?? null,
    actorUserId: input.actorUserId ?? null,
    action: input.action,
    entity: input.entity ?? null,
    entityId: input.entityId ?? null,
    payload: (input.payload ?? null) as never,
    ipAddress: input.ipAddress ?? null,
    userAgent: input.userAgent ?? null,
  });
}

export interface AuditListFilter {
  tenantSlug?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  action?: AuditAction | undefined;
  actorUserId?: string | undefined;
  limit?: number;
}

export interface AuditEntryView {
  id: string;
  tenantId: string | null;
  tenantSlug: string | null;
  actorUserId: string | null;
  actorName: string | null;
  action: AuditAction;
  entity: string | null;
  entityId: string | null;
  payload: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: Date;
}

export async function listAuditEntries(
  db: Db,
  filter: AuditListFilter,
): Promise<AuditEntryView[]> {
  let tenantId: string | undefined;
  if (filter.tenantSlug) {
    const t = await db.query.tenants.findFirst({ where: eq(tenants.slug, filter.tenantSlug) });
    if (!t) return [];
    tenantId = t.id;
  }

  const conditions = [
    tenantId ? eq(auditLog.tenantId, tenantId) : undefined,
    filter.action ? eq(auditLog.action, filter.action) : undefined,
    filter.actorUserId ? eq(auditLog.actorUserId, filter.actorUserId) : undefined,
    filter.from ? gte(auditLog.createdAt, new Date(filter.from)) : undefined,
    filter.to ? lte(auditLog.createdAt, new Date(`${filter.to}T23:59:59.999Z`)) : undefined,
  ].filter((c): c is NonNullable<typeof c> => c !== undefined);

  const rows = await db
    .select()
    .from(auditLog)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(filter.limit ?? 100);

  if (rows.length === 0) return [];

  // Hydrate tenant slug + actor name in a batch.
  const tenantIds = [...new Set(rows.map((r) => r.tenantId).filter((id): id is string => id !== null))];
  const actorIds = [...new Set(rows.map((r) => r.actorUserId).filter((id): id is string => id !== null))];
  const tRows =
    tenantIds.length > 0
      ? await db
          .select({ id: tenants.id, slug: tenants.slug })
          .from(tenants)
          .where(inArray(tenants.id, tenantIds))
      : [];
  const uRows =
    actorIds.length > 0
      ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, actorIds))
      : [];
  const tenantSlug = new Map(tRows.map((t) => [t.id, t.slug]));
  const actorName = new Map(uRows.map((u) => [u.id, u.name]));

  return rows.map((r) => ({
    id: r.id,
    tenantId: r.tenantId,
    tenantSlug: r.tenantId ? tenantSlug.get(r.tenantId) ?? null : null,
    actorUserId: r.actorUserId,
    actorName: r.actorUserId ? actorName.get(r.actorUserId) ?? null : null,
    action: r.action,
    entity: r.entity,
    entityId: r.entityId,
    payload: r.payload,
    ipAddress: r.ipAddress,
    userAgent: r.userAgent,
    createdAt: r.createdAt,
  }));
}
