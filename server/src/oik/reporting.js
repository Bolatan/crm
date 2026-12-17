import {DAY} from './policy.js';
export const REPORT_SOURCES={
 lead:{date:'created_at',group:'source',label:'New leads'},
 inspection:{date:'details.attendedAt',group:'details.estateId',label:'Inspections attended',status:['attended']},
 subscription:{date:'createdAt',group:'details.estateId',label:'Subscriptions opened'},
 purchase_receipt:{date:'details.confirmedAt',group:'details.estateId',label:'Receipts confirmed',status:['confirmed'],amount:true},
 allocation:{date:'details.allocatedAt',group:'details.estateId',label:'Allocations issued',status:['issued']},
 ticket:{date:'createdAt',group:'details.priority',label:'Complaints received'},
 opportunity:{date:'createdAt',group:'details.estateId',label:'Opportunities opened'},
 referral_commission:{date:'createdAt',group:'details.referralId',label:'Referral commission claims',amount:true},
 resale:{date:'createdAt',group:'details.estateId',label:'Resale / buy-back cases'},
 tenancy:{date:'createdAt',group:'status',label:'Tenancies opened'},
};
export function reportWindow(days,now=new Date()){
 if(![7,30,90].includes(days))throw new RangeError('Select 7, 30 or 90 days');
 return {from:new Date(+now-days*DAY),to:now};
}
const at=(row,path)=>path.split('.').reduce((v,k)=>v?.[k],row);
export function summarizeReport(rows,spec,{from,to},groupLabels={}){
 const groups=new Map(),statuses=new Map();let count=0,amountMinor=0;
 for(const row of rows){
  const date=new Date(at(row,spec.date));
  if(!Number.isFinite(+date)||date<from||date>to||(spec.status&&!spec.status.includes(row.status)))continue;
  count++;
  const key=String(at(row,spec.group)||'Unclassified'),group=groups.get(key)||{key,label:Object.hasOwn(groupLabels,key)?groupLabels[key]:key,count:0,amountMinor:0};
  group.count++;if(spec.amount){const amount=Number.isSafeInteger(row.amountMinor)?row.amountMinor:0;amountMinor+=amount;group.amountMinor+=amount;}
  groups.set(key,group);statuses.set(row.status,(statuses.get(row.status)||0)+1);
 }
 return {label:spec.label,count,...(spec.amount?{amountMinor}:{}),groups:Array.from(groups.values()).sort((a,b)=>b.count-a.count||a.label.localeCompare(b.label)),statuses:Array.from(statuses,([status,count])=>({status,count}))};
}
export const GOVERNANCE_ITEMS={
 internal_owner:'Named business system owner',
 company_accounts:'Finance-approved company bank accounts',
 verified_layouts:'Registered estate layouts and reconciled unit counts',
 client_reconciliation:'Client ownership and bank reconciliation',
 portal_launch:'External agent portal launch decision',
 dpo:'Named Data Protection Officer',
 retention:'Approved retention schedule by record type',
 privacy_notice:'Approved privacy notice at collection points',
 data_subject_rights:'Data subject requests and response procedure',
 transfer_assessment:'Cross-border transfer assessment and DPA',
 breach_response:'Breach response and notification procedure',
 registration:'NDPC / SCUML registration assessment',
 legal_signoff:'Legal review of titles, marketing and document workflows',
 staff_training:'Role-based training and acceptance testing',
 cutover:'Approved cutover and spreadsheet retirement date',
};
export function validateGovernance(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||!['pending','in_progress','reviewed'].includes(input.status)||typeof input.owner!=='string'||input.owner.length>200||typeof input.evidence!=='string'||input.evidence.length>2000)throw new RangeError('Invalid readiness entry');
 if(input.status==='reviewed'&&(!input.owner.trim()||!input.evidence.trim()))throw new RangeError('Reviewed items require an owner and evidence reference');
 return {status:input.status,owner:input.owner.trim(),evidence:input.evidence.trim()};
}

export function rentRoll(rows,now=new Date()){
 const result={activeCount:0,annualRentMinor:0,arrearsMinor:0,renewalWithin90:0,unverifiedSchedules:0,leases:[]};
 for(const lease of rows){
  if(!['active','renewal_due','arrears'].includes(lease.status))continue;
  const d=lease.details||{};let credit=Math.max(0,(lease.paidMinor||0)-(d.depositMinor||0)),arrears=0;
  const schedule=Array.isArray(d.rentSchedule)?d.rentSchedule:[];
  let verified=schedule.length>0;
  for(const item of [...schedule].sort((a,b)=>+new Date(a.dueAt)-+new Date(b.dueAt))){
   if(!Number.isSafeInteger(item.amountMinor)||item.amountMinor<0||!Number.isFinite(+new Date(item.dueAt))){verified=false;continue;}
   const applied=Math.min(credit,item.amountMinor);credit-=applied;
   if(new Date(item.dueAt)<now)arrears+=item.amountMinor-applied;
  }
  const expiry=new Date(d.leaseEnd),days=Math.ceil((+expiry-+now)/DAY);
  result.activeCount++;result.annualRentMinor+=Number.isSafeInteger(d.annualRentMinor)?d.annualRentMinor:0;
  if(verified)result.arrearsMinor+=arrears;else result.unverifiedSchedules++;
  if(days>=0&&days<=90)result.renewalWithin90++;
  result.leases.push({id:String(lease._id),title:lease.title,status:lease.status,annualRentMinor:d.annualRentMinor||0,arrearsMinor:verified?arrears:null,leaseEnd:Number.isFinite(+expiry)?expiry.toISOString():null});
 }
 return result;
}
