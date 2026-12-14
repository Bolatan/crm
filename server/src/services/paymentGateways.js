import { createHmac, timingSafeEqual } from 'node:crypto';
const json=async response=>{const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.message||data.error||'Payment provider request failed');return data;};
export async function initializeGatewayPayment({provider,reference,amountMinor,email,name,phone,callbackUrl}) {
 if(provider==='paystack'){
  const secret=process.env.PAYSTACK_SECRET_KEY;if(!secret)throw new Error('PAYSTACK_SECRET_KEY is not configured');
  const response=await fetch('https://api.paystack.co/transaction/initialize',{method:'POST',headers:{Authorization:`Bearer ${secret}`,'Content-Type':'application/json'},body:JSON.stringify({email,amount:amountMinor,currency:'NGN',reference,callback_url:callbackUrl,metadata:{custom_fields:[{display_name:'Customer',variable_name:'customer_name',value:name||''}]}}),signal:AbortSignal.timeout(15000)});
  const result=await json(response);if(!result.status||!result.data?.authorization_url)throw new Error('Paystack did not return a checkout URL');
  return {authorizationUrl:result.data.authorization_url,providerTransactionId:String(result.data.access_code||reference),rawResponse:result.data};
 }
 const secret=process.env.FLUTTERWAVE_SECRET_KEY;if(!secret)throw new Error('FLUTTERWAVE_SECRET_KEY is not configured');
 const response=await fetch('https://api.flutterwave.com/v3/payments',{method:'POST',headers:{Authorization:`Bearer ${secret}`,'Content-Type':'application/json'},body:JSON.stringify({tx_ref:reference,amount:(amountMinor/100).toFixed(2),currency:'NGN',redirect_url:callbackUrl,customer:{email,name:name||'Customer',phonenumber:phone||''},meta:{source:'oik-investments-erp'}}),signal:AbortSignal.timeout(15000)});
 const result=await json(response);if(result.status!=='success'||!result.data?.link)throw new Error(result.message||'Flutterwave did not return a checkout URL');
 return {authorizationUrl:result.data.link,providerTransactionId:reference,rawResponse:result.data};
}
export function verifyPaystackSignature(rawBody,signature,secret=process.env.PAYSTACK_SECRET_KEY){
 if(!rawBody||!signature||!secret)return false;
 const expected=createHmac('sha512',secret).update(rawBody).digest('hex');
 const a=Buffer.from(expected),b=Buffer.from(String(signature));
 return a.length===b.length&&timingSafeEqual(a,b);
}
export function verifyFlutterwaveSignature(signature,expected=process.env.FLUTTERWAVE_WEBHOOK_HASH){
 if(!signature||!expected)return false;
 const a=Buffer.from(String(expected)),b=Buffer.from(String(signature));
 return a.length===b.length&&timingSafeEqual(a,b);
}
export async function verifyProviderTransaction({provider,reference,transactionId}){
 if(provider==='paystack'){
  const secret=process.env.PAYSTACK_SECRET_KEY;if(!secret)throw new Error('PAYSTACK_SECRET_KEY is not configured');
  const response=await fetch('https://api.paystack.co/transaction/verify/'+encodeURIComponent(reference),{headers:{Authorization:`Bearer ${secret}`},signal:AbortSignal.timeout(15000)});
  const result=await json(response);return {success:result.data?.status==='success',amountMinor:Number(result.data?.amount),currency:result.data?.currency,reference:result.data?.reference,transactionId:String(result.data?.id||'')};
 }
 const secret=process.env.FLUTTERWAVE_SECRET_KEY;if(!secret)throw new Error('FLUTTERWAVE_SECRET_KEY is not configured');
 if(!transactionId)throw new Error('Flutterwave webhook did not include a transaction id');
 const response=await fetch('https://api.flutterwave.com/v3/transactions/'+encodeURIComponent(transactionId)+'/verify',{headers:{Authorization:`Bearer ${secret}`},signal:AbortSignal.timeout(15000)});
 const result=await json(response);const data=result.data||{};
 return {success:data.status==='successful',amountMinor:Math.round(Number(data.amount)*100),currency:data.currency,reference:data.tx_ref,transactionId:String(data.id||transactionId)};
}
