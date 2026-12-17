/** Resolve the home dashboard before mounting any legacy data consumers. */
export async function resolveDashboardAccess(fetcher = fetch) {
  try {
    const response = await fetcher('/backend/v1/auth/me', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (response.status === 401) return 'login';
    if (!response.ok) return 'error';
    const data = await response.json();
    if (!data?.user || typeof data.user !== 'object' || Array.isArray(data.user)) return 'error';
    if (data.oikMode === true) return 'oik';
    if (data.oikMode === false) return 'legacy';
    return 'error';
  } catch {
    return 'error';
  }
}

/** Only the server's explicit workspace cutover response is a routing instruction. */
export async function requiresControlledWorkspace(response) {
  if (response.status !== 403) return false;
  try {
    const data = await response.clone().json();
    return data?.code === 'OIK_WORKSPACE_REQUIRED';
  } catch {
    return false;
  }
}
