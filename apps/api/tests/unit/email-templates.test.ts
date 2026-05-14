import { describe, expect, it } from 'vitest';
import {
  formatCookingListEmail,
} from '../../src/modules/jobs/cooking-list-job.js';
import { formatConfirmationEmail } from '../../src/modules/jobs/order-confirmation-job.js';
import { formatReminderEmail } from '../../src/modules/jobs/cutoff-reminders-job.js';

describe('cooking-list email body', () => {
  it('lists every dish with totals and per-tenant breakdown', () => {
    const body = formatCookingListEmail({
      date: '2026-05-13',
      totalPortions: 70,
      dishes: [
        {
          dishId: 'd1',
          name: 'Svíčková',
          qty: 47,
          perTenant: [
            { tenantId: 't1', tenantSlug: 'alfa', qty: 18 },
            { tenantId: 't2', tenantSlug: 'beta', qty: 21 },
            { tenantId: 't3', tenantSlug: 'gama', qty: 8 },
          ],
        },
        {
          dishId: 'd2',
          name: 'Rizoto',
          qty: 23,
          perTenant: [{ tenantId: 't1', tenantSlug: 'alfa', qty: 23 }],
        },
      ],
    });
    expect(body).toContain('Svíčková');
    expect(body).toContain('47× celkem');
    expect(body).toContain('alfa: 18');
    expect(body).toContain('beta: 21');
    expect(body).toContain('Celkem porcí: 70');
  });

  it('emits a short message when nothing ordered', () => {
    const body = formatCookingListEmail({ date: '2026-05-13', totalPortions: 0, dishes: [] });
    expect(body).toContain('2026-05-13');
    expect(body).toContain('žádné');
  });
});

describe('order confirmation email body', () => {
  it('shows lines, total, and a friendly opener', () => {
    const body = formatConfirmationEmail({
      userName: 'Anna',
      totalCents: 29000,
      placedAt: new Date('2026-05-12T10:00:00Z'),
      timezone: 'Europe/Prague',
      lines: [
        { dishName: 'Svíčková', qty: 2, unitPriceCents: 14500, menuDate: '2026-05-13' },
      ],
    });
    expect(body).toContain('Anna');
    expect(body).toContain('Svíčková');
    expect(body).toContain('2×');
    expect(body).toContain('290,00');
  });
});

describe('cutoff reminder email body', () => {
  it('mentions the menu date and cutoff time', () => {
    const body = formatReminderEmail({
      userName: 'Bohuš',
      menuDate: '2026-05-13',
      cutoffAt: new Date('2026-05-13T08:00:00+02:00'),
      timezone: 'Europe/Prague',
    });
    expect(body).toContain('Bohuš');
    expect(body).toContain('2026-05-13');
    expect(body).toContain('uzavírá');
  });
});
