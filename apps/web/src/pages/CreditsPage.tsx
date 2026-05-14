import { useBalance, useLedger } from '../hooks/useCredits';
import { formatCzechDateTime, formatCzk } from '../lib/format';
import { Card, CardBody, CardHeader } from '../components/Card';
import type { LedgerEntryView } from '../lib/types';

function reasonLabel(r: LedgerEntryView['reason']): string {
  switch (r) {
    case 'topup':
      return 'Dobití';
    case 'order':
      return 'Objednávka';
    case 'refund':
      return 'Vrácení';
    case 'adjust':
      return 'Korekce';
  }
}

export function CreditsPage(): React.JSX.Element {
  const bal = useBalance();
  const ledger = useLedger();

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Kredit</h1>

      <Card>
        <CardHeader>
          <p className="text-xs uppercase tracking-wide text-stone-500">Aktuální zůstatek</p>
        </CardHeader>
        <CardBody>
          {bal.isLoading ? (
            <p className="text-stone-500">…</p>
          ) : (
            <p
              className={`font-mono text-3xl ${
                (bal.data?.balanceCents ?? 0) < 0 ? 'text-red-600' : 'text-stone-900'
              }`}
            >
              {formatCzk(bal.data?.balanceCents ?? 0)}
            </p>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <h2 className="font-semibold">Historie</h2>
        </CardHeader>
        <CardBody className="p-0">
          {ledger.isLoading ? (
            <p className="text-stone-500 p-4">Načítám…</p>
          ) : (ledger.data?.items.length ?? 0) === 0 ? (
            <p className="text-stone-500 p-4">Žádné pohyby.</p>
          ) : (
            <ul className="divide-y divide-stone-200">
              {ledger.data!.items.map((entry) => (
                <li key={entry.id} className="flex items-center justify-between px-4 py-3">
                  <div>
                    <p className="text-sm font-medium">{reasonLabel(entry.reason)}</p>
                    <p className="text-xs text-stone-500">
                      {formatCzechDateTime(entry.createdAt)}
                      {entry.note ? ` — ${entry.note}` : ''}
                    </p>
                  </div>
                  <div className="text-right">
                    <p
                      className={`font-mono text-sm ${
                        entry.deltaCents > 0 ? 'text-green-700' : 'text-stone-900'
                      }`}
                    >
                      {entry.deltaCents > 0 ? '+' : ''}
                      {formatCzk(entry.deltaCents)}
                    </p>
                    <p className="text-xs text-stone-500 font-mono">{formatCzk(entry.balanceCents)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
