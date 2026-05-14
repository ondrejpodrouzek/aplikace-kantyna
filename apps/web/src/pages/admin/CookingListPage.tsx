import { useState } from 'react';
import { useCookingList } from '../../hooks/useAdmin';
import { Card, CardBody, CardHeader } from '../../components/Card';

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function CookingListPage(): React.JSX.Element {
  const [date, setDate] = useState(todayLocal());
  const report = useCookingList(date);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h1 className="text-2xl font-semibold">Kolik čeho uvařit</h1>
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="rounded-md border-stone-300 shadow-sm focus:ring-brand-500 focus:border-brand-500"
        />
      </div>

      {report.isLoading ? (
        <p className="text-stone-500">Načítám…</p>
      ) : report.isError ? (
        <p className="text-red-600">Chyba při načítání.</p>
      ) : (
        <Card>
          <CardHeader>
            <div className="flex items-baseline justify-between">
              <h2 className="font-semibold">{report.data!.date}</h2>
              <span className="text-sm text-stone-500">
                Celkem: <span className="font-mono text-stone-900">{report.data!.totalPortions} porcí</span>
              </span>
            </div>
          </CardHeader>
          <CardBody className="p-0">
            {report.data!.dishes.length === 0 ? (
              <p className="p-4 text-stone-500">Žádné potvrzené objednávky na tento den.</p>
            ) : (
              <ul className="divide-y divide-stone-200">
                {report.data!.dishes.map((d) => (
                  <li key={d.dishId} className="px-4 py-3">
                    <div className="flex items-baseline justify-between">
                      <span className="font-semibold">{d.name}</span>
                      <span className="font-mono text-lg">{d.qty}×</span>
                    </div>
                    <ul className="mt-1 text-sm text-stone-500 flex flex-wrap gap-x-3 gap-y-1">
                      {d.perTenant.map((pt) => (
                        <li key={pt.tenantId}>
                          {pt.tenantSlug}: <span className="font-mono">{pt.qty}×</span>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      )}
    </div>
  );
}
