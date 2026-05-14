import { useState } from 'react';
import { useInvoicing, useTenants } from '../../hooks/useAdmin';
import { Card, CardBody, CardHeader } from '../../components/Card';
import { formatCzk } from '../../lib/format';

function thisMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function InvoicingPage(): React.JSX.Element {
  const tenants = useTenants();
  const [tenantSlug, setTenantSlug] = useState<string | null>(null);
  const [month, setMonth] = useState(thisMonth());

  if (tenantSlug === null && tenants.data && tenants.data.items.length > 0) {
    setTenantSlug(tenants.data.items[0]!.slug);
  }

  const report = useInvoicing(tenantSlug, month);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h1 className="text-2xl font-semibold">Podklad pro fakturaci</h1>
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
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="rounded-md border-stone-300 shadow-sm focus:ring-brand-500 focus:border-brand-500"
          />
        </div>
      </div>

      {report.isLoading ? (
        <p className="text-stone-500">Načítám…</p>
      ) : report.isError ? (
        <p className="text-red-600">Chyba při načítání.</p>
      ) : report.data ? (
        <Card>
          <CardHeader>
            <div className="flex items-baseline justify-between flex-wrap gap-2">
              <h2 className="font-semibold">
                {report.data.tenant.name} · {report.data.period.month}
              </h2>
              <div className="text-sm text-stone-600">
                Celkem:{' '}
                <span className="font-mono font-semibold text-stone-900">
                  {formatCzk(report.data.totals.totalCents)}
                </span>{' '}
                · {report.data.totals.orderCount} objednávek
              </div>
            </div>
          </CardHeader>
          <CardBody className="p-0">
            {report.data.users.length === 0 ? (
              <p className="p-4 text-stone-500">V tomto měsíci nejsou žádné potvrzené objednávky.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-stone-50">
                  <tr className="text-left text-xs uppercase tracking-wide text-stone-500">
                    <th className="px-4 py-2">Strávník</th>
                    <th className="px-4 py-2">E-mail</th>
                    <th className="px-4 py-2 text-right">Obědů</th>
                    <th className="px-4 py-2 text-right">Celkem</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200">
                  {report.data.users.map((u) => (
                    <tr key={u.userId}>
                      <td className="px-4 py-2 font-medium">{u.name}</td>
                      <td className="px-4 py-2 text-stone-500">{u.email}</td>
                      <td className="px-4 py-2 text-right font-mono">{u.orderCount}</td>
                      <td className="px-4 py-2 text-right font-mono">{formatCzk(u.totalCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
