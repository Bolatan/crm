import { requiresControlledWorkspace } from './dashboard-access.mjs';

// fetch wrapper for the Express API. If the session has expired (401) the user is sent to /login.
export async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, { credentials: 'same-origin', ...init });
  if (res.status === 401 && typeof window !== 'undefined') {
    window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname)}`);
  }
  if (res.status === 403 && typeof window !== 'undefined' &&
      window.location.pathname !== '/oik' && await requiresControlledWorkspace(res)) {
    window.location.replace('/oik');
  }
  return res;
}

export async function signOut(): Promise<void> {
  await fetch('/backend/v1/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => undefined);
  window.location.assign('/login');
}
