// Contract for the three public lead-intake forms. Never accept arbitrary account,
// payment, authentication or role/assignment fields from a website submission.
export const WEBSITE_FORMS = Object.freeze({
  'site-contact': 'Website contact',
  'property-enquiry': 'Property enquiry',
  'inspection-request': 'Inspection request',
});
const validText = (v, max, required = true) =>
  typeof v === 'string' && v.length <= max && (!required || v.trim().length > 0);
const date = v => typeof v === 'string' && v.length <= 64 && !Number.isNaN(Date.parse(v)) ? new Date(v) : null;

export function websiteLeadFields(body) {
  const b = body || {};
  if (b.source !== 'website' || !Object.hasOwn(WEBSITE_FORMS, b.form_id) ||
      !validText(b.platform_lead_id, 200) || !validText(b.name, 200) ||
      !validText(b.email, 320) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email.trim()) ||
      !validText(b.phone, 50) || b.phone.trim().length < 7 ||
      !validText(b.message, 5000, b.form_id !== 'inspection-request')) return null;
  const property = b.form_id !== 'site-contact';
  if (property && (!validText(b.property_id, 200) || !validText(b.property_title, 500))) return null;
  const preferred = b.form_id === 'inspection-request' ? date(b.preferred_at) : null;
  if (b.form_id === 'inspection-request' && !preferred) return null;
  const submitted = date(b.created_time);
  const submissionTime = submitted && +submitted>0 && submitted<=new Date() ? submitted : null;
  const name = b.name.trim(), email = b.email.trim().toLowerCase(), phone = b.phone.trim(), message = b.message.trim();
  const answers = {name, email, phone, message};
  if (property) Object.assign(answers, {property_id:b.property_id.trim(), property_title:b.property_title.trim()});
  if (preferred) answers.preferred_at = preferred.toISOString();
  return {
    name, email, phone, message, answers,
    source:'website', platform:'website', platform_lead_id:b.platform_lead_id.trim(),
    form_id:b.form_id, form_name:WEBSITE_FORMS[b.form_id], submission_time:submissionTime,
    custom_fields:{interest:property ? answers.property_title : message,
      ...(property ? {property_id:answers.property_id,property_title:answers.property_title} : {}),
      ...(preferred ? {preferred_at:answers.preferred_at} : {})},
  };
}

// Explicitly select customer-facing fields from newer and older website records.
// Don't expose raw payloads, identity credentials or internal metadata.
export function websiteLeadDetails(x) {
  if (x.source !== 'website') return {};
  const form = x.form_id || x.answers?.form_id || x.custom_fields?.form_id;
  const read = key => x.answers?.[key] ?? x.custom_fields?.[key];
  return {
    message: x.message ?? read('message'),
    submittedPhone: read('phone') !== x.phone ? read('phone') : undefined,
    formName: x.form_name || (Object.hasOwn(WEBSITE_FORMS, form) ? WEBSITE_FORMS[form] : form),
    submittedAt: x.submission_time || x.created_at,
    websiteSubmissionId: x.platform_lead_id,
    propertyId: read('property_id'),
    propertyTitle: read('property_title'),
    preferredInspectionAt: read('preferred_at'),
  };
}
