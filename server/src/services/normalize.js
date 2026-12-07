import { parsePhoneNumberFromString } from 'libphonenumber-js';

// E.164 (+2348031234567) so 0803..., +234803... and "p:+234 803..." all match for duplicate checks.
export function normalisePhone(raw) {
  if (!raw) return null;
  const cleaned = String(raw).trim().replace(/^p:/i, '').trim(); // Meta prefixes phone answers with "p:"
  const parsed = parsePhoneNumberFromString(cleaned, process.env.DEFAULT_COUNTRY || 'NG');
  return parsed?.isValid() ? parsed.number : null;
}

export function normaliseEmail(raw) {
  if (!raw) return null;
  const email = String(raw).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}
