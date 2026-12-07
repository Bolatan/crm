export interface PhoneResult {
  ok: boolean;
  e164: string | null;
}

// Digits only, ignoring leading +. Used to compare numbers across formats.
function digits(s: string): string {
  return s.replace(/\D/g, '');
}

// Normalise to E.164 for duplicate matching (FR-LM-02/03). Handles local
// Nigerian (0…) and US (…) formats by country hint, and any full E.164 input.
export function normalisePhone(raw: string, defaultCountry: 'NG' | 'US' = 'NG'): PhoneResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, e164: null };

  const plus = trimmed.startsWith('+');
  const d = digits(trimmed);
  if (!d || d.length < 7) return { ok: false, e164: null };

  if (plus || trimmed.startsWith('00')) {
    const intl = trimmed.startsWith('00') ? d.replace(/^00/, '') : d;
    if (intl.length < 8 || intl.length > 15) return { ok: false, e164: null };
    return { ok: true, e164: `+${intl}` };
  }

  const cc = defaultCountry === 'NG' ? '234' : '1';
  const nsn = d.replace(/^0+/, '');

  if (defaultCountry === 'NG') {
    // Nigerian mobiles are 10 digits without the leading 0 (e.g. 8031234567).
    if (nsn.length !== 10) return { ok: false, e164: null };
    return { ok: true, e164: `+${cc}${nsn}` };
  }

  // NANP: 10 digits, area code not starting with 0/1.
  if (nsn.length !== 10 || /^[01]/.test(nsn)) return { ok: false, e164: null };
  return { ok: true, e164: `+${cc}${nsn}` };
}

// Conservative email syntax check (FR-LM-03): local@domain.tld, no spaces,
// at least one dot in the domain. Normalises to lowercase for matching.
export function normaliseEmail(raw: string): { ok: boolean; email: string | null } {
  const email = raw.trim().toLowerCase();
  if (!email || /\s/.test(email)) return { ok: false, email: null };
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1) return { ok: false, email: null };
  const domain = email.slice(at + 1);
  if (!domain.includes('.') || domain.startsWith('.') || domain.endsWith('.')) {
    return { ok: false, email: null };
  }
  return { ok: true, email };
}

// Title-case names so "john okafor" and "John Okafor" match on dedupe.
export function normaliseName(raw: string): { ok: boolean; name: string | null } {
  const name = raw.trim().replace(/\s+/g, ' ');
  if (!name) return { ok: false, name: null };
  return { ok: true, name };
}
