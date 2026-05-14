import { useState } from 'react';
import { useCancelOrder, useMyOrders } from '../hooks/useOrders';
import { formatCzechDateTime, formatCzk } from '../lib/format';
import { Button } from '../components/Button';
import { Card, CardBody, CardHeader } from '../components/Card';
import { ApiError } from '../lib/api';
import type { OrderView } from '../lib/types';

export function OrdersPage(): React.JSX.Element {
  const { data, isLoading, isError, error } = useMyOrders();
  if (isLoading) return <p className="text-stone-500">Načítám historii…</p>;
  if (isError) return <p className="text-red-600">Chyba: {String(error)}</p>;
  const orders = data?.items ?? [];

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Moje objednávky</h1>
      {orders.length === 0 ? (
        <Card>
          <CardBody>
            <p className="text-stone-500">Žádné objednávky.</p>
          </CardBody>
        </Card>
      ) : (
        <div className="space-y-3">
          {orders.map((o) => (
            <OrderRow key={o.id} order={o} />
          ))}
        </div>
      )}
    </div>
  );
}

function statusLabel(s: OrderView['status']): { text: string; cls: string } {
  switch (s) {
    case 'confirmed':
      return { text: 'Potvrzeno', cls: 'bg-green-100 text-green-800 border-green-200' };
    case 'cancelled':
      return { text: 'Stornováno', cls: 'bg-stone-100 text-stone-600 border-stone-200' };
    default:
      return { text: 'Čeká', cls: 'bg-amber-100 text-amber-800 border-amber-200' };
  }
}

function OrderRow({ order }: { order: OrderView }): React.JSX.Element {
  const cancel = useCancelOrder();
  const [err, setErr] = useState<string | null>(null);
  const tag = statusLabel(order.status);

  async function onCancel(): Promise<void> {
    setErr(null);
    try {
      await cancel.mutateAsync(order.id);
    } catch (e) {
      setErr(e instanceof ApiError ? e.problem.detail ?? e.problem.title : 'Storno selhalo.');
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm text-stone-500">{formatCzechDateTime(order.placedAt)}</p>
            <p className="font-mono text-lg">{formatCzk(order.totalCents)}</p>
          </div>
          <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${tag.cls}`}>
            {tag.text}
          </span>
        </div>
      </CardHeader>
      <CardBody>
        <ul className="text-sm space-y-1">
          {order.lines.map((l) => (
            <li key={l.id} className="flex justify-between text-stone-700">
              <span>
                {l.qty}× {l.dishName}
              </span>
              <span className="font-mono">{formatCzk(l.unitPriceCents * l.qty)}</span>
            </li>
          ))}
        </ul>
        {order.status === 'confirmed' ? (
          <div className="mt-3 flex justify-end gap-2 items-center">
            {err ? <span className="text-sm text-red-600">{err}</span> : null}
            <Button variant="danger" onClick={onCancel} loading={cancel.isPending}>
              Stornovat
            </Button>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
