// Vercel rewrites /backend/* to /api/index?path=/backend/... and appends the original
// query parameters. Restore the original URL AND keep those parameters, otherwise
// ?limit=, ?status= and ?search= silently disappear in production.
export function restoreBackendUrl(req, _res, next) {
  const q = req.url.indexOf('?');
  if (q === -1) return next();

  const params = new URLSearchParams(req.url.slice(q + 1));
  const routed = params.get('path');
  if (routed?.startsWith('/backend/')) {
    params.delete('path');
    const rest = params.toString();
    req.url = rest ? `${routed}?${rest}` : routed;
  }
  next();
}
