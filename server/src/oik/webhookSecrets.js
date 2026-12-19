// Accept the primary webhook secret plus any extra secrets (comma-separated), so each
// website can have its own secret and one can be rotated without breaking the others.
export const secretList=(primary,extra)=>[...new Set([primary,...String(extra??'').split(',')]
  .map(s=>typeof s==='string'?s.trim():'').filter(Boolean))];
