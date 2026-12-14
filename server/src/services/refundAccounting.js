import ChartAccount from '../models/ChartAccount.js';
import JournalEntry from '../models/JournalEntry.js';
import EnterpriseAudit from '../models/EnterpriseAudit.js';
import {nextNumber} from './numbering.js';
export async function postCustomerRefundJournal({refund,sale,createdBy,session}){
 const cashCode=process.env.ERP_CASH_ACCOUNT_CODE||'1000';
 const depositsCode=process.env.ERP_CUSTOMER_DEPOSITS_ACCOUNT_CODE||'2200';
 const cash=await ChartAccount.findOne({code:cashCode,active:true,type:'asset'}).session(session);
 const deposits=await ChartAccount.findOne({code:depositsCode,active:true,type:'liability'}).session(session);
 if(!cash||!deposits)throw new Error('Automatic refund posting requires the configured cash asset and customer deposits liability accounts.');
 const journalNumber=await nextNumber('JRN',session);
 const [entry]=await JournalEntry.create([{
  journalNumber,date:new Date(),memo:`Customer refund for sale ${sale.saleNumber}`,sourceType:'refund',sourceId:String(refund._id),
  lines:[
   {account:deposits._id,accountCode:deposits.code,accountName:deposits.name,accountType:'liability',debitMinor:refund.amountMinor,creditMinor:0,description:'Reverse customer deposit liability'},
   {account:cash._id,accountCode:cash.code,accountName:cash.name,accountType:'asset',isCashAccount:true,cashFlowCategory:'operating',debitMinor:0,creditMinor:refund.amountMinor,description:'Refund paid to customer'},
  ],debitTotalMinor:refund.amountMinor,creditTotalMinor:refund.amountMinor,status:'posted',createdBy,
 }],{session});
 await EnterpriseAudit.create([{recordId:entry._id,kind:'journal_entry',action:'posted',actor:createdBy,amountMinor:refund.amountMinor,after:{journalNumber,sourceType:'refund',refundRequestId:String(refund._id)}}],{session});
 return entry;
}
