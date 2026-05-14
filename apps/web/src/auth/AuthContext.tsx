import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, registerAuthLostHandler } from '../lib/api';
import { clearAccessToken, loadAccessToken, saveAccessToken } from '../lib/tokens';
import type { AuthLoginResponse, UserMe } from '../lib/types';

interface AuthState {
  user: UserMe | null;
  loading: boolean;
  login: (input: { tenant?: string; email: string; password: string }) => Promise<UserMe>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthCtx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const [user, setUser] = useState<UserMe | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchMe = useCallback(async (): Promise<void> => {
    try {
      const me = await api<UserMe>('/me');
      setUser(me);
    } catch {
      setUser(null);
    }
  }, []);

  useEffect(() => {
    registerAuthLostHandler(() => setUser(null));
    if (loadAccessToken()) {
      fetchMe().finally(() => setLoading(false));
    } else {
      setLoading(false);
    }
  }, [fetchMe]);

  const login = useCallback(
    async (input: { tenant?: string; email: string; password: string }): Promise<UserMe> => {
      const res = await api<AuthLoginResponse>('/auth/login', {
        method: 'POST',
        body: input,
      });
      // Only the access token is stored client-side; the refresh token now
      // arrives as an httpOnly cookie set by the server.
      saveAccessToken(res.accessToken);
      const me = await api<UserMe>('/me');
      setUser(me);
      return me;
    },
    [],
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      // Best-effort — server revokes the refresh family and clears the cookie.
      await api<void>('/auth/logout', { method: 'POST', body: {} });
    } catch {
      // Network/server fail: still drop local access state below.
    }
    clearAccessToken();
    setUser(null);
  }, []);

  const value = useMemo<AuthState>(
    () => ({ user, loading, login, logout, refresh: fetchMe }),
    [user, loading, login, logout, fetchMe],
  );

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
