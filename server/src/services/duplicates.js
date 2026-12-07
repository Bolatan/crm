import Lead from '../models/Lead.js';

// Flags a likely duplicate by email or phone. The new lead is still created (FR-LM-02 "flag" mode).
export async function findDuplicate({ email, phone }) {
  const or = [];
  if (email) or.push({ email: email.toLowerCase() });
  if (phone) or.push({ phone });
  if (!or.length) return null;
  return Lead.findOne({ $or: or }).sort({ createdAt: 1 }).select('_id');
}
