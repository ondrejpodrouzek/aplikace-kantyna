import { useState, type FormEvent } from 'react';
import { useCreateTopup, useTenantUsers, useTenants } from '../../hooks/useAdmin';
import { ApiError } from '../../lib/api';
import { formatCzk } from '../../lib/format';
import { Button } from '../../components/Button';
import { Card, CardBody, CardHeader } from '../../components/Card';

export function TopupsPage(): React.JSX.Element {
  const tenants = useTenants();
  const [tenantSlug, setTenantSlug] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [userId, setUserId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  if (tenantSlug === null && tenants.data && tenants.data.items.length > 0) {
    setTenantSlug(tenants.data.items[0]!.slug);
  }

  const users = useTenantUsers(tenantSlug, search);
  const topup = useCreateTopup();

  async function onSubmit(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    setFeedback(null);
    if (!userId) {
      setFeedback({ kind: 'error', text: 'Vyber strávníka.' });
      return;
    }
    const amountCents = Math.round(Number(amount.replace(',', '.')) * 100);
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      setFeedback({ kind: 'error', text: 'Neplatná částka.' });
      return;
    }
    try {
      const entry = await topup.mutateAsync({
        userId,
        amountCents,
        note: note.trim() || undefined,
      });
      setFeedback({
        kind: 'success',
        text: `Dobito ${formatCzk(amountCents)}. Nový zůstatek: ${formatCzk(entry.balanceCents)}.`,
      });
      setAmount('');
      setNote('');
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof ApiError ? err.problem.detail ?? err.problem.title : 'Topup selhal.',
      });
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Dobití kreditu</h1>

      <Card>
        <CardHeader>
          <h2 className="font-semibold">Nový topup</h2>
        </CardHeader>
        <CardBody>
          <form onSubmit={onSubmit} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-sm font-medium text-stone-700">Firma</label>
                <select
                  value={tenantSlug ?? ''}
                  onChange={(e) => {
                    setTenantSlug(e.target.value);
                    setUserId(null);
                  }}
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
                <label className="block text-sm font-medium text-stone-700">Hledat strávníka</label>
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="jméno nebo email"
                  className="mt-1 w-full rounded-md border-stone-300 shadow-sm focus:ring-brand-500 focus:border-brand-500"
                />
              </div>
            </div>

            <div className="max-h-48 overflow-auto border border-stone-200 rounded-md divide-y divide-stone-100">
              {users.isLoading ? (
                <p className="p-3 text-sm text-stone-500">…</p>
              ) : (users.data?.items.length ?? 0) === 0 ? (
                <p className="p-3 text-sm text-stone-500">Žádní strávníci.</p>
              ) : (
                users.data!.items.map((u) => (
                  <label key={u.id} className="flex items-center gap-2 px-3 py-2 hover:bg-stone-50 cursor-pointer">
                    <input
                      type="radio"
                      name="user"
                      value={u.id}
                      checked={userId === u.id}
                      onChange={() => setUserId(u.id)}
                    />
                    <span className="text-sm">
                      <span className="font-medium">{u.name}</span>
                      <span className="text-stone-500 ml-2">{u.email}</span>
                      <span className="text-xs text-stone-400 ml-2">({u.role})</span>
                    </span>
                  </label>
                ))
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-sm font-medium text-stone-700">Částka (Kč)</label>
                <input
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="500"
                  className="mt-1 w-full rounded-md border-stone-300 shadow-sm focus:ring-brand-500 focus:border-brand-500"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-stone-700">Poznámka</label>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Květnové dobití"
                  className="mt-1 w-full rounded-md border-stone-300 shadow-sm focus:ring-brand-500 focus:border-brand-500"
                />
              </div>
            </div>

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

            <div className="flex justify-end">
              <Button type="submit" loading={topup.isPending} disabled={!userId}>
                Dobít kredit
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>
    </div>
  );
}
