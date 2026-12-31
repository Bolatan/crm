import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import { connectDB } from '../db.js';
import { OikSession } from '../oik/models.js';
import { enabled, roleFor, accountRoleFor, accountRolesFor, operationalRoles } from '../oik/policy.js';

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

export async function issueSession(res, req, user) {
  const session = enabled() ? await OikSession.create({user:user._id,version:user.sessionVersion||0,lastSeen:new Date(),expiresAt:new Date(Date.now()+MAX_AGE_SECONDS*1000)}) : null;
  const token = jwt.sign({ role: user.role, version:user.sessionVersion||0, sid:session?.id }, secret(), {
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

async function authenticate(req, res, next, touchSession) {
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

  // Preserve the established CRM's session semantics outside the controlled cutover.
  // A controlled-mode token may never fall back to a legacy route.
  if(!enabled()){
    if(payload.sid||!['admin','manager','rep'].includes(payload.role))return res.status(401).json({error:'Sign in again'});
    req.user={id:payload.sub,role:payload.role};
    return next();
  }
  if(!payload.sid)return res.status(401).json({error:'MFA sign-in required'});
  try {
    await connectDB();
    const user=await User.findOne({_id:payload.sub,active:true}).select('role assignedRoles team clientId sessionVersion mustSetPassword passwordResetRequired mustChangePassword deletedAt');
    if(!user||user.deletedAt||user.mustSetPassword||user.passwordResetRequired||user.mustChangePassword||(user.sessionVersion||0)!==(payload.version||0))return res.status(401).json({error:'Access revoked. Sign in again.'});
    if(enabled()){
      const idle=operationalRoles(user).some(r=>['admin','finance','hr'].includes(r))?15:60;
      const now=new Date();
      const filter={_id:payload.sid,user:user._id,version:user.sessionVersion||0,expiresAt:{$gt:now},lastSeen:{$gt:new Date(+now-idle*60000)}};
      const live=touchSession?await OikSession.findOneAndUpdate(filter,{$set:{lastSeen:now}}):await OikSession.exists(filter);
      if(!live)return res.status(401).json({error:'Session expired. Sign in again.'});
    }
    req.user={id:user.id,role:enabled()?roleFor(user.role):user.role,accountRole:accountRoleFor(user.role),assignedRoles:accountRolesFor(user),sessionVersion:user.sessionVersion||0,team:user.team,clientId:user.clientId,sid:payload.sid};
    next();
  }catch(error){next(error);}
}

// Background read-only polling validates the session without extending its idle lifetime.
export const requireAuth=(req,res,next)=>authenticate(req,res,next,true);
export const requirePassiveAuth=(req,res,next)=>authenticate(req,res,next,false);

export const requireRole =
  (...roles) =>
  (req, res, next) =>
    roles.includes(req.user?.role) ? next() : res.status(403).json({ error: 'You do not have permission to do that' });
