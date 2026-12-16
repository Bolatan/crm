import {buildSimplePdf} from '../services/simplePdf.js';
import {internal,load,fail} from './access.js';
import {audit} from './models.js';
const date=value=>new Date(value).toISOString().slice(0,10);
const naira=minor=>'NGN '+(Number(minor)/100).toLocaleString('en-NG',{minimumFractionDigits:2,maximumFractionDigits:2});
const safe=s=>String(s??'').replace(/[\r\n]/g,' ').slice(0,95);
export async function documentFor(m,id,session=null){
 if(!['purchase_receipt','allocation'].includes(m))fail(404,'No printable document for this record');
 const doc=await internal(m,id,session),x=doc.details;
 if(m==='purchase_receipt'&&doc.status!=='confirmed')fail(409,'Only Finance-confirmed receipts may be issued');
 if(m==='allocation'&&doc.status!=='issued')fail(409,'Only approved allocations may be issued');
 const client=await internal('client',x.clientId,session),unit=await internal('property_unit',x.unitId,session);
 const company=process.env.COMPANY_NAME||'OiK Investments Limited';
 const heading=m==='purchase_receipt'?'PAYMENT RECEIPT':'ALLOCATION LETTER';
 const rows=[
 {text:safe(company),size:14,bold:true},{text:heading,size:23,bold:true,gap:35},
 {text:'Reference: '+safe(m==='purchase_receipt'?x.reference:x.letterReference),bold:true},
 {text:'Client: '+safe(client.title)},{text:'Property: '+safe(unit.title)},
 {text:'Estate: '+safe(unit.details.estateName)},{text:'Unit reference: '+safe(unit.details.unitNumber)},
 ];
 if(m==='purchase_receipt'){
  rows.push({text:'Received date: '+date(x.receivedAt)},{text:'Confirmed date: '+date(x.confirmedAt)},
   {text:'Amount confirmed: '+naira(doc.amountMinor),size:15,bold:true,gap:28},
   {text:'Method: '+safe(x.method)},{text:'Payment status: CONFIRMED',bold:true},
   {text:'Generated from the Finance-confirmed receipt record.'});
 }else{
  rows.push({text:'Allocation date: '+date(x.allocatedAt)},{text:'Allocation status: ISSUED',bold:true},
   {text:'The identified unit has been allocated to the above client.'},
   {text:'This letter records the approved allocation and does not itself convey title.'},
   {text:'Final ownership documentation is subject to Legal completion.'});
 }
 return {name:m==='purchase_receipt'?'receipt-'+id+'.pdf':'allocation-'+id+'.pdf',mime:'application/pdf',bytes:buildSimplePdf(rows),clientId:x.clientId};
}
export async function downloadDocument(req,m,id){
 await load(req,m,id);const pdf=await documentFor(m,id);await audit(req,'document_downloaded',m,id,{after:{documentName:pdf.name}});return pdf;
}
