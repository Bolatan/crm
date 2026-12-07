import { createCipheriv, createDecipheriv, createHmac, randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';

function encryptionKey() {
  const raw = process.env.CONNECTOR_ENCRYPTION_KEY || process.env.JWT_SECRET;
  if (!raw || raw.length < 16) return null;
  return createHash('sha256').update(raw).digest();
}

export function encryptSecret(plain) {
  if (!plain) return null;
  const key = encryptionKey();
  if (!key) return `plain:${plain}`;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecret(stored) {
  if (!stored) return null;
  if (stored.startsWith('plain:')) return stored.slice('plain:'.length);
  if (!stored.startsWith('enc:')) return stored;
  const key = encryptionKey();
  if (!key) throw new Error('CONNECTOR_ENCRYPTION_KEY or JWT_SECRET must be set to decrypt connector tokens');
  const [ivB64, tagB64, dataB64] = stored.slice('enc:'.length).split('.');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64url')), decipher.final()]).toString('utf8');
}

function stateSecret() {
  const value = process.env.JWT_SECRET;
  if (!value || value.length < 32) {
    throw new Error('JWT_SECRET must be set to a random string of 32+ characters');
  }
  return value;
}

export function createOAuthState({ provider, userId, connectorId = null, redirectAfter = '/connectors' }) {
  return jwt.sign(
    { provider, userId, connectorId, redirectAfter, nonce: randomBytes(8).toString('hex') },
    stateSecret(),
    { expiresIn: '15m', algorithm: 'HS256' },
  );
}

export function verifyOAuthState(token, expectedProvider) {
  const payload = jwt.verify(token, stateSecret(), { algorithms: ['HS256'] });
  if (expectedProvider && payload.provider !== expectedProvider) {
    throw new Error('OAuth state provider mismatch');
  }
  return payload;
}

export function verifyHmacSignature(rawBody, headerValue, secret, { prefix = 'sha256=', encoding = 'hex' } = {}) {
  if (!rawBody || !headerValue || !secret) return false;
  if (prefix && !headerValue.startsWith(prefix)) return false;
  const given = prefix ? headerValue.slice(prefix.length) : headerValue;
  const expected = createHmac('sha256', secret).update(rawBody).digest(encoding);
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
