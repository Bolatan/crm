import ChartAccount from '../models/ChartAccount.js';
import JournalEntry from '../models/JournalEntry.js';
import EnterpriseAudit from '../models/EnterpriseAudit.js';
import {nextNumber} from './numbering.js';
import {DomainError} from './domainError.js';

async function account({code,name,type,isCashAccount=false,createdBy,session}){
 let item=await ChartAccount.findOne({code}).session(session);
 if(!item)[item]=await ChartAccount.create([{code,name,type,active:true,system:true,isCashAccount,cashFlowCategory:'operating',description:'System account used by automatic invoice accounting',createdBy}],{session});
 if(!item.active||item.type!==type)throw new DomainError(409,`Configure chart account ${code} as an active ${type} account before posting this invoice transaction.`);
 if(isCashAccount&&!item.isCashAccount){item.isCashAccount=true;item.cashFlowCategory='operating';await item.save({session});}
 return item;
}
async function post({date,memo,sourceType,sourceId,lines,createdBy,session}){
 const debit=lines.reduce((sum,line)=>sum+line.debitMinor,0),credit=lines.reduce((sum,line)=>sum+line.creditMinor,0);
 if(!Number.isSafeInteger(debit)||debit<=0||debit!==credit)throw new DomainError(422,'Invoice journal is not balanced');
 const journalNumber=await nextNumber('JRN',session);
 const [entry]=await JournalEntry.create([{journalNumber,date,memo,sourceType,sourceId:String(sourceId),lines,debitTotalMinor:debit,creditTotalMinor:credit,status:'posted',createdBy}],{session});
 await EnterpriseAudit.create([{recordId:entry._id,kind:'journal_entry',action:'posted',actor:createdBy,amountMinor:debit,after:{journalNumber,sourceType,sourceId:String(sourceId)}}],{session});
 return entry;
}
export async function postInvoiceIssueJournal({invoice,createdBy,session}){
 const arCode=process.env.ERP_ACCOUNTS_RECEIVABLE_ACCOUNT_CODE||'1200';
 const incomeCode=process.env.ERP_PROPERTY_SALES_INCOME_ACCOUNT_CODE||'4000';
 const vatCode=process.env.ERP_VAT_PAYABLE_ACCOUNT_CODE||'2100';
 const whtCode=process.env.ERP_WHT_RECEIVABLE_ACCOUNT_CODE||'1300';
 const details=invoice.details||{};
 const vatMinor=Number(details.vatMinor||0),whtMinor=Number(details.withholdingTaxMinor||0),taxableMinor=Number(details.taxableMinor??(invoice.amountMinor-vatMinor+whtMinor));
 const [ar,income]=await Promise.all([
  account({code:arCode,name:'Trade Receivables',type:'asset',createdBy,session}),
  account({code:incomeCode,name:'Property Sales Revenue',type:'income',createdBy,session}),
 ]);
 const lines=[
  {account:ar._id,accountCode:ar.code,accountName:ar.name,accountType:ar.type,debitMinor:invoice.amountMinor,creditMinor:0,description:'Invoice amount due'},
  {account:income._id,accountCode:income.code,accountName:income.name,accountType:income.type,debitMinor:0,creditMinor:taxableMinor,description:'Property sales revenue'},
 ];
 if(vatMinor>0){const vat=await account({code:vatCode,name:'VAT Payable',type:'liability',createdBy,session});lines.push({account:vat._id,accountCode:vat.code,accountName:vat.name,accountType:vat.type,debitMinor:0,creditMinor:vatMinor,description:'Output VAT'});}
 if(whtMinor>0){const wht=await account({code:whtCode,name:'Withholding Tax Receivable',type:'asset',createdBy,session});lines.push({account:wht._id,accountCode:wht.code,accountName:wht.name,accountType:wht.type,debitMinor:whtMinor,creditMinor:0,description:'Customer withholding tax credit'});}
 return post({date:invoice.details?.issueDate?new Date(invoice.details.issueDate):new Date(),memo:`Invoice issued ${invoice.details?.invoiceNumber||invoice.title}`,sourceType:'sale',sourceId:invoice._id,lines,createdBy,session});
}
export async function postInvoiceReceiptJournal({invoice,receipt,createdBy,session}){
 const cashCode=process.env.ERP_CASH_ACCOUNT_CODE||'1000',arCode=process.env.ERP_ACCOUNTS_RECEIVABLE_ACCOUNT_CODE||'1200';
 const [cash,ar]=await Promise.all([
  account({code:cashCode,name:'Bank and Cash',type:'asset',isCashAccount:true,createdBy,session}),
  account({code:arCode,name:'Trade Receivables',type:'asset',createdBy,session}),
 ]);
 return post({date:receipt.details?.receivedAt?new Date(receipt.details.receivedAt):new Date(),memo:`Customer receipt for ${invoice.details?.invoiceNumber||invoice.title}`,sourceType:'payment',sourceId:receipt._id,lines:[
  {account:cash._id,accountCode:cash.code,accountName:cash.name,accountType:cash.type,isCashAccount:true,cashFlowCategory:'operating',debitMinor:receipt.amountMinor,creditMinor:0,description:'Customer payment received'},
  {account:ar._id,accountCode:ar.code,accountName:ar.name,accountType:ar.type,debitMinor:0,creditMinor:receipt.amountMinor,description:'Settle invoice receivable'},
 ],createdBy,session});
}
export async function postInvoiceRefundJournal({invoice,refund,createdBy,session}){
 const cashCode=process.env.ERP_CASH_ACCOUNT_CODE||'1000',arCode=process.env.ERP_ACCOUNTS_RECEIVABLE_ACCOUNT_CODE||'1200';
 const [cash,ar]=await Promise.all([
  account({code:cashCode,name:'Bank and Cash',type:'asset',isCashAccount:true,createdBy,session}),
  account({code:arCode,name:'Trade Receivables',type:'asset',createdBy,session}),
 ]);
 return post({date:refund.details?.refundedAt?new Date(refund.details.refundedAt):new Date(),memo:`Customer refund for ${invoice.details?.invoiceNumber||invoice.title}`,sourceType:'refund',sourceId:refund._id,lines:[
  {account:ar._id,accountCode:ar.code,accountName:ar.name,accountType:ar.type,debitMinor:refund.amountMinor,creditMinor:0,description:'Reinstate customer receivable after refund'},
  {account:cash._id,accountCode:cash.code,accountName:cash.name,accountType:cash.type,isCashAccount:true,cashFlowCategory:'operating',debitMinor:0,creditMinor:refund.amountMinor,description:'Customer refund paid'},
 ],createdBy,session});
}
