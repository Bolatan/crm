export const CORE_TARGET_FIELDS = [
  { key: 'name', label: 'Full Name' },
  { key: 'first_name', label: 'First Name (combines into Name)' },
  { key: 'last_name', label: 'Last Name (combines into Name)' },
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Phone' },
  { key: 'company', label: 'Company' },
  { key: 'message', label: 'Message / Inquiry' },
  { key: 'custom_fields.interest', label: 'Interest' },
  { key: 'campaign', label: 'Campaign' },
  { key: 'value', label: 'Estimated Value' },
  { key: 'notes', label: 'Notes' },
  { key: 'consent_marketing', label: 'Marketing Consent' },
  { key: 'utm_source', label: 'UTM Source' },
  { key: 'utm_medium', label: 'UTM Medium' },
  { key: 'utm_campaign', label: 'UTM Campaign' },
  { key: 'utm_content', label: 'UTM Content' },
  { key: 'utm_term', label: 'UTM Term' },
  { key: 'fbclid', label: 'Meta Click ID (fbclid)' },
  { key: 'gclid', label: 'Google Click ID (gclid)' },
  { key: 'ttclid', label: 'TikTok Click ID (ttclid)' },
  { key: 'li_fat_id', label: 'LinkedIn Click ID (li_fat_id)' },
  { key: 'click_id', label: 'Generic Click ID' },
  { key: 'platform_lead_id', label: 'Platform Lead ID' },
  { key: 'page_name', label: 'Page Name' },
  { key: 'form_name', label: 'Form Name' },
  { key: 'ad_set', label: 'Ad Set' },
  { key: 'ad_name', label: 'Ad Name' },
  { key: 'submission_time', label: 'Submission Time' },
];

export const safeKey = (name) => String(name).replace(/\./g, '_').replace(/^\$/, '_').trim();

export function applyTransform(rawValue, transform = 'none') {
  if (rawValue === undefined || rawValue === null) return null;
  const val = Array.isArray(rawValue) ? rawValue.join(', ') : rawValue;
  switch (transform) {
    case 'trim':
      return String(val).trim();
    case 'lowercase':
      return String(val).trim().toLowerCase();
    case 'number': {
      const n = Number(String(val).replace(/[^0-9.-]/g, ''));
      return Number.isFinite(n) ? n : null;
    }
    case 'boolean': {
      if (typeof val === 'boolean') return val;
      const s = String(val).trim().toLowerCase();
      return ['true', '1', 'yes', 'y', 'checked', 'agreed'].includes(s);
    }
    case 'date': {
      const d = new Date(val);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    default:
      return typeof val === 'string' ? val.trim() : val;
  }
}

const DEFAULT_ALIASES = {
  full_name: 'name',
  name: 'name',
  first_name: 'first_name',
  firstname: 'first_name',
  last_name: 'last_name',
  lastname: 'last_name',
  email: 'email',
  email_address: 'email',
  work_email: 'email',
  phone: 'phone',
  phone_number: 'phone',
  mobile: 'phone',
  company: 'company',
  company_name: 'company',
  organization: 'company',
  message: 'message',
  comments: 'message',
  notes: 'notes',
  campaign: 'campaign',
  budget: 'value',
  value: 'value',
  consent: 'consent_marketing',
  consent_marketing: 'consent_marketing',
};

/**
 * Applies saved per-form or reusable FieldMapping rules to a flat dictionary of answers.
 * Falls back to sensible standard-field aliases when no explicit rule overrides a key.
 */
export function applyFieldMapping(rawAnswers = {}, mapping = null) {
  const answers = {};
  for (const [k, v] of Object.entries(rawAnswers ?? {})) {
    if (v !== undefined && v !== null && v !== '') {
      answers[safeKey(k)] = Array.isArray(v) ? v.join(', ') : v;
    }
  }

  const mapped = {
    custom_fields: {},
    answers,
  };
  let firstName = '';
  let lastName = '';

  const rulesBySource = new Map();
  if (mapping?.rules?.length) {
    for (const rule of mapping.rules) {
      rulesBySource.set(safeKey(rule.sourceKey), rule);
      rulesBySource.set(String(rule.sourceKey).toLowerCase(), rule);
    }
  }

  const assignTarget = (target, value) => {
    if (value === null || value === undefined || value === '') return;
    if (target === 'first_name') {
      firstName = String(value).trim();
      return;
    }
    if (target === 'last_name') {
      lastName = String(value).trim();
      return;
    }
    if (target.startsWith('custom_fields.')) {
      const key = safeKey(target.slice('custom_fields.'.length));
      mapped.custom_fields[key] = value;
      return;
    }
    if (target === 'email') {
      mapped.email = String(value).trim().toLowerCase();
      return;
    }
    mapped[target] = value;
  };

  for (const [rawKey, rawVal] of Object.entries(rawAnswers ?? {})) {
    const sk = safeKey(rawKey);
    const rule = rulesBySource.get(sk) ?? rulesBySource.get(rawKey.toLowerCase());
    if (rule) {
      assignTarget(rule.targetField, applyTransform(rawVal, rule.transform));
    } else {
      const alias = DEFAULT_ALIASES[sk.toLowerCase()];
      if (alias) {
        assignTarget(alias, applyTransform(rawVal, 'trim'));
      } else if (rawVal !== undefined && rawVal !== null && rawVal !== '') {
        mapped.custom_fields[sk] = Array.isArray(rawVal) ? rawVal.join(', ') : rawVal;
      }
    }
  }

  if (!mapped.name && (firstName || lastName)) {
    mapped.name = [firstName, lastName].filter(Boolean).join(' ');
  }
  return mapped;
}
