import mongoose from 'mongoose';
import ChartAccount from '../models/ChartAccount.js';
import JournalEntry from '../models/JournalEntry.js';
import EnterpriseAudit from '../models/EnterpriseAudit.js';
import { nextNumber } from './numbering.js';

async function accountFor({code,name,type,isCashAccount=false,createdBy,session}) {
  let account=await ChartAccount.findOne({code}).session(session);
  if(!account){
    [account]=await ChartAccount.create([{code,name,type,description:'System account used by automatic sales accounting',active:true,system:true,isCashAccount,cashFlowCategory:'operating',createdBy}],{session});
  }
  if(!account.active||account.type!==type)throw new Error(`Configure chart account ${code} as an active ${type} account before recording payments.`);
  if(isCashAccount&&!account.isCashAccount){account.isCashAccount=true;account.cashFlowCategory='operating';await account.save({session});}
  return account;
}
export async function postCustomerPaymentJournal({payment,sale,createdBy,session,sourceType='payment'}) {
  const cashCode=process.env.ERP_CASH_ACCOUNT_CODE||'1000';
  const depositsCode=process.env.ERP_CUSTOMER_DEPOSITS_ACCOUNT_CODE||'2200';
  const [cash,deposits]=await Promise.all([
    accountFor({code:cashCode,name:'Bank and Cash',type:'asset',isCashAccount:true,createdBy,session}),
    accountFor({code:depositsCode,name:'Customer Deposits / Unearned Property Receipts',type:'liability',createdBy,session}),
  ]);
  const date=payment.receivedAt||new Date();
  const journalNumber=await nextNumber('JRN',session);
  const [entry]=await JournalEntry.create([{
    journalNumber,date,memo:`Customer payment ${payment.receiptNumber} for sale ${sale.saleNumber}`,
    sourceType,sourceId:String(payment._id),
    lines:[
      {account:cash._id,accountCode:cash.code,accountName:cash.name,accountType:cash.type,isCashAccount:true,cashFlowCategory:'operating',debitMinor:payment.amountMinor,creditMinor:0,description:'Customer receipt'},
      {account:deposits._id,accountCode:deposits.code,accountName:deposits.name,accountType:deposits.type,isCashAccount:false,cashFlowCategory:'operating',debitMinor:0,creditMinor:payment.amountMinor,description:'Customer advance against property sale'},
    ],
    debitTotalMinor:payment.amountMinor,creditTotalMinor:payment.amountMinor,status:'posted',createdBy,
  }],{session});
  await EnterpriseAudit.create([{recordId:entry._id,kind:'journal_entry',action:'posted',actor:createdBy,amountMinor:payment.amountMinor,after:{journalNumber,sourceType,sourceId:String(payment._id)}}],{session});
  return entry;
}
