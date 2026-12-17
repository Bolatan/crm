import {DomainError} from '../services/domainError.js';
const fail=(status,message)=>{throw new DomainError(status,message);};
const same=(a,b)=>String(a)===String(b);
export function validateResaleOffer(mode,sellerId,input,buyer){
 if(!input||typeof input!=='object'||!Number.isSafeInteger(input.amountMinor)||input.amountMinor<=0)fail(422,'Enter a positive agreed consideration in kobo');
 if(mode==='resale'){
  if(!buyer||!input.buyerId||same(input.buyerId,sellerId)||!same(input.buyerId,buyer.id))fail(422,'A different buyer is required');
  if(buyer.details.kycStatus!=='complete')fail(409,'Buyer KYC must be complete');
  return {agreedMinor:input.amountMinor,buyerId:buyer.id};
 }
 if(mode==='buy_back'){
  if(input.buyerId)fail(422,'Company buy-back must not specify a private buyer');
  return {agreedMinor:input.amountMinor};
 }
 fail(422,'Unknown resale type');
}
export function verifiedResaleSettlement(details,paidMinor,actor){
 return Boolean(details.settlementConfirmedBy&&details.settlementEvidence&&Number.isSafeInteger(details.agreedMinor)&&details.agreedMinor>0&&paidMinor===details.agreedMinor&&!same(details.settlementConfirmedBy,actor));
}
