// Keep this client-side feedback aligned with the server's passwordValid policy.
export function temporaryPasswordRequirements(password,confirm){
 return [
  {id:'length',label:'At least 12 characters',met:password.length>=12},
  {id:'bytes',label:'No more than 72 bytes',met:password.length>0&&new TextEncoder().encode(password).length<=72},
  {id:'upper',label:'Uppercase letter',met:/[A-Z]/.test(password)},
  {id:'lower',label:'Lowercase letter',met:/[a-z]/.test(password)},
  {id:'number',label:'Number',met:/\d/.test(password)},
  {id:'symbol',label:'Special character',met:/[^a-zA-Z0-9]/.test(password)},
  {id:'match',label:'Passwords match',met:password.length>0&&password===confirm},
 ];
}
// 64 symbols, so masking six bits is uniform. Rejection ensures every required
// character class without prescribing predictable positions.
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@';
export function generateTemporaryPassword(randomValues=bytes=>globalThis.crypto.getRandomValues(bytes)){
 for(let attempt=0;attempt<128;attempt++){
  const bytes=randomValues(new Uint8Array(20));
  const password=Array.from(bytes,byte=>alphabet[byte&63]).join('');
  if(temporaryPasswordRequirements(password,password).every(rule=>rule.met))return password;
 }
 throw new Error('Unable to generate a valid temporary password');
}
