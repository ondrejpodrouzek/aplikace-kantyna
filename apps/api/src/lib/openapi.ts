import {
  OpenApiGeneratorV31,
  OpenAPIRegistry,
  extendZodWithOpenApi,
} from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

extendZodWithOpenApi(z);

const registry = new OpenAPIRegistry();

// ---------------------------------------------------------------------------
// Shared schemas
// ---------------------------------------------------------------------------

const Problem = registry.register(
  'ProblemDetails',
  z
    .object({
      type: z.string().url(),
      title: z.string(),
      status: z.number().int(),
      detail: z.string().optional(),
    })
    .passthrough()
    .openapi({ description: 'RFC 9457 Problem Details — every error body conforms.' }),
);

const Tenant = registry.register(
  'Tenant',
  z.object({
    id: z.string().uuid(),
    slug: z.string(),
    name: z.string(),
    cutoffDefault: z.string(),
    timezone: z.string(),
    billingMode: z.enum(['per_user', 'company_invoice']),
  }),
);

const Me = registry.register(
  'Me',
  z.object({
    id: z.string().uuid(),
    email: z.string().email(),
    name: z.string(),
    role: z.enum(['diner', 'tenant_admin', 'operator', 'superadmin']),
    tenant: z
      .object({ id: z.string().uuid(), slug: z.string(), name: z.string() })
      .nullable(),
  }),
);

const LoginBody = registry.register(
  'LoginBody',
  z.object({
    tenant: z.string().min(1).max(64).optional().openapi({ example: 'alfa' }),
    email: z.string().email(),
    password: z.string().min(8),
  }),
);

const TokenPair = registry.register(
  'AuthTokens',
  z.object({
    accessToken: z.string(),
    refreshToken: z.string(),
    expiresIn: z.number().int(),
    user: z
      .object({
        id: z.string().uuid(),
        role: z.enum(['diner', 'tenant_admin', 'operator', 'superadmin']),
        tenantId: z.string().uuid().nullable(),
      })
      .optional(),
  }),
);

const MenuItem = registry.register(
  'MenuItem',
  z.object({
    id: z.string().uuid(),
    dishId: z.string().uuid(),
    dishName: z.string(),
    priceCents: z.number().int(),
    capacity: z.number().int().nullable(),
    position: z.number().int(),
  }),
);

const MenuDay = registry.register(
  'MenuDay',
  z.object({
    id: z.string().uuid(),
    tenantId: z.string().uuid(),
    date: z.string(),
    cutoffAt: z.string().datetime(),
    publishedAt: z.string().datetime().nullable(),
    holidayReason: z.string().nullable(),
    items: z.array(MenuItem),
  }),
);

const Order = registry.register(
  'Order',
  z.object({
    id: z.string().uuid(),
    tenantId: z.string().uuid(),
    userId: z.string().uuid(),
    status: z.enum(['pending', 'confirmed', 'cancelled']),
    totalCents: z.number().int(),
    placedAt: z.string().datetime(),
    cancelledAt: z.string().datetime().nullable(),
    lines: z.array(
      z.object({
        id: z.string().uuid(),
        menuItemId: z.string().uuid(),
        qty: z.number().int(),
        unitPriceCents: z.number().int(),
        dishName: z.string(),
      }),
    ),
  }),
);

const LedgerEntry = registry.register(
  'LedgerEntry',
  z.object({
    id: z.string().uuid(),
    deltaCents: z.number().int(),
    balanceCents: z.number().int(),
    reason: z.enum(['topup', 'order', 'refund', 'adjust']),
    refId: z.string().uuid().nullable(),
    note: z.string().nullable(),
    createdAt: z.string().datetime(),
  }),
);

