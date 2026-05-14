import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useAdminMenuDays, usePublishMenuDay, useTenants } from '../../hooks/useAdmin';
import { ApiError } from '../../lib/api';
import { formatCzechDateTime, formatCzk, weekdayLabel } from '../../lib/format';
import { Button } from '../../components/Button';
import { Card, CardBody, CardHeader } from '../../components/Card';
import type { MenuDayView } from '../../lib/types';

function thisWeekRange(): { from: string; to: string } {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  const day = d.getDay();
  const mondayOffset = day === 0 ? -6 : 1 - day;
  const from = new Date(d);
  from.setDate(d.getDate() + mondayOffset);
  const to = new Date(from);
  to.setDate(from.getDate() + 13);
  return { from: ymd(from), to: ymd(to) };
}

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function MenuDaysPage(): React.JSX.Element {
  const tenants = useTenants();
  const [tenantSlug, setTenantSlug] = useState<string | null>(null);
  const range = thisWeekRange();
  const days = useAdminMenuDays(tenantSlug, range.from, range.to);

  // Set initial tenant once tenants load.
  if (tenantSlug === null && tenants.data && tenants.data.items.length > 0) {
    setTenantSlug(tenants.data.items[0]!.slug);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h1 className="text-2xl font-semibold">Týdenní menu</h1>
        <div className="flex items-center gap-2">
          <select
            value={tenantSlug ?? ''}
            onChange={(e) => setTenantSlug(e.target.value)}
            className="rounded-md border-stone-300 shadow-sm focus:ring-brand-500 focus:border-brand-500"
          >
            {tenants.data?.items.map((t) => (
              <option key={t.id} value={t.slug}>
                {t.name}
              </option>
            ))}
          </select>
          <Link to="/admin/menu-days/new">
            <Button>Naplánovat den</Button>
          </Link>
        </div>
      </div>

      {days.isLoading ? (
        <p className="text-stone-500">Načítám…</p>
      ) : (days.data?.items.length ?? 0) === 0 ? (
        <Card>
          <CardBody>
            <p className="text-stone-500">Pro tento týden není naplánováno žádné menu.</p>
          </CardBody>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {days.data!.items.map((day) => (
            <DayCard key={day.id} day={day} />
          ))}
        </div>
      )}
    </div>
  );
}

function DayCard({ day }: { day: MenuDayView }): React.JSX.Element {
  const publish = usePublishMenuDay();
  const [error, setError] = useState<string | null>(null);

  async function onPublish(): Promise<void> {
    setError(null);
    try {
      await publish.mutateAsync(day.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.problem.detail ?? err.problem.title : 'Publikace selhala.');
    }
  }

  const published = day.publishedAt !== null;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-baseline justify-between">
          <div>
            <p className="text-xs uppercase tracking-wide text-stone-500">{weekdayLabel(day.date)}</p>
            <p className="font-semibold">{day.date}</p>
          </div>
          <span
            className={`text-xs inline-flex items-center rounded-full px-2 py-0.5 ${
              published ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'
            }`}
          >
            {published ? 'Publikováno' : 'Koncept'}
          </span>
        </div>
        <p className="text-xs text-stone-500 mt-1">Uzávěrka {formatCzechDateTime(day.cutoffAt)}</p>
      </CardHeader>
      <CardBody className="space-y-2">
        {day.items.length === 0 ? (
          <p className="text-sm text-stone-500">Žádné položky.</p>
        ) : (
          <ul className="text-sm space-y-1">
            {day.items.map((it) => (
              <li key={it.id} className="flex justify-between">
                <span>{it.dishName}</span>
                <span className="font-mono text-xs text-stone-500">{formatCzk(it.priceCents)}</span>
              </li>
            ))}
          </ul>
        )}
        {!published ? (
          <div className="pt-2 flex justify-end gap-2 items-center">
            {error ? <span className="text-sm text-red-600">{error}</span> : null}
            <Button onClick={onPublish} loading={publish.isPending}>
              Publikovat
            </Button>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
