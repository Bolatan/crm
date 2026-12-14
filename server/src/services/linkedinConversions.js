import { createHash } from 'node:crypto';
import { decryptSecret } from './crypto.js';
import Connector from '../models/Connector.js';

const hash = (value) => createHash('sha256').update(String(value).trim().toLowerCase().replace(/\s+/g, '')).digest('hex');

export async function sendLinkedInConversion(lead, eventName) {
  if (!lead || (!lead.li_fat_id && lead.platform !== 'linkedin' && lead.source !== 'linkedin')) return { skipped: true, reason: 'not_linkedin_attributed' };
  if (!lead.consent_marketing) return { skipped: true, reason: 'missing_marketing_consent' };
  const connector = await Connector.findOne({ provider: 'linkedin', status: { $in: ['connected', 'expiring'] } }).sort({ updatedAt: -1 });
  const config = connector?.config?.marketing || {};
  const conversionId = config.conversionRules?.[eventName] || process.env[`LINKEDIN_CAPI_${eventName.toUpperCase()}_CONVERSION_URN`];
  const token = decryptSecret(connector?.accessToken) || process.env.LINKEDIN_ACCESS_TOKEN;
  if (!token || !conversionId) return { skipped: true, reason: 'linkedin_capi_not_configured' };
  const userIds = [];
  if (lead.email) userIds.push({ idType: 'SHA256_EMAIL', idValue: hash(lead.email) });
  if (lead.li_fat_id) userIds.push({ idType: 'LINKEDIN_FIRST_PARTY_ADS_TRACKING_UUID', idValue: lead.li_fat_id });
  const rawPhone = lead.normalised_phone || (String(lead.phone || '').startsWith('+') ? lead.phone : null);
  if (rawPhone && /^\+?[1-9]\d{7,14}$/.test(String(rawPhone).replace(/[\s().-]/g, ''))) { const phone = String(rawPhone).replace(/\D/g, ''); userIds.push({ idType: 'SHA256_PHONE', idValue: createHash('sha256').update(phone).digest('hex') }); }
  if (!userIds.length) return { skipped: true, reason: 'no_match_identifiers' };
  const eventId = `crm-${lead._id}-${eventName}`;
  const payload = {
    conversion: conversionId.startsWith('urn:') ? conversionId : `urn:lla:llaPartnerConversion:${conversionId}`,
    conversionHappenedAt: Date.now(),
    user: { userIds, userInfo: { ...(lead.country ? { countryCode: lead.country } : {}) } },
    eventId,
  };
  const response = await fetch('https://api.linkedin.com/rest/conversionEvents', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Linkedin-Version': process.env.LINKEDIN_API_VERSION || '202611',
      'X-Restli-Protocol-Version': '2.0.0',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(12000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message || body.error || `LinkedIn Conversions API returned ${response.status}`);
  return { sent: true, eventId, status: response.status };
}
