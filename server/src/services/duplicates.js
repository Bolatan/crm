import Lead from '../models/Lead.js';

// Detects duplicate identity by normalized email/phone and optional exact name + company.
export async function findDuplicate({ email, phone, name, company, includeNameCompany = false, excludeId, identityOnly=false }) {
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
    .select(identityOnly?'_id':'_id name email phone company notes tags conversation_ids primary_conversation_id normalised_email normalised_phone');
}

// Bounded batch prefetch. Results are sorted oldest first, preserving the existing
// duplicate preference; misses always use the exact existing lookup (including
// leads inserted by a concurrently running webhook).
export async function preloadDuplicateIds(identities){
 const emails=[...new Set(identities.map(i=>i.email).filter(Boolean))],phones=[...new Set(identities.map(i=>i.phone).filter(Boolean))];
 const or=[...(emails.length?[{normalised_email:{$in:emails}}]:[]),...(phones.length?[{normalised_phone:{$in:phones}}]:[])];
 if(!or.length)return new Map();
 const rows=await Lead.find({$or:or}).sort({created_at:1,_id:1}).select('_id normalised_email normalised_phone created_at').limit(500).lean();
 const results=new Map();for(const row of rows){for(const key of [row.normalised_email&&'e:'+row.normalised_email,row.normalised_phone&&'p:'+row.normalised_phone])if(key&&!results.has(key))results.set(key,row);}
 return results;
}
export function knownDuplicate(cache,email,phone){
 const a=email&&cache?.get('e:'+email),b=phone&&cache?.get('p:'+phone);if(!a)return b||null;if(!b)return a;return (+new Date(a.created_at)<=+new Date(b.created_at))?a:b;
}