const Dish = registry.register(
  'Dish',
  z.object({
    id: z.string().uuid(),
    name: z.string(),
    description: z.string().nullable(),
    allergens: z.array(z.string()),
    defaultPriceCents: z.number().int(),
    active: z.boolean(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  }),
);

const CookingList = registry.register(
  'CookingListReport',
  z.object({
    date: z.string(),
    totalPortions: z.number().int(),
    dishes: z.array(
      z.object({
        dishId: z.string().uuid(),
        name: z.string(),
        qty: z.number().int(),
        perTenant: z.array(
          z.object({
            tenantId: z.string().uuid(),
            tenantSlug: z.string(),
            qty: z.number().int(),
          }),
        ),
      }),
    ),
  }),
);

const Invoicing = registry.register(
  'InvoicingReport',
  z.object({
    tenant: z.object({ id: z.string().uuid(), slug: z.string(), name: z.string() }),
    period: z.object({
      month: z.string(),
      from: z.string(),
      to: z.string(),
      timezone: z.string(),
    }),
    users: z.array(
      z.object({
        userId: z.string().uuid(),
        name: z.string(),
        email: z.string(),
        orderCount: z.number().int(),
        totalCents: z.number().int(),
      }),
    ),
    totals: z.object({ orderCount: z.number().int(), totalCents: z.number().int() }),
  }),
);

const AuditEntry = registry.register(
  'AuditEntry',
  z.object({
    id: z.string().uuid(),
    tenantId: z.string().uuid().nullable(),
    tenantSlug: z.string().nullable(),
    actorUserId: z.string().uuid().nullable(),
    actorName: z.string().nullable(),
    action: z.enum([
      'auth.login',
      'auth.login_failed',
      'auth.refresh',
      'auth.refresh_reuse_detected',
      'topup',
      'credit_adjust',
      'menu_day.publish',
      'order.place',
      'order.cancel',
    ]),
    entity: z.string().nullable(),
    entityId: z.string().uuid().nullable(),
    payload: z.unknown(),
    ipAddress: z.string().nullable(),
    userAgent: z.string().nullable(),
    createdAt: z.string().datetime(),
  }),
);

// ---------------------------------------------------------------------------
// Security: bearer token applied per-route
// ---------------------------------------------------------------------------

registry.registerComponent('securitySchemes', 'bearerAuth', {
  type: 'http',
  scheme: 'bearer',
  bearerFormat: 'JWT',
});

const SECURED = [{ bearerAuth: [] }];

function jsonContent<T extends z.ZodTypeAny>(schema: T): { 'application/json': { schema: T } } {
  return { 'application/json': { schema } };
}

function problemContent(): { 'application/problem+json': { schema: typeof Problem } } {
  return { 'application/problem+json': { schema: Problem } };
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

registry.registerPath({
  method: 'post',
  path: '/api/v1/auth/login',
  tags: ['auth'],
  summary: 'Log in with email + password',
  request: { body: { content: jsonContent(LoginBody) } },
  responses: {
    200: { description: 'OK', content: jsonContent(TokenPair) },
    401: { description: 'Invalid credentials', content: problemContent() },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/auth/refresh',
  tags: ['auth'],
  summary: 'Rotate refresh token; previous refresh is invalidated',
  request: {
    body: {
      content: jsonContent(z.object({ refreshToken: z.string() })),
    },
  },
  responses: {
    200: { description: 'New token pair', content: jsonContent(TokenPair) },
    401: {
      description: 'Invalid / expired / reuse detected — entire family is revoked',
      content: problemContent(),
    },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/me',
  tags: ['auth'],
  summary: 'Current user',
  security: SECURED,
  responses: {
    200: { description: 'OK', content: jsonContent(Me) },
    401: { description: 'Missing or invalid token', content: problemContent() },
  },
});

// ---------------------------------------------------------------------------
// Diner: menu + orders + credits
// ---------------------------------------------------------------------------

const DateRangeQuery = z.object({
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/menu-days',
  tags: ['menu'],
  summary: 'Published menu days for the caller’s tenant',
  security: SECURED,
  request: { query: DateRangeQuery },
  responses: {
    200: { description: 'OK', content: jsonContent(z.object({ items: z.array(MenuDay) })) },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/menu-days/{date}',
  tags: ['menu'],
  summary: 'Single menu day',
  security: SECURED,
  request: { params: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }) },
  responses: {
    200: { description: 'OK', content: jsonContent(MenuDay) },
    404: { description: 'Not published / does not exist', content: problemContent() },
  },
});

const PlaceOrderBody = z.object({
  lines: z
    .array(z.object({ menuItemId: z.string().uuid(), qty: z.number().int().min(1) }))
    .min(1),
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/orders',
  tags: ['orders'],
  summary: 'Place a multi-line order. Supports Idempotency-Key.',
  security: SECURED,
  request: {
    headers: z.object({ 'idempotency-key': z.string().optional() }),
    body: { content: jsonContent(PlaceOrderBody) },
  },
  responses: {
    201: { description: 'Created', content: jsonContent(Order) },
    400: { description: 'Validation / unknown menu item', content: problemContent() },
    409: { description: 'Cutoff passed / capacity exceeded', content: problemContent() },
    422: {
      description: 'Idempotency-Key reused with a different body',
      content: problemContent(),
    },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/orders',
  tags: ['orders'],
  summary: 'Caller’s order history',
  security: SECURED,
  request: { query: DateRangeQuery },
  responses: { 200: { description: 'OK', content: jsonContent(z.object({ items: z.array(Order) })) } },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/orders/{id}',
  tags: ['orders'],
  summary: 'Single order',
  security: SECURED,
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: {
    200: { description: 'OK', content: jsonContent(Order) },
    404: { description: 'Not found', content: problemContent() },
  },
});

registry.registerPath({
  method: 'delete',
  path: '/api/v1/orders/{id}',
  tags: ['orders'],
  summary: 'Cancel order (only before the menu day’s cutoff)',
  security: SECURED,
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: {
    200: { description: 'Cancelled (or already cancelled)', content: jsonContent(Order) },
    409: { description: 'Cutoff already passed', content: problemContent() },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/credits/balance',
  tags: ['credits'],
  summary: 'Current balance (haléře / cents)',
  security: SECURED,
  responses: {
    200: { description: 'OK', content: jsonContent(z.object({ balanceCents: z.number().int() })) },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/credits/ledger',
  tags: ['credits'],
  summary: 'Append-only ledger history',
  security: SECURED,
  request: {
    query: DateRangeQuery.extend({ limit: z.coerce.number().int().min(1).max(200).optional() }),
  },
  responses: {
    200: { description: 'OK', content: jsonContent(z.object({ items: z.array(LedgerEntry) })) },
  },
});

// ---------------------------------------------------------------------------
// Operator: dishes + menu planning + reports + audit + topups
// ---------------------------------------------------------------------------

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/dishes',
  tags: ['admin', 'dishes'],
  summary: 'Create a dish (catalogue is global, shared by all tenants)',
  security: SECURED,
  request: {
    body: {
      content: jsonContent(
        z.object({
          name: z.string(),
          description: z.string().nullable().optional(),
          allergens: z.array(z.string()).default([]),
          defaultPriceCents: z.number().int(),
          active: z.boolean().optional(),
        }),
      ),
    },
  },
  responses: { 201: { description: 'Created', content: jsonContent(Dish) } },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/dishes',
  tags: ['admin', 'dishes'],
  summary: 'List dishes',
  security: SECURED,
  responses: { 200: { description: 'OK', content: jsonContent(z.object({ items: z.array(Dish) })) } },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/menu-days',
  tags: ['admin', 'menu'],
  summary: 'Plan a menu day for a tenant',
  security: SECURED,
  request: {
    body: {
      content: jsonContent(
        z.object({
          tenant: z.string(),
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          cutoffAt: z.string().datetime({ offset: true }),
          holidayReason: z.string().nullable().optional(),
          items: z.array(
            z.object({
              dishId: z.string().uuid(),
              priceCents: z.number().int(),
              capacity: z.number().int().nullable().optional(),
              position: z.number().int().optional(),
            }),
          ),
        }),
      ),
    },
  },
  responses: { 201: { description: 'Created', content: jsonContent(MenuDay) } },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/menu-days',
  tags: ['admin', 'menu'],
  summary: 'List menu days (any tenant, draft + published)',
  security: SECURED,
  request: {
    query: DateRangeQuery.extend({
      tenant: z.string().optional(),
      publishedOnly: z.enum(['true', 'false']).optional(),
    }),
  },
  responses: {
    200: { description: 'OK', content: jsonContent(z.object({ items: z.array(MenuDay) })) },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/menu-days/{id}/publish',
  tags: ['admin', 'menu'],
  summary: 'Publish a menu day (idempotent)',
  security: SECURED,
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: { 200: { description: 'OK', content: jsonContent(MenuDay) } },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/topups',
  tags: ['admin', 'credits'],
  summary: 'Manual top-up of a diner’s credit (positive amount). Idempotency-Key supported.',
  security: SECURED,
  request: {
    headers: z.object({ 'idempotency-key': z.string().optional() }),
    body: {
      content: jsonContent(
        z.object({
          userId: z.string().uuid(),
          amountCents: z.number().int().min(1),
          note: z.string().optional(),
        }),
      ),
    },
  },
  responses: { 201: { description: 'Ledger entry created', content: jsonContent(LedgerEntry) } },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/credit-adjustments',
  tags: ['admin', 'credits'],
  summary: 'Arbitrary delta credit adjustment (positive or negative).',
  security: SECURED,
  request: {
    body: {
      content: jsonContent(
        z.object({
          userId: z.string().uuid(),
          deltaCents: z.number().int(),
          note: z.string(),
        }),
      ),
    },
  },
  responses: { 201: { description: 'Ledger entry created', content: jsonContent(LedgerEntry) } },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/reports/cooking-list',
  tags: ['admin', 'reports'],
  summary: 'How many portions of each dish to cook on the given date',
  security: SECURED,
  request: { query: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }) },
  responses: { 200: { description: 'OK', content: jsonContent(CookingList) } },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/reports/invoicing',
  tags: ['admin', 'reports'],
  summary: 'Per-user totals for a tenant for one calendar month',
  security: SECURED,
  request: {
    query: z.object({
      tenant: z.string(),
      month: z.string().regex(/^\d{4}-\d{2}$/),
    }),
  },
  responses: { 200: { description: 'OK', content: jsonContent(Invoicing) } },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/audit-log',
  tags: ['admin', 'audit'],
  summary: 'Audit log (operator: all tenants; tenant_admin: own tenant only)',
  security: SECURED,
  request: {
    query: z.object({
      tenant: z.string().optional(),
      action: z.string().optional(),
      actorUserId: z.string().uuid().optional(),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      limit: z.coerce.number().int().min(1).max(500).optional(),
    }),
  },
  responses: {
    200: { description: 'OK', content: jsonContent(z.object({ items: z.array(AuditEntry) })) },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/tenants',
  tags: ['admin', 'lookup'],
  summary: 'List tenants (operator: all; tenant_admin: own)',
  security: SECURED,
  responses: {
    200: { description: 'OK', content: jsonContent(z.object({ items: z.array(Tenant) })) },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/users',
  tags: ['admin', 'lookup'],
  summary: 'Search users within a tenant',
  security: SECURED,
  request: {
    query: z.object({
      tenant: z.string().optional(),
      q: z.string().optional(),
      limit: z.coerce.number().int().optional(),
    }),
  },
  responses: {
    200: {
      description: 'OK',
      content: jsonContent(
        z.object({
          items: z.array(
            z.object({
              id: z.string().uuid(),
              email: z.string().email(),
              name: z.string(),
              role: z.enum(['diner', 'tenant_admin', 'operator', 'superadmin']),
              active: z.boolean(),
            }),
          ),
        }),
      ),
    },
  },
});

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

export function buildOpenApiDocument(): ReturnType<OpenApiGeneratorV31['generateDocument']> {
  const generator = new OpenApiGeneratorV31(registry.definitions);
  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Kantýna API',
      version: '0.1.0',
      description:
        'Lunch ordering API for three tenants. Auth via JWT; tenant-scoped tables are protected by Postgres RLS.',
    },
    servers: [{ url: 'http://localhost:3000', description: 'Local dev' }],
    tags: [
      { name: 'auth' },
      { name: 'menu', description: 'Diner-facing menu listings' },
      { name: 'orders', description: 'Place and manage orders' },
      { name: 'credits', description: 'Prepaid credit balance' },
      { name: 'admin', description: 'Operator + tenant-admin endpoints' },
    ],
  });
}
