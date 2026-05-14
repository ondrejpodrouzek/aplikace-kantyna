import { useState, type FormEvent } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../lib/api';
import { Button } from '../components/Button';
import { Card, CardBody, CardHeader } from '../components/Card';

export function LoginPage(): React.JSX.Element {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [tenant, setTenant] = useState('alfa');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const me = await login({ tenant: tenant.trim() || undefined, email: email.trim(), password });
      // Send operators straight to their dashboard so they don't 403 on /menu-days.
      const dest = me.role === 'operator' || me.role === 'superadmin' ? '/admin' : '/';
      await navigate({ to: dest });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.problem.detail ?? err.problem.title);
      } else {
        setError('Přihlášení selhalo. Zkus to znovu.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center px-4 bg-stone-100">
      <Card className="w-full max-w-md">
        <CardHeader>
          <h1 className="text-xl font-semibold">Kantýna — přihlášení</h1>
          <p className="text-sm text-stone-500 mt-1">
            Zadej slug své firmy a přístupové údaje. Operator / superadmin nechá slug prázdný.
          </p>
        </CardHeader>
        <CardBody>
          <form onSubmit={onSubmit} className="space-y-3">
            <div>
              <label htmlFor="tenant" className="block text-sm font-medium text-stone-700">
                Firma (slug)
              </label>
              <input
                id="tenant"
                value={tenant}
                onChange={(e) => setTenant(e.target.value)}
                className="mt-1 w-full rounded-md border-stone-300 shadow-sm focus:ring-brand-500 focus:border-brand-500"
                autoComplete="organization"
                placeholder="alfa / beta / gama"
              />
            </div>
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-stone-700">
                E-mail
              </label>
              <input
                id="email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-md border-stone-300 shadow-sm focus:ring-brand-500 focus:border-brand-500"
                autoComplete="email"
              />
            </div>
            <div>
              <label htmlFor="password" className="block text-sm font-medium text-stone-700">
                Heslo
              </label>
              <input
                id="password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-md border-stone-300 shadow-sm focus:ring-brand-500 focus:border-brand-500"
                autoComplete="current-password"
              />
            </div>
            {error ? (
              <div role="alert" className="rounded-md bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
                {error}
              </div>
            ) : null}
            <Button type="submit" loading={submitting} className="w-full">
              Přihlásit se
            </Button>
          </form>
        </CardBody>
      </Card>
    </main>
  );
}
