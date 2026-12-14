import Sale from '../models/Sale.js';
import Payment from '../models/Payment.js';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import EnterpriseAudit from '../models/EnterpriseAudit.js';
import { DomainError } from './domainError.js';
import { runInTransaction } from './tx.js';
import { nextNumber } from './numbering.js';
import { allocatePayment, applyAllocations, outstandingMinor, stageFromPayments, stageIndex } from './salesFinance.js';
import { postCustomerPaymentJournal } from './accountingPosting.js';
import { queuePropertySync } from './propertyInventorySync.js';

export async function recordSalePayment({saleId,amountMinor,method,reference,receivedAt,recordedBy,duplicateConfirmed=false,gatewayProvider=null,gatewayReference=null,sourceType='payment',paymentIntentId=null}) {
  let payment,saleAfter,journal;
  await runInTransaction(async session=>{
    const sale=await Sale.findOne({_id:saleId,status:'active'}).session(session);
    if(!sale)throw new DomainError(404,'Sale not found or no longer active');
    if(!sale.installments.length)throw new DomainError(409,'Create the payment plan before recording payments');
    const referenceKey=String(reference).toLowerCase().replace(/\\s+/g,'');
    const existing=await Payment.findOne({referenceKey}).session(session);
    if(existing&&!duplicateConfirmed)throw new DomainError(409,'This payment reference has already been recorded');
    let allocations;
    try{allocations=allocatePayment(sale.toObject().installments,amountMinor);}catch(error){throw new DomainError(422,error.message);}
    const updated=applyAllocations(sale.toObject().installments,allocations,receivedAt);
    const balanceAfterMinor=outstandingMinor(updated);
    const receiptNumber=await nextNumber('RCT',session);
    sale.installments=updated;sale.paidMinor+=amountMinor;
    const stage=stageFromPayments(updated);
    if(stage&&stageIndex(stage)>stageIndex(sale.stage)){
      sale.stage=stage;
      sale.stageHistory.push({stage,by:recordedBy,auto:true,note:`Set automatically by receipt ${receiptNumber}`});
    }
    await sale.save({session});
    [payment]=await Payment.create([{
      receiptNumber,sale:sale._id,lead:sale.lead,amountMinor,method,reference,referenceKey,receivedAt,allocations,balanceAfterMinor,
      duplicateConfirmed,recordedBy,gatewayProvider,gatewayReference,refundedMinor:0,
    }],{session});
    journal=await postCustomerPaymentJournal({payment,sale,createdBy:recordedBy,session,sourceType});
    if(paymentIntentId){
      const PaymentIntent=(await import('../models/PaymentIntent.js')).default;
      const intent=await PaymentIntent.findOneAndUpdate({_id:paymentIntentId,status:'pending'},{$set:{status:'succeeded',payment:payment._id,verifiedAt:new Date()}},{new:true,session});
      if(!intent)throw new DomainError(409,'Payment intent has already been processed or is no longer pending');
    }
    if(balanceAfterMinor===0)await EnterpriseRecord.updateOne({_id:sale.unit,kind:'property_unit',status:{$in:['sold_pending','sold']}},{$set:{status:'sold','details.availability':'sold',updatedBy:recordedBy}},{session});
    await EnterpriseAudit.create([{recordId:sale._id,kind:'sale',action:'payment_recorded',actor:recordedBy,amountMinor,after:{receiptNumber,reference,allocations,balanceAfterMinor,journalNumber:journal.journalNumber,gatewayProvider}}],{session});
    saleAfter=sale;
  });
  if(payment.balanceAfterMinor===0)await queuePropertySync(saleAfter.unit,'availability_changed');
  return {payment,sale:saleAfter,journal};
}
