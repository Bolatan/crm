import jwt from 'jsonwebtoken';

export const COOKIE_NAME = 'crm_session';
const MAX_AGE_SECONDS = 8 * 60 * 60;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Read at request time so a missing secret fails the request, not the build.
function secret() {
  const value = process.env.JWT_SECRET;
  if (!value || value.length < 32) throw new Error('JWT_SECRET must be set to a random string of 32+ characters');
  return value;
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const key = part.slice(0, i).trim();
    const raw = part.slice(i + 1).trim();
    try {
      out[key] = decodeURIComponent(raw);
    } catch {
      out[key] = raw;
    }
  }
  return out;
}

export function issueSession(res, req, user) {
  const token = jwt.sign({ role: user.role }, secret(), {
    subject: String(user._id ?? user.id),
    expiresIn: MAX_AGE_SECONDS,
    algorithm: 'HS256',
  });
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true, // not readable from page scripts
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production' || req.get('x-forwarded-proto') === 'https',
    maxAge: MAX_AGE_SECONDS * 1000,
    path: '/',
  });
}

export const clearSession = (res) => res.clearCookie(COOKIE_NAME, { path: '/' });

export function requireAuth(req, res, next) {
  const token = parseCookies(req.get('cookie'))[COOKIE_NAME];
  if (!token) return res.status(401).json({ error: 'Authentication required' });

  const key = secret();
  let payload;
  try {
    payload = jwt.verify(token, key, { algorithms: ['HS256'] });
  } catch {
    return res.status(401).json({ error: 'Session expired, please sign in again' });
  }

  // CSRF defence on top of SameSite=Lax: browsers always send Origin on cross-site writes.
  if (!SAFE_METHODS.has(req.method)) {
    const origin = req.get('origin');
    if (origin) {
      let host = null;
      try {
        host = new URL(origin).host;
      } catch {
        /* malformed Origin is rejected below */
      }
      if (host !== req.get('host')) return res.status(403).json({ error: 'Cross-site request blocked' });
    }
  }

  req.user = { id: payload.sub, role: payload.role };
  next();
}

export const requireRole =
  (...roles) =>
  (req, res, next) =>
    roles.includes(req.user?.role) ? next() : res.status(403).json({ error: 'You do not have permission to do that' });
