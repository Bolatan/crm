// Send only the fixed diagnostic message to one explicitly selected mailbox.
export function testRecipient(body){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||typeof body.recipient!=='string')throw Error('Enter one test email address');
 const email=body.recipient.trim();
 const match=/^([A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+)@((?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)$/.exec(email);
 if(email.length>254||!match||match[1].length>64||match[1].startsWith('.')||match[1].endsWith('.')||match[1].includes('..'))throw Error('Enter one valid test email address');
 return email;
}
export const TEST_LIMIT=3;
export const testRateKey=(actor,now=Date.now())=>'smtp-test:'+actor+':'+Math.floor(now/3600000);
const codes=new Set(['EAUTH','ECONNECTION','ETIMEDOUT','ESOCKET','EENVELOPE','EMESSAGE','EPROTO','EAI_AGAIN','ENOTFOUND','ECONNREFUSED','ECONNRESET','SMTP_TIMEOUT','SMTP_REJECTED','INVALID_SMTP_PORT','CERT_HAS_EXPIRED','DEPTH_ZERO_SELF_SIGNED_CERT','SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_VERIFY_LEAF_SIGNATURE','ERR_TLS_CERT_ALTNAME_INVALID','ETLS']);
export const testErrorCode=error=>codes.has(error?.code)?error.code:'DELIVERY_ERROR';
export async function deliverTestMessage(smtp,from,recipient,timeoutMs=8000){
 let timer;
 try{
  const message={from,to:{address:recipient,name:''},subject:'OiK CRM – SMTP test',text:'This is a diagnostic test email sent by the OiK CRM administrator. No customer information or account credentials are included. If you received this message, the CRM can send outbound email.'};
  const info=await Promise.race([smtp.sendMail(message),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('SMTP acceptance deadline'),{code:'SMTP_TIMEOUT'})),timeoutMs);})]);
  if(info?.accepted?.length!==1||info.rejected?.length)throw Object.assign(Error('SMTP recipient not accepted'),{code:'SMTP_REJECTED'});
  return {accepted:true};
 }finally{clearTimeout(timer);}
}
