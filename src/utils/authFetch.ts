/**
 * Authenticated fetch helper that attaches the in-memory signed Bearer token
 * alongside the HttpOnly partitioned edms_session cookie.
 */

export const AUTH_TOKEN_KEY = 'edms_auth_token';

let inMemoryAuthToken: string | null = null;

function clearLegacyStoredToken(): void {
  try {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    sessionStorage.removeItem(AUTH_TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

export function saveAuthToken(token: string | undefined | null, _rememberMe = true): void {
  if (!token) return;
  inMemoryAuthToken = token;
  clearLegacyStoredToken();
}

export function clearAuthToken(): void {
  inMemoryAuthToken = null;
  clearLegacyStoredToken();
}

export async function refreshAuthSession(): Promise<{ authenticated: boolean; user?: any; token?: string } | null> {
  try {
    const res = await fetch('/api/auth/session', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.authenticated && data?.token) {
      saveAuthToken(data.token);
      return data;
    }
    return null;
  } catch {
    return null;
  }
}

export async function authFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const token = getAuthToken();
  const headers = new Headers(init.headers || {});
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(input, {
    credentials: init.credentials ?? 'include',
    ...init,
    headers,
  });
}
