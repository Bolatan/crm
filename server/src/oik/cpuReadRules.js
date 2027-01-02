// Shared, deterministic capture ordering; source submission beats CRM creation.
export const CAPTURE_EPOCH=new Date(0);
export function captureSortDate(submitted,created){
 for(const value of [submitted,created]){
  if(value instanceof Date&&Number.isFinite(+value)&&+value>0)return value;
 }
 return CAPTURE_EPOCH;
}
export const captureSortExpression={$ifNull:[
 {$cond:[{$and:[{$eq:[{$type:'$submission_time'},'date']},{$gt:['$submission_time',CAPTURE_EPOCH]}]},'$submission_time',null]},
 {$cond:[{$and:[{$eq:[{$type:'$created_at'},'date']},{$gt:['$created_at',CAPTURE_EPOCH]}]},'$created_at',CAPTURE_EPOCH]}
]};
export function parseLeadPage(query){
 const limit=query.limit===undefined?50:Number(query.limit);
 if(typeof query.limit==='object'||!Number.isInteger(limit)||limit<1||limit>100)throw Error('Page size must be 1–100');
 if(query.q!==undefined&&(typeof query.q!=='string'||query.q.length>200))throw Error('Invalid lead search');
 let cursor=null;
 if(query.cursor!==undefined){
  if(typeof query.cursor!=='string'||query.cursor.length>150)throw Error('Invalid lead cursor');
  const parts=query.cursor.split('|');
  const date=new Date(parts[0]);
  if(parts.length!==2||!Number.isFinite(+date)||date.toISOString()!==parts[0]||+date<0||!/^[a-f0-9]{24}$/.test(parts[1]))throw Error('Invalid lead cursor');
  cursor={date,id:parts[1]};
 }
 return {limit,q:(query.q||'').trim(),cursor};
}
export const encodeLeadCursor=doc=>new Date(doc.capture_sort_at||doc.__captureSort).toISOString()+'|'+String(doc._id);
export function cursorClause(field,cursor){
 return cursor?{$or:[{[field]:{$lt:cursor.date}},{[field]:cursor.date,_id:{$lt:cursor.id}}]}:{};
}
export function mergeLeadPages(indexed,legacy,limit){
 const sorted=[...indexed,...legacy].sort((a,b)=>+new Date(b.capture_sort_at||b.__captureSort)-+new Date(a.capture_sort_at||a.__captureSort)||String(b._id).localeCompare(String(a._id)));
 // A bounded migration may move a row between queries; deduplicate by ID.
 const unique=[...new Map(sorted.map(row=>[String(row._id),row])).values()];
 const page=unique.slice(0,limit);
 return {page,nextCursor:unique.length>limit?encodeLeadCursor(page[page.length-1]):null};
}
export const escapeSearch=text=>text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
export const searchFields=agent=>agent?['status','source']:['name','status','source','email','phone','form_name','form_id','first_touch.form_name','first_touch.form_id','custom_fields.interest','custom_fields.nextAction','custom_fields.nextActionDate','custom_fields.nextActionTime','consent_basis','submission_time','created_at','conversion.convertedByName','conversion.ownerName'];
const dateExpr=field=>({$convert:{input:field,to:'date',onError:null,onNull:null}});
export function dashboardPipeline(filter,module,now,confirmed=false){
 const since=new Date(+now-7*86400000),due=dateExpr('$details.slaDueAt'),rent=dateExpr('$details.rentDueAt');
 const group={_id:'$status',count:{$sum:1},weekly:{$sum:{$cond:[{$gt:[dateExpr({$ifNull:['$createdAt','$created_at']}),since]},1,0]}}};
 if(confirmed)group.confirmedMinor={$sum:{$cond:[{$eq:['$status','confirmed']},{$ifNull:['$amountMinor',0]},0]}};
 if(module==='ticket')group.overdue={$sum:{$cond:[{$and:[{$not:[{$ifNull:['$details.firstResponseAt',false]}]},{$ne:[due,null]},{$lt:[due,now]}]},1,0]}};
 if(module==='tenancy')group.arrears={$sum:{$cond:[{$and:[{$ne:[rent,null]},{$lte:[rent,new Date(+now-7*86400000)]},{$lt:['$paidMinor','$amountMinor']}]},1,0]}};
 return [{$match:filter},{$group:group}];
}
export function dashboardTotals(groups,module,confirmed=false){
 const out={count:0,byStatus:{},weekly:0,...(confirmed?{confirmedMinor:0}:{}),...(module==='ticket'?{overdue:0}:{}),...(module==='tenancy'?{arrears:0}:{})};
 for(const g of groups){
  out.count+=g.count;out.weekly+=g.weekly;out.byStatus[String(g._id)]=g.count;
  for(const k of ['confirmedMinor','overdue','arrears'])if(k in out)out[k]+=g[k]||0;
 }
 return out;
}
