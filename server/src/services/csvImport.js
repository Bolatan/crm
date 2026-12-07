import Lead, { LEAD_SOURCES } from '../models/Lead.js';
import FieldMapping from '../models/FieldMapping.js';
import { applyFieldMapping } from './mapping.js';
import { findDuplicate } from './duplicates.js';
import { normaliseEmail, normalisePhone } from './normalize.js';

/**
 * Minimal RFC-4180 CSV parser supporting quoted fields, embedded commas/newlines,
 * escaped quotes (""), and UTF-8 BOM.
 */
export function parseCsv(text) {
  const input = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const nonEmpty = rows.filter((r) => r.some((cell) => String(cell).trim() !== ''));
  if (!nonEmpty.length) return { headers: [], records: [] };

  const headers = nonEmpty[0].map((h) => String(h).trim());
  const records = nonEmpty.slice(1).map((cells) => {
    const obj = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = cells[idx] !== undefined ? String(cells[idx]).trim() : '';
    });
    return obj;
  });

  return { headers, records };
}

export async function importCsvLeads({
  csvText,
  rows: rawRows,
  mappingId = null,
  rules = null,
  defaultSource = 'website',
  defaultCampaign = null,
}) {
  let records = rawRows;
  let headers = [];
  if (!Array.isArray(records)) {
    const parsed = parseCsv(csvText);
    headers = parsed.headers;
    records = parsed.records;
  }

  let mapping = null;
  if (rules?.length) {
    mapping = { rules };
  } else if (mappingId) {
    mapping = await FieldMapping.findById(mappingId);
  }

  const source = LEAD_SOURCES.includes(defaultSource) ? defaultSource : 'website';
  const summary = {
    total: records.length,
    created: 0,
    duplicates: 0,
    skippedIdempotent: 0,
    failed: 0,
    errors: [],
    headers,
  };

  for (let idx = 0; idx < records.length; idx += 1) {
    const row = records[idx];
    try {
      const mapped = applyFieldMapping(row, mapping);
      const name = mapped.name || mapped.email || mapped.phone;
      if (!name) {
        summary.failed += 1;
        summary.errors.push({ row: idx + 1, error: 'Missing name, email, or phone' });
        continue;
      }

      const platform = mapped.platform || source;
      const externalId = mapped.platform_lead_id ? String(mapped.platform_lead_id) : null;
      if (externalId) {
        const existing = await Lead.findOne({ platform, platform_lead_id: externalId }).select('_id');
        if (existing) {
          summary.skippedIdempotent += 1;
          continue;
        }
      }

      const email = mapped.email ? String(mapped.email).trim().toLowerCase() : null;
      const normalised_email = normaliseEmail(email);
      const normalised_phone = normalisePhone(mapped.phone);
      const phone = normalised_phone || (mapped.phone ? String(mapped.phone) : null);
      const validation_flags = [];
      if (email && !normalised_email) validation_flags.push('invalid_email');
      if (mapped.phone && !normalised_phone) validation_flags.push('invalid_phone');
      const dup = await findDuplicate({ email: normalised_email, phone: normalised_phone });

      const consent = Boolean(mapped.consent_marketing);
      await Lead.create({
        name: String(name).slice(0, 200),
        email,
        phone,
        company: mapped.company ?? null,
        message: mapped.message ?? null,
        value: typeof mapped.value === 'number' ? mapped.value : null,
        notes: mapped.notes ?? null,
        source,
        platform,
        platform_lead_id: externalId,
        campaign: mapped.campaign ?? defaultCampaign ?? null,
        page_name: mapped.page_name ?? null,
        form_name: mapped.form_name ?? null,
        ad_set: mapped.ad_set ?? null,
        ad_name: mapped.ad_name ?? null,
        utm_source: mapped.utm_source ?? null,
        utm_medium: mapped.utm_medium ?? null,
        utm_campaign: mapped.utm_campaign ?? null,
        utm_content: mapped.utm_content ?? null,
        utm_term: mapped.utm_term ?? null,
        fbclid: mapped.fbclid ?? null,
        gclid: mapped.gclid ?? null,
        ttclid: mapped.ttclid ?? null,
        li_fat_id: mapped.li_fat_id ?? null,
        click_id: mapped.click_id ?? null,
        submission_time: mapped.submission_time instanceof Date ? mapped.submission_time : null,
        consent_marketing: consent,
        consent_email: consent,
        consent_sms: consent,
        consent_whatsapp: consent,
        consent_phone: consent,
        consent_source: 'csv_import',
        consent_captured_at: consent ? new Date() : null,
        answers: mapped.answers,
        custom_fields: mapped.custom_fields,
        normalised_email,
        normalised_phone,
        validation_flags,
        is_duplicate: Boolean(dup),
        duplicate_of: dup?._id ?? null,
        raw_payload: row,
      });

      summary.created += 1;
      if (dup) summary.duplicates += 1;
    } catch (err) {
      if (err?.code === 11000) {
        summary.skippedIdempotent += 1;
      } else {
        summary.failed += 1;
        summary.errors.push({ row: idx + 1, error: String(err?.message ?? err) });
      }
    }
  }

  return summary;
}
