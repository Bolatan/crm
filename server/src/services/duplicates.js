import Lead from '../models/Lead.js';

// Flags a likely duplicate by normalised email or E.164 phone. The new lead is still created (FR-LM-02 "flag" mode).
export async function findDuplicate({ email, phone, excludeId }) {
  const or = [];
  if (email) or.push({ normalised_email: email });
  if (phone) or.push({ normalised_phone: phone });
  if (!or.length) return null;
  return Lead.findOne({ $or: or, ...(excludeId && { _id: { $ne: excludeId } }) })
    .sort({ created_at: 1 })
    .select('_id');
}
