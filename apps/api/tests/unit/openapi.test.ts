import { describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from '../../src/lib/openapi.js';

describe('OpenAPI document', () => {
  const doc = buildOpenApiDocument() as {
    openapi: string;
    info: { title: string };
    paths: Record<string, unknown>;
    components: { schemas: Record<string, unknown>; securitySchemes: Record<string, unknown> };
  };

  it('generates valid 3.1 metadata', () => {
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.title).toBe('Kantýna API');
  });

  it('covers the core endpoints', () => {
    const paths = Object.keys(doc.paths);
    expect(paths).toContain('/api/v1/auth/login');
    expect(paths).toContain('/api/v1/auth/refresh');
    expect(paths).toContain('/api/v1/me');
    expect(paths).toContain('/api/v1/menu-days');
    expect(paths).toContain('/api/v1/orders');
    expect(paths).toContain('/api/v1/credits/balance');
    expect(paths).toContain('/api/v1/admin/dishes');
    expect(paths).toContain('/api/v1/admin/menu-days');
    expect(paths).toContain('/api/v1/admin/reports/cooking-list');
    expect(paths).toContain('/api/v1/admin/reports/invoicing');
    expect(paths).toContain('/api/v1/admin/audit-log');
  });

  it('registers bearer auth and the major schemas', () => {
    expect(doc.components.securitySchemes['bearerAuth']).toBeDefined();
    const schemas = Object.keys(doc.components.schemas);
    expect(schemas).toContain('ProblemDetails');
    expect(schemas).toContain('Me');
    expect(schemas).toContain('Order');
    expect(schemas).toContain('LedgerEntry');
  });
});
