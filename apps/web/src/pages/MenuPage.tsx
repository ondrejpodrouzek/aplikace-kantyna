import { useMemo, useState } from 'react';
import { useMenuWeek } from '../hooks/useMenu';
import { usePlaceOrder } from '../hooks/useOrders';
import { formatCzk, formatCzechDateTime, isCutoffPassed, weekdayLabel } from '../lib/format';
import { Button } from '../components/Button';
import { Card, CardBody, CardHeader } from '../components/Card';
import { ApiError } from '../lib/api';
import type { MenuDayView, MenuItemView } from '../lib/types';

type Cart = Map<string, { item: MenuItemView; qty: number }>;

export function MenuPage(): React.JSX.Element {
  const { data, isLoading, isError, error } = useMenuWeek();
  const placeOrder = usePlaceOrder();
  const [cart, setCart] = useState<Cart>(new Map());
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const total = useMemo(() => {
    let s = 0;
    for (const { item, qty } of cart.values()) s += item.priceCents * qty;
    return s;
  }, [cart]);

  function addToCart(item: MenuItemView): void {
    const next = new Map(cart);
    const existing = next.get(item.id);
    next.set(item.id, { item, qty: (existing?.qty ?? 0) + 1 });
    setCart(next);
  }

  function removeFromCart(itemId: string): void {
    const next = new Map(cart);
    next.delete(itemId);
    setCart(next);
  }

  async function submit(): Promise<void> {
    if (cart.size === 0) return;
    setFeedback(null);
    try {
      await placeOrder.mutateAsync({
        lines: [...cart.values()].map((c) => ({ menuItemId: c.item.id, qty: c.qty })),
      });
      setCart(new Map());
      setFeedback({ kind: 'success', text: 'Objednávka potvrzena. Dobrou chuť!' });
    } catch (err) {
      const msg = err instanceof ApiError ? err.problem.detail ?? err.problem.title : 'Objednávka selhala.';
      setFeedback({ kind: 'error', text: msg });
    }
  }

  if (isLoading) return <p className="text-stone-500">Načítám menu…</p>;
  if (isError) return <p className="text-red-600">Nepovedlo se načíst menu: {String(error)}</p>;

  const days = data?.items ?? [];

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Menu na týden</h1>
      {feedback ? (
        <div
          role="status"
          className={`rounded-md px-3 py-2 text-sm border ${
            feedback.kind === 'success'
              ? 'bg-green-50 border-green-200 text-green-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {feedback.text}
        </div>
      ) : null}

      {days.length === 0 ? (
        <Card>
          <CardBody>
            <p className="text-stone-500">Pro tento týden není publikované žádné menu.</p>
          </CardBody>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {days.map((day) => (
            <DayCard
              key={day.id}
              day={day}
              cart={cart}
              onAdd={addToCart}
            />
          ))}
        </div>
      )}

      {cart.size > 0 ? (
        <div className="sticky bottom-4 z-10 mt-6 flex flex-col rounded-xl bg-stone-900 text-white p-4 shadow-lg">
          <div className="flex items-center justify-between">
            <span className="font-medium">{cart.size} položka v košíku</span>
            <span className="font-mono">{formatCzk(total)}</span>
          </div>
          <ul className="mt-2 text-sm text-stone-200 space-y-1">
            {[...cart.values()].map((c) => (
              <li key={c.item.id} className="flex justify-between">
                <span>
                  {c.qty}× {c.item.dishName}
                </span>
                <button onClick={() => removeFromCart(c.item.id)} className="underline text-stone-300 hover:text-white">
                  odebrat
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex gap-2 justify-end">
            <Button variant="secondary" onClick={() => setCart(new Map())}>
              Vyprázdnit
            </Button>
            <Button onClick={submit} loading={placeOrder.isPending}>
              Objednat
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function DayCard({
  day,
  cart,
  onAdd,
}: {
  day: MenuDayView;
  cart: Cart;
  onAdd: (item: MenuItemView) => void;
}): React.JSX.Element {
  const cutoffPassed = isCutoffPassed(day.cutoffAt);
  return (
    <Card>
      <CardHeader>
        <div className="flex items-baseline justify-between">
          <div>
            <p className="text-xs uppercase tracking-wide text-stone-500">{weekdayLabel(day.date)}</p>
            <p className="font-semibold">{day.date}</p>
          </div>
          <span className={`text-xs ${cutoffPassed ? 'text-red-600' : 'text-stone-500'}`}>
            Uzávěrka {formatCzechDateTime(day.cutoffAt)}
          </span>
        </div>
      </CardHeader>
      <CardBody className="space-y-2">
        {day.items.length === 0 ? (
          <p className="text-sm text-stone-500">Žádné položky.</p>
        ) : (
          day.items.map((item) => (
            <ItemRow
              key={item.id}
              item={item}
              inCart={cart.get(item.id)?.qty ?? 0}
              disabled={cutoffPassed}
              onAdd={() => onAdd(item)}
            />
          ))
        )}
      </CardBody>
    </Card>
  );
}

function ItemRow({
  item,
  inCart,
  disabled,
  onAdd,
}: {
  item: MenuItemView;
  inCart: number;
  disabled: boolean;
  onAdd: () => void;
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 border-b border-stone-100 last:border-0">
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium truncate">{item.dishName}</p>
        <p className="text-xs text-stone-500">
          {formatCzk(item.priceCents)}
          {item.capacity !== null ? ` • limit ${item.capacity} porcí` : ''}
        </p>
      </div>
      <Button variant={inCart > 0 ? 'secondary' : 'primary'} disabled={disabled} onClick={onAdd}>
        {inCart > 0 ? `× ${inCart}` : 'Objednat'}
      </Button>
    </div>
  );
}
