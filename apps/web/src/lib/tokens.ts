// We only persist the access token in localStorage. The refresh token now
// lives in an httpOnly cookie set by the API on /auth/login (and rotated on
// /auth/refresh) — the browser stores it, but JS can't read it, which makes
// it resistant to XSS-driven exfiltration.

const ACCESS_KEY = 'kantyna.access';

export function loadAccessToken(): string | null {
  return localStorage.getItem(ACCESS_KEY);
}

export function saveAccessToken(token: string): void {
  localStorage.setItem(ACCESS_KEY, token);
}

export function clearAccessToken(): void {
  localStorage.removeItem(ACCESS_KEY);
}
