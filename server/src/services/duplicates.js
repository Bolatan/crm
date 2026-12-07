import Lead from '../models/Lead.js';

// Detects duplicate identity by normalized email/phone and optional exact name + company.
export async function findDuplicate({ email, phone, name, company, includeNameCompany = false, excludeId }) {
  const or = [];
  if (email) or.push({ normalised_email: email });
  if (phone) or.push({ normalised_phone: phone });
  if (includeNameCompany && name && company) {
    const escapedName = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedCompany = String(company).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    or.push({ name: new RegExp('^' + escapedName + '$', 'i'), company: new RegExp('^' + escapedCompany + '$', 'i') });
  }
  if (!or.length) return null;
  return Lead.findOne({ $or: or, ...(excludeId && { _id: { $ne: excludeId } }) })
    .sort({ created_at: 1 })
    .select('_id name email phone company notes tags conversation_ids primary_conversation_id normalised_email normalised_phone');
}
