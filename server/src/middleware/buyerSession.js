import jwt from 'jsonwebtoken';
import PortalAccount from '../models/PortalAccount.js';
import { connectDB } from '../db.js';

const COOKIE_NAME = 'oik_buyer_session';
const MAX_AGE_SECONDS = 8 * 60 * 60;
const secret = () => {
  const value = process.env.JWT_SECRET;
  if (!value || value.length < 32) throw new Error('JWT_SECRET must be set to a random string of 32+ characters');
  return value;
};

export function issueBuyerSession(res, req, account) {
  const token = jwt.sign({ role: 'buyer' }, secret(), {
    subject: String(account._id),
    audience: 'oik-buyer-portal',
    expiresIn: MAX_AGE_SECONDS,
    algorithm: 'HS256',
  });
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production' || req.get('x-forwarded-proto') === 'https',
    maxAge: MAX_AGE_SECONDS * 1000,
    path: '/backend/v1/portal',
  });
}

export function clearBuyerSession(res) {
  res.clearCookie(COOKIE_NAME, { path: '/backend/v1/portal' });
}

export async function requireBuyer(req, res, next) {
  const cookies = Object.fromEntries(String(req.get('cookie') || '').split(';').map((part) => {
    const index = part.indexOf('=');
    if (index < 1) return ['', ''];
    const key = part.slice(0, index).trim();
    const raw = part.slice(index + 1).trim();
    try { return [key, decodeURIComponent(raw)]; } catch { return [key, raw]; }
  }).filter(([key]) => key));
  const token = cookies[COOKIE_NAME];
  if (!token) return res.status(401).json({ error: 'Buyer sign-in required' });
  let payload;
  try {
    payload = jwt.verify(token, secret(), { algorithms: ['HS256'], audience: 'oik-buyer-portal' });
  } catch {
    clearBuyerSession(res);
    return res.status(401).json({ error: 'Buyer session expired. Please sign in again.' });
  }
  if (payload.role !== 'buyer' || !payload.sub) return res.status(401).json({ error: 'Buyer sign-in required' });
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const origin = req.get('origin');
    if (origin) {
      let originHost;
      try { originHost = new URL(origin).host; } catch { return res.status(403).json({ error: 'Cross-site request blocked' }); }
      if (originHost !== req.get('host')) return res.status(403).json({ error: 'Cross-site request blocked' });
    }
  }
  try {
    await connectDB();
    const account = await PortalAccount.findOne({ _id: payload.sub, active: true }).select('lead email');
    if (!account) {
      clearBuyerSession(res);
      return res.status(401).json({ error: 'Buyer account is unavailable' });
    }
    req.buyer = { id: String(account._id), leadId: String(account.lead), email: account.email };
    next();
  } catch (error) {
    next(error);
  }
}
