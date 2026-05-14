import { Link, Outlet, useNavigate } from '@tanstack/react-router';
import { useAuth } from '../auth/AuthContext';
import { useBalance } from '../hooks/useCredits';
import { formatCzk } from '../lib/format';
import { Button } from './Button';

export function AppLayout(): React.JSX.Element {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  async function onLogout(): Promise<void> {
    await logout();
    void navigate({ to: '/login' });
  }

  const isOperator = user?.role === 'operator' || user?.role === 'superadmin';

  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b border-stone-200 bg-white">
        <div className="max-w-6xl mx-auto px-4 h-14 flex items-center gap-6">
          <Link to={isOperator ? '/admin' : '/'} className="font-semibold text-brand-600">
            Kantýna
          </Link>
          <nav className="flex gap-4 text-sm text-stone-700 overflow-x-auto">
            {isOperator ? <OperatorNav /> : <DinerNav />}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            {!isOperator ? <BalancePill /> : null}
            {user ? (
              <span className="text-sm text-stone-500 hidden md:inline">
                {user.name}
                {user.tenant ? ` · ${user.tenant.slug}` : ' · operator'}
              </span>
            ) : null}
            <Button variant="ghost" onClick={() => void onLogout()}>
              Odhlásit
            </Button>
          </div>
        </div>
      </header>
      <main className="flex-1 bg-stone-50">
        <div className="max-w-6xl mx-auto px-4 py-6">
          <Outlet />
        </div>
      </main>
    </div>
  );
}

function DinerNav(): React.JSX.Element {
  return (
    <>
      <Link to="/" className="hover:text-stone-900" activeProps={{ className: 'font-semibold' }}>
        Menu
      </Link>
      <Link to="/orders" className="hover:text-stone-900" activeProps={{ className: 'font-semibold' }}>
        Moje objednávky
      </Link>
      <Link to="/credits" className="hover:text-stone-900" activeProps={{ className: 'font-semibold' }}>
        Kredit
      </Link>
    </>
  );
}

function OperatorNav(): React.JSX.Element {
  return (
    <>
      <Link to="/admin" className="hover:text-stone-900" activeProps={{ className: 'font-semibold' }}>
        Přehled
      </Link>
      <Link to="/admin/dishes" className="hover:text-stone-900" activeProps={{ className: 'font-semibold' }}>
        Jídla
      </Link>
      <Link to="/admin/menu-days" className="hover:text-stone-900" activeProps={{ className: 'font-semibold' }}>
        Menu
      </Link>
      <Link to="/admin/reports/cooking-list" className="hover:text-stone-900" activeProps={{ className: 'font-semibold' }}>
        Kuchyně
      </Link>
      <Link to="/admin/reports/invoicing" className="hover:text-stone-900" activeProps={{ className: 'font-semibold' }}>
        Fakturace
      </Link>
      <Link to="/admin/topups" className="hover:text-stone-900" activeProps={{ className: 'font-semibold' }}>
        Topupy
      </Link>
    </>
  );
}

function BalancePill(): React.JSX.Element | null {
  const balance = useBalance();
  if (!balance.data) return null;
  return (
    <span
      className={`hidden sm:inline-flex items-center rounded-full px-3 py-1 text-xs font-mono ${
        balance.data.balanceCents < 0 ? 'bg-red-100 text-red-700' : 'bg-stone-100 text-stone-700'
      }`}
    >
      {formatCzk(balance.data.balanceCents)}
    </span>
  );
}
