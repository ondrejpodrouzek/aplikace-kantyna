import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useCreateMenuDay, useDishes, useTenants } from '../../hooks/useAdmin';
import { ApiError } from '../../lib/api';
import { formatCzk } from '../../lib/format';
import { Button } from '../../components/Button';
import { Card, CardBody, CardHeader } from '../../components/Card';

interface CartLine {
  dishId: string;
  dishName: string;
  defaultPriceCents: number;
  priceCents: number;
  capacity: number | null;
}

function tomorrowYmd(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function MenuDayCreatePage(): React.JSX.Element {
  const tenants = useTenants();
  const dishes = useDishes();
  const create = useCreateMenuDay();
  const navigate = useNavigate();

  const [tenantSlug, setTenantSlug] = useState<string | null>(null);
  const [date, setDate] = useState(tomorrowYmd());
  const [cutoffTime, setCutoffTime] = useState('08:00');
  const [holidayReason, setHolidayReason] = useState('');
  const [selected, setSelected] = useState<Map<string, CartLine>>(new Map());
  const [error, setError] = useState<string | null>(null);

  // Default tenant once loaded.
  if (tenantSlug === null && tenants.data && tenants.data.items.length > 0) {
    setTenantSlug(tenants.data.items[0]!.slug);
  }

  const activeDishes = useMemo(
    () => (dishes.data?.items ?? []).filter((d) => d.active),
    [dishes.data],
  );

  function toggleDish(dishId: string, name: string, defaultPriceCents: number): void {
    const next = new Map(selected);
    if (next.has(dishId)) {
      next.delete(dishId);
    } else {
      next.set(dishId, { dishId, dishName: name, defaultPriceCents, priceCents: defaultPriceCents, capacity: null });
    }
    setSelected(next);
  }

  function updateLine(dishId: string, patch: Partial<CartLine>): void {
    const next = new Map(selected);
    const existing = next.get(dishId);
    if (!existing) return;
    next.set(dishId, { ...existing, ...patch });
    setSelected(next);
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    setError(null);
    if (!tenantSlug) {
      setError('Vyber firmu.');
      return;
    }
    if (selected.size === 0 && !holidayReason.trim()) {
      setError('Přidej alespoň jedno jídlo, nebo zadej důvod (svátek, dovolená…) když je den prázdný.');
      return;
    }
    // Combine date + time in browser local TZ → ISO with UTC.
    const cutoffAt = new Date(`${date}T${cutoffTime}:00`).toISOString();
    try {
      await create.mutateAsync({
        tenant: tenantSlug,
        date,
        cutoffAt,
        holidayReason: holidayReason.trim() || null,
        items: [...selected.values()].map((line, idx) => ({
          dishId: line.dishId,
          priceCents: line.priceCents,
          capacity: line.capacity,
          position: idx,
        })),
      });
      await navigate({ to: '/admin/menu-days' });
    } catch (err) {
      setError(err instanceof ApiError ? err.problem.detail ?? err.problem.title : 'Vytvoření selhalo.');
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Naplánovat den</h1>

      <form onSubmit={onSubmit} className="space-y-4">
        <Card>
          <CardHeader>
            <h2 className="font-semibold">Den</h2>
          </CardHeader>
          <CardBody>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-sm font-medium text-stone-700">Firma</label>
                <select
                  value={tenantSlug ?? ''}
                  onChange={(e) => setTenantSlug(e.target.value)}
                  className="mt-1 w-full rounded-md border-stone-300 shadow-sm focus:ring-brand-500 focus:border-brand-500"
                >
                  {tenants.data?.items.map((t) => (
                    <option key={t.id} value={t.slug}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-stone-700">Datum</label>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="mt-1 w-full rounded-md border-stone-300 shadow-sm focus:ring-brand-500 focus:border-brand-500"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-stone-700">Uzávěrka (čas)</label>
                <input
                  type="time"
                  value={cutoffTime}
                  onChange={(e) => setCutoffTime(e.target.value)}
                  className="mt-1 w-full rounded-md border-stone-300 shadow-sm focus:ring-brand-500 focus:border-brand-500"
                />
                <p className="text-xs text-stone-500 mt-1">Místní čas. Defaultně 08:00 stejného dne.</p>
              </div>
            </div>
            <div className="mt-3">
              <label className="block text-sm font-medium text-stone-700">Důvod prázdného dne (volitelné)</label>
              <input
                value={holidayReason}
                onChange={(e) => setHolidayReason(e.target.value)}
                placeholder="Státní svátek / dovolená kuchaře"
                className="mt-1 w-full rounded-md border-stone-300 shadow-sm focus:ring-brand-500 focus:border-brand-500"
              />
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-baseline justify-between">
              <h2 className="font-semibold">Jídla</h2>
              <span className="text-sm text-stone-500">{selected.size} vybraných</span>
            </div>
          </CardHeader>
          <CardBody className="p-0">
            {dishes.isLoading ? (
              <p className="p-4 text-stone-500">Načítám katalog…</p>
            ) : activeDishes.length === 0 ? (
              <p className="p-4 text-stone-500">Žádná aktivní jídla v katalogu.</p>
            ) : (
              <ul className="divide-y divide-stone-200">
                {activeDishes.map((d) => {
                  const checked = selected.has(d.id);
                  const line = selected.get(d.id);
                  return (
                    <li key={d.id} className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleDish(d.id, d.name, d.defaultPriceCents)}
                          className="rounded"
                        />
                        <div className="flex-1 min-w-0">
                          <p className="font-medium">{d.name}</p>
                          {d.description ? <p className="text-xs text-stone-500">{d.description}</p> : null}
                          {d.allergens.length > 0 ? (
                            <p className="text-xs text-stone-400 mt-0.5">Alergeny: {d.allergens.join(', ')}</p>
                          ) : null}
                        </div>
                        <span className="font-mono text-sm text-stone-500">{formatCzk(d.defaultPriceCents)}</span>
                      </div>
                      {checked && line ? (
                        <div className="mt-2 ml-7 grid gap-3 sm:grid-cols-2">
                          <div>
                            <label className="block text-xs font-medium text-stone-600">Cena pro tento den (Kč)</label>
                            <input
                              type="number"
                              min={0}
                              step={0.5}
                              value={(line.priceCents / 100).toString()}
                              onChange={(e) =>
                                updateLine(d.id, { priceCents: Math.round(Number(e.target.value) * 100) })
                              }
                              className="mt-1 w-32 rounded-md border-stone-300 shadow-sm focus:ring-brand-500 focus:border-brand-500"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-stone-600">Kapacita (porcí, prázdné = neomezeno)</label>
                            <input
                              type="number"
                              min={1}
                              value={line.capacity ?? ''}
                              onChange={(e) =>
                                updateLine(d.id, {
                                  capacity: e.target.value === '' ? null : Math.max(1, Number(e.target.value)),
                                })
                              }
                              className="mt-1 w-32 rounded-md border-stone-300 shadow-sm focus:ring-brand-500 focus:border-brand-500"
                            />
                          </div>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </CardBody>
        </Card>

        {error ? (
          <div role="alert" className="rounded-md bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
            {error}
          </div>
        ) : null}

        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => void navigate({ to: '/admin/menu-days' })}>
            Zpět
          </Button>
          <Button type="submit" loading={create.isPending}>
            Uložit jako koncept
          </Button>
        </div>
      </form>
    </div>
  );
}
