import { timingSafeEqual } from 'node:crypto';

function safeEqual(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// Server-to-server key. Send it from the Next.js server only, never from browser code.
export function requireApiKey(req, res, next) {
  const expected = process.env.API_KEY;
  if (!expected) return res.status(500).json({ error: 'API_KEY is not configured' });
  if (!safeEqual(req.get('x-api-key') ?? '', expected)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

// Vercel Cron sends "Authorization: Bearer <CRON_SECRET>" when CRON_SECRET is set.
export function requireCronSecret(req, res, next) {
  const expected = process.env.CRON_SECRET;
  if (!expected) return res.status(500).json({ error: 'CRON_SECRET is not configured' });
  if (!safeEqual(req.get('authorization') ?? '', `Bearer ${expected}`)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}
