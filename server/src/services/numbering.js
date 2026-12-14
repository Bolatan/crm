import { Counter } from '../models/Opportunity.js';

/** Next gap-free number such as RCT-2026-000012. Call inside the transaction that uses it. */
export async function nextNumber(prefix, session) {
  const year = new Date().getUTCFullYear();
  const counter = await Counter.findByIdAndUpdate(
    `${prefix.toLowerCase()}-${year}`,
    { $inc: { seq: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true, session },
  );
  return `${prefix}-${year}-${String(counter.seq).padStart(6, '0')}`;
}
