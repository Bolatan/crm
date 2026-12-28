import {digestText} from './followupOversightRules.js';

// All chart geometry is generated from non-negative numeric counts. Staff names
// are escaped and no lead details, external images, scripts or remote chart
// services are included in the email.
const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const count=value=>Number.isSafeInteger(value)&&value>0?value:0;
const table='width="100%" cellspacing="0" cellpadding="0" border="0"';
const colors={overdue:'#b91c1c',today:'#b45309',upcoming:'#2563eb',completed:'#15803d',rescheduled:'#7c3aed',cancelled:'#64748b'};
const metrics=[['Overdue','overdue'],['Due today','today'],['Upcoming','upcoming']];
const outcomes=[['Completed','completed'],['Rescheduled','rescheduled'],['Cancelled','cancelled']];
const value=(row,key)=>count(row?.[key]);
const pairs=(row,entries)=>entries.map(([label,key])=>({label,value:value(row,key),color:colors[key]}));
const heading=label=>'<h2 style="font-size:18px;line-height:24px;color:#0f172a;margin:24px 0 10px">'+escapeHtml(label)+'</h2>';
function bars(title,rows){
 const max=Math.max(1,...rows.map(r=>r.value));
 const body=rows.map(r=>{
  const percent=(100*r.value/max).toFixed(2);
  const remainder=(100-Number(percent)).toFixed(2);
  const bar=Number(percent)>0?'<td width="'+percent+'%" bgcolor="'+r.color+'" height="12" style="height:12px;font-size:1px;line-height:12px">&nbsp;</td>':'';
  const track=Number(remainder)>0?'<td width="'+remainder+'%" bgcolor="#e2e8f0" height="12" style="height:12px;font-size:1px;line-height:12px">&nbsp;</td>':'';
  return '<tr><td style="padding:8px 0 4px;font-size:14px;color:#334155;overflow-wrap:anywhere">'+escapeHtml(r.label)+'</td><td align="right" style="padding:8px 0 4px 8px;font-size:14px;color:#0f172a;font-weight:bold">'+r.value+'</td></tr>'+
   '<tr><td colspan="2" style="padding-bottom:5px"><table role="presentation" '+table+' style="table-layout:fixed"><tr>'+bar+track+'</tr></table></td></tr>';
 }).join('');
 return heading(title)+'<table role="presentation" '+table+' style="border-collapse:collapse">'+body+'</table><p style="margin:4px 0 0;font-size:11px;color:#475569">Bars use the highest count in this chart as the scale.</p>';
}
function staffTable(title,staff,columns){
 const headers=columns.map(([label])=>'<th scope="col" align="right" style="padding:8px 4px;font-size:12px;color:#334155;vertical-align:bottom">'+escapeHtml(label)+'</th>').join('');
 const rows=staff.map((s,i)=>'<tr bgcolor="'+(i%2?'#f8fafc':'#ffffff')+'"><th scope="row" align="left" style="padding:9px 6px;font-size:13px;font-weight:normal;color:#334155;overflow-wrap:anywhere">'+escapeHtml(s.name||'Staff member')+'</th>'+columns.map(([,key])=>'<td align="right" style="font-size:13px;padding:9px 4px;color:'+(colors[key]||'#334155')+';font-weight:bold">'+value(s,key)+'</td>').join('')+'</tr>').join('');
 return heading(title)+'<table '+table+' style="border-collapse:collapse"><thead><tr bgcolor="#e2e8f0"><th scope="col" align="left" style="padding:8px 6px;font-size:12px;color:#334155">Assigned staff</th>'+headers+'</tr></thead><tbody>'+rows+'</tbody></table>';
}
const card=(label,v,accent)=>'<td width="50%" valign="top" style="padding:4px"><table role="presentation" '+table+' bgcolor="#f1f5f9" style="border:1px solid #e2e8f0;border-radius:8px"><tr><td style="padding:12px"><div style="font-size:12px;line-height:18px;color:#475569">'+escapeHtml(label)+'</div><div style="font-size:26px;line-height:34px;font-weight:bold;color:'+accent+'">'+escapeHtml(v)+'</div></td></tr></table></td>';
function timeLabel(snapshot){
 const date=new Date(snapshot.asOf);
 return Number.isFinite(+date)?new Intl.DateTimeFormat('en-NG',{timeZone:'Africa/Lagos',dateStyle:'medium',timeStyle:'short'}).format(date)+' WAT':'';
}
export function digestEmail(snapshot,origin,{manual=false}={}){
 const data=snapshot.totals||{};
 const staff=(snapshot.staff||[]).slice(0,50);
 const due=value(data,'overdue')+value(data,'today')+value(data,'upcoming');
 const done=value(data,'completed'),history=done+value(data,'rescheduled')+value(data,'cancelled');
 const rate=history?Math.round(100*done/history)+'%':'—';
 const late=value(data,'lateCompleted')?Math.round(value(data,'totalLateMinutes')/value(data,'lateCompleted'))+' min':'—';
 const link=escapeHtml(new URL('/oik',origin).href);
 const timestamp=timeLabel(snapshot);
 const mode=manual?'On-demand report':'Daily management digest';
 const staffOverdue=staff.filter(s=>value(s,'overdue')>0).slice(0,8).map(s=>({label:s.name||'Staff member',value:value(s,'overdue'),color:colors.overdue}));
 const warnings=(snapshot.truncated?'<p style="background:#fff7ed;border-left:4px solid #b45309;padding:12px;color:#78350f;font-size:13px">Report is bounded; additional records may exist. Counts may be incomplete.</p>':'')+
  ((snapshot.staff||[]).length>50?'<p style="font-size:13px;color:#475569">First 50 staff shown. View the dashboard for additional staff.</p>':'');
 const statusSection=bars('Outstanding follow-ups',pairs(data,metrics));
 const outcomeSection=bars('Recorded outcomes · last 30 days',pairs(data,outcomes));
 const compare=staffOverdue.length?bars('Staff with overdue follow-ups · up to 8 staff',staffOverdue):'<p style="font-size:14px;color:#475569">No staff currently have overdue follow-ups in this report.</p>';
 const details=staff.length?staffTable('Outstanding follow-ups by staff',staff,metrics)+staffTable('Recorded outcomes by staff · last 30 days',staff,outcomes):'<p style="font-size:14px;color:#475569">No follow-up activity in your current reporting scope.</p>';
 const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Daily lead follow-up management report</title></head>'+
  '<body style="margin:0;padding:0;background:#f1f5f9;color:#0f172a;font-family:Arial,Helvetica,sans-serif"><table role="presentation" '+table+' bgcolor="#f1f5f9"><tr><td align="center" style="padding:14px 8px">'+
  '<table role="presentation" '+table+' bgcolor="#ffffff" style="max-width:640px;border:1px solid #e2e8f0;border-radius:12px"><tr><td bgcolor="#14532d" style="padding:22px 18px;color:#ffffff">'+
  '<p style="font-size:13px;line-height:18px;color:#dcfce7;margin:0 0 6px">OiK CRM &middot; '+mode+'</p><h1 style="margin:0;font-size:23px;line-height:30px;color:#ffffff">Daily lead follow-up management report</h1>'+
  (timestamp?'<p style="margin:8px 0 0;font-size:13px;line-height:20px;color:#dcfce7">As of '+escapeHtml(timestamp)+'</p>':'')+'</td></tr><tr><td style="padding:18px">'+
  '<p style="margin:0 0 12px;font-size:14px;line-height:21px;color:#475569">A snapshot of follow-up commitments and recorded outcomes within your authorized reporting scope.</p>'+warnings+
  '<table role="presentation" '+table+'><tr>'+card('Outstanding follow-ups',due,'#0f172a')+card('Overdue',value(data,'overdue'),colors.overdue)+'</tr><tr>'+card('Due today',value(data,'today'),colors.today)+card('Upcoming',value(data,'upcoming'),colors.upcoming)+'</tr><tr>'+card('Completed (30 days)',done,colors.completed)+card('Completion rate (30 days)',rate,'#14532d')+'</tr></table>'+
  '<p style="font-size:12px;line-height:18px;color:#475569;margin:8px 0">Completion rate = completed ÷ recorded outcomes (including rescheduled and cancelled). Average late completion: '+escapeHtml(late)+'.</p>'+
  statusSection+outcomeSection+compare+details+
  '<p style="margin:24px 0 12px"><a href="'+link+'" style="display:inline-block;background:#166534;color:#ffffff;font-size:14px;font-weight:bold;text-decoration:none;padding:12px 18px;border-radius:6px">Open CRM dashboard</a></p>'+
  '<p style="font-size:12px;line-height:18px;color:#475569;margin:0">Sign in to view individual leads, dates, actions and follow-up history. Staff outcomes are attributed to current assignments. Lead names and contact information are not included in this email.</p>'+
  '</td></tr></table></td></tr></table></body></html>';
 const text=[mode+(timestamp?' — '+timestamp:''),digestText(snapshot,origin),'Completion rate (30 days): '+rate+' | Average late completion: '+late].join('\n\n');
 return {text,html};
}

export const MANUAL_DIGEST_LIMIT=3;
export const manualDigestRateKey=(actor,now=Date.now())=>'followup-report-email:'+actor+':'+Math.floor(now/3600000);
export const shouldSendDigest=(snapshot,manual=false)=>Boolean(snapshot&&(manual||value(snapshot.totals,'overdue')+value(snapshot.totals,'today')>0));

// Use a bounded, non-retrying SMTP attempt for on-demand tests. SMTP acceptance
// is not the same as confirmed inbox delivery.
export async function deliverDigestNow(smtp,message,timeoutMs=8000){
 let timer;
 try{
  const info=await Promise.race([smtp.sendMail(message),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('SMTP acceptance deadline'),{code:'SMTP_TIMEOUT'})),timeoutMs);})]);
  if(info?.accepted?.length!==1||info.rejected?.length)throw Object.assign(Error('SMTP recipient not accepted'),{code:'SMTP_REJECTED'});
  return {accepted:true};
 }finally{clearTimeout(timer);}
}
