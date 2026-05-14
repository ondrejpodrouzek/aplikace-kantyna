import { useState, type FormEvent } from 'react';
import { useCreateDish, useDishes } from '../../hooks/useAdmin';
import { ApiError } from '../../lib/api';
import { formatCzk } from '../../lib/format';
import { Button } from '../../components/Button';
import { Card, CardBody, CardHeader } from '../../components/Card';

export function DishesPage(): React.JSX.Element {
  const { data, isLoading } = useDishes();
  const create = useCreateDish();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [allergens, setAllergens] = useState('');
  const [price, setPrice] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    setError(null);
    const priceCents = Math.round(Number(price.replace(',', '.')) * 100);
    if (!name.trim() || !Number.isFinite(priceCents) || priceCents <= 0) {
      setError('Vyplň jméno a cenu.');
      return;
    }
    try {
      await create.mutateAsync({
        name: name.trim(),
        description: description.trim() || null,
        allergens: allergens.split(',').map((s) => s.trim()).filter(Boolean),
        defaultPriceCents: priceCents,
      });
      setName('');
      setDescription('');
      setAllergens('');
      setPrice('');
    } catch (err) {
      setError(err instanceof ApiError ? err.problem.detail ?? err.problem.title : 'Vytvoření selhalo.');
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Jídla</h1>

      <Card>
        <CardHeader>
          <h2 className="font-semibold">Nové jídlo</h2>
        </CardHeader>
        <CardBody>
          <form onSubmit={onSubmit} className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-stone-700">Název</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded-md border-stone-300 shadow-sm focus:ring-brand-500 focus:border-brand-500"
                required
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-stone-700">Popis</label>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="mt-1 w-full rounded-md border-stone-300 shadow-sm focus:ring-brand-500 focus:border-brand-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-stone-700">Alergeny (čárkou)</label>
              <input
                value={allergens}
                onChange={(e) => setAllergens(e.target.value)}
                placeholder="gluten, milk, celery"
                className="mt-1 w-full rounded-md border-stone-300 shadow-sm focus:ring-brand-500 focus:border-brand-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-stone-700">Výchozí cena (Kč)</label>
              <input
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="145"
                inputMode="decimal"
                className="mt-1 w-full rounded-md border-stone-300 shadow-sm focus:ring-brand-500 focus:border-brand-500"
                required
              />
            </div>
            {error ? (
              <div role="alert" className="sm:col-span-2 rounded-md bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
                {error}
              </div>
            ) : null}
            <div className="sm:col-span-2 flex justify-end">
              <Button type="submit" loading={create.isPending}>
                Přidat jídlo
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <h2 className="font-semibold">Katalog</h2>
        </CardHeader>
        <CardBody className="p-0">
          {isLoading ? (
            <p className="p-4 text-stone-500">Načítám…</p>
          ) : (data?.items.length ?? 0) === 0 ? (
            <p className="p-4 text-stone-500">Žádná jídla. Začni přidáním nahoře.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-stone-50">
                <tr className="text-left text-xs uppercase tracking-wide text-stone-500">
                  <th className="px-4 py-2">Název</th>
                  <th className="px-4 py-2">Alergeny</th>
                  <th className="px-4 py-2">Cena</th>
                  <th className="px-4 py-2">Stav</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200">
                {data!.items.map((d) => (
                  <tr key={d.id}>
                    <td className="px-4 py-2">
                      <p className="font-medium">{d.name}</p>
                      {d.description ? <p className="text-xs text-stone-500">{d.description}</p> : null}
                    </td>
                    <td className="px-4 py-2 text-stone-600 text-xs">
                      {d.allergens.length > 0 ? d.allergens.join(', ') : '—'}
                    </td>
                    <td className="px-4 py-2 font-mono">{formatCzk(d.defaultPriceCents)}</td>
                    <td className="px-4 py-2">
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs ${
                          d.active ? 'bg-green-100 text-green-800' : 'bg-stone-100 text-stone-600'
                        }`}
                      >
                        {d.active ? 'Aktivní' : 'Neaktivní'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
