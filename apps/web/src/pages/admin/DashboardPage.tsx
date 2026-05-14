import { Link } from '@tanstack/react-router';
import { Card, CardBody } from '../../components/Card';

interface Tile {
  to: '/admin/dishes' | '/admin/menu-days' | '/admin/reports/cooking-list' | '/admin/reports/invoicing' | '/admin/topups';
  title: string;
  desc: string;
}

const tiles: Tile[] = [
  { to: '/admin/dishes', title: 'Jídla', desc: 'Katalog jídel — vytvořit, deaktivovat, upravit cenu' },
  { to: '/admin/menu-days', title: 'Týdenní menu', desc: 'Publikovat a kontrolovat plán pro každého zákazníka' },
  { to: '/admin/reports/cooking-list', title: 'Kolik čeho uvařit', desc: 'Denní agregace porcí přes všechny firmy' },
  { to: '/admin/reports/invoicing', title: 'Fakturace', desc: 'Měsíční podklad pro fakturaci firmě' },
  { to: '/admin/topups', title: 'Dobití kreditu', desc: 'Manuální topup strávníkům' },
];

export function DashboardPage(): React.JSX.Element {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Provozovatel</h1>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map((t) => (
          <Link key={t.to} to={t.to} className="block hover:shadow-md transition rounded-xl">
            <Card>
              <CardBody>
                <p className="font-semibold">{t.title}</p>
                <p className="text-sm text-stone-500 mt-1">{t.desc}</p>
              </CardBody>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
