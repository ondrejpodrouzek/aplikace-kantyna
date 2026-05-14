import { describe, expect, it } from 'vitest';
import { formatCzk, todayInTz } from '../../src/lib/format.js';

describe('formatCzk', () => {
  it('formats whole crowns', () => {
    expect(formatCzk(14500)).toContain('145,00');
    expect(formatCzk(14500)).toContain('Kč');
  });
  it('formats negative refunds', () => {
    expect(formatCzk(-2500)).toContain('-25,00');
  });
});

describe('todayInTz', () => {
  it('returns YYYY-MM-DD shape', () => {
    const out = todayInTz('Europe/Prague');
    expect(out).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('respects timezone — 02:00 UTC on Jan 1 is still Dec 31 in Pacific', () => {
    const utc = new Date('2026-01-01T02:00:00Z');
    expect(todayInTz('Europe/Prague', utc)).toBe('2026-01-01');
    expect(todayInTz('America/Los_Angeles', utc)).toBe('2025-12-31');
  });
});
