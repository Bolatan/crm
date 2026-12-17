// Transactional messages only: no advertising, financial details or caller-supplied email bodies.
const messages={
 'subscription:reserved':['Reservation confirmed','Your property reservation has been recorded. Sign in to review its expiry and next steps.',['reserved','claimed']],
 'subscription:cancelled':['Reservation/application cancelled','Your property application has been cancelled. Contact the OiK team if you have questions.',['cancelled']],
 'subscription:expired':['Reservation expired','Your unpaid reservation has expired. Contact the OiK team to discuss availability.',['expired']],
 'payment_plan:active':['Payment plan created','Your payment plan is ready. Sign in to review the instalment schedule.',['active']],
 'purchase_receipt:claimed':['Payment claim received','Your payment claim has been recorded and awaits Finance verification. This is not a confirmed receipt.',['claimed']],
 'purchase_receipt:rejected':['Payment claim not confirmed','Finance did not confirm your payment claim. Contact the OiK team to review it.',['rejected']],
 'client_document:issued':['Client document issued','A document has been issued. Sign in to review your available documents.',['issued']],
 'tenancy:viewing_booked':['Tenancy viewing booked','A viewing has been booked for your tenancy enquiry. Contact the OiK team for arrangements.',['viewing_booked']],
 'tenancy:active':['Tenancy activated','Your tenancy has been activated. Sign in to review your lease and payment schedule.',['active','renewal_due','arrears']],
 'tenancy:renewed':['Tenancy renewed','Your tenancy renewal has been recorded. Sign in to review your updated lease.',['active','renewal_due','arrears']],
 'tenancy:vacated':['Tenancy ended','Your tenancy has been recorded as vacated. Contact the OiK team for any outstanding reconciliation.',['vacated']],
 'ticket:open':['Complaint received','Your service request has been recorded. The OiK team will review it.',['open']],
 'ticket:responded':['Complaint response recorded','The OiK team has recorded a response to your service request. Contact the team if you need further information.',['responded']],
 'ticket:resolved':['Complaint resolution recorded','Your service request has been recorded as resolved. Contact the OiK team if further assistance is required.',['resolved']],
};
const iso=value=>{const d=new Date(value||NaN);return Number.isFinite(+d)?d.toISOString():null;};
export function transactionMessage(module,doc,event){
 const def=messages[module+':'+event],x=doc.details||{};
 if(!def||!x.clientId||!def[2].includes(doc.status))return null;
 const leaseEnd=event==='renewed'?iso(x.leaseEnd):null;
 if(event==='renewed'&&!leaseEnd)return null;
 return {key:['transaction',module,doc.id,event,leaseEnd].filter(Boolean).join(':'),recipientType:'client',recipientId:String(x.clientId),kind:'transaction_notice',module,recordId:String(doc.id),subject:def[0],text:def[1],reminder:{type:'transaction',event,...(leaseEnd?{leaseEnd}:{})}};
}
export function inspectionMessages(doc,now=new Date(),rescheduled=false){
 const x=doc.details||{},at=iso(x.scheduledAt),revision=x.notificationRevision||0;
 if(doc.status!=='booked'||!x.leadId||!at||new Date(at)<=now)return [];
 const base={recipientType:'lead',recipientId:String(x.leadId),kind:'inspection_notice',module:'inspection',recordId:String(doc.id)};
 const formatted=new Intl.DateTimeFormat('en-NG',{timeZone:'Africa/Lagos',dateStyle:'full',timeStyle:'short'}).format(new Date(at))+' WAT';
 const make=(event,subject,nextAt)=>({...base,key:['inspection',doc.id,revision,event].join(':'),subject,text:'Your property inspection is scheduled for '+formatted+'. Contact the OiK team to confirm arrangements.',nextAt,reminder:{type:'inspection',scheduledAt:at,revision}});
 const result=[make('booking',rescheduled?'Inspection rescheduled':'Inspection booking confirmation',now)];
 const reminderAt=new Date(+new Date(at)-86400000);
 if(reminderAt>now)result.push(make('reminder','Upcoming property inspection',reminderAt));
 return result;
}
export function transactionStillRelevant(job,source,now=new Date()){
 const r=job.reminder,x=source.details||{};
 if(r.type==='inspection')return job.module==='inspection'&&job.recipientType==='lead'&&String(x.leadId)===job.recipientId&&source.status==='booked'&&iso(x.scheduledAt)===r.scheduledAt&&(x.notificationRevision||0)===r.revision&&new Date(r.scheduledAt)>now;
 if(r.type==='transaction'){
  const def=messages[job.module+':'+r.event];
  return job.recipientType==='client'&&String(x.clientId)===job.recipientId&&Boolean(def?.[2].includes(source.status))&&(!r.leaseEnd||iso(x.leaseEnd)===r.leaseEnd);
 }
 return false;
}
export function hasRecordedBasis(basis,date,evidence,now=new Date()){
 return ['consent','contract','legal_obligation','legitimate_interest','vital_interest','public_interest'].includes(basis)&&Boolean(iso(date))&&new Date(date)<=now&&typeof evidence==='string'&&Boolean(evidence.trim());
}
