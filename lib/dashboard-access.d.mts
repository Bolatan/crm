export type DashboardAccess = 'login' | 'oik' | 'legacy' | 'error';
export function resolveDashboardAccess(fetcher?: typeof fetch): Promise<DashboardAccess>;
export function requiresControlledWorkspace(response: Response): Promise<boolean>;
