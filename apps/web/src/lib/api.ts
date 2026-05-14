import { clearAccessToken, loadAccessToken, saveAccessToken } from './tokens';
import type { ProblemDetails } from './types';

const API_BASE = '/api/v1';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly problem: ProblemDetails,
  ) {
    super(problem.detail ?? problem.title ?? `HTTP ${status}`);
  }
}

type Method = 'GET' | 'POST' | 'DELETE' | 'PATCH' | 'PUT';

interface RequestOptions {
  method?: Method;
  body?: unknown;
  headers?: Record<string, string>;
  /** Internal — prevents recursive refresh loops. */
  _retried?: boolean;
}

let refreshInFlight: Promise<string | null> | null = null;
let onAuthLost: (() => void) | null = null;

export function registerAuthLostHandler(fn: () => void): void {
  onAuthLost = fn;
}

async function doRefresh(): Promise<string | null> {
  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { accessToken: string };
    saveAccessToken(body.accessToken);
    return body.accessToken;
  } catch {
    return null;
  }
}

/**
 * Single-flight refresh: if a refresh is already running, every concurrent
 * caller awaits the same promise instead of racing with N parallel
 * /auth/refresh requests (which the server's rotation would reject as reuse).
 */
async function ensureRefreshed(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = doRefresh().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

export async function api<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const access = loadAccessToken();
  const headers: Record<string, string> = {
    accept: 'application/json',
    ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
    ...opts.headers,
  };
  if (access) headers.authorization = `Bearer ${access}`;

  const res = await fetch(`${API_BASE}${path}`, {
    method: opts.method ?? 'GET',
    headers,
    // credentials: 'include' so the httpOnly refresh cookie ships on
    // /auth/refresh and /auth/logout (and harmlessly on other endpoints).
    credentials: 'include',
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });

  if (res.status === 401 && !opts._retried) {
    const refreshed = await ensureRefreshed();
    if (refreshed) {
      return api<T>(path, { ...opts, _retried: true });
    }
    clearAccessToken();
    onAuthLost?.();
  }

  if (!res.ok) {
    let problem: ProblemDetails;
    try {
      problem = (await res.json()) as ProblemDetails;
    } catch {
      problem = { type: 'about:blank', title: res.statusText, status: res.status };
    }
    throw new ApiError(res.status, problem);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
