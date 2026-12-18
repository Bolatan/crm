// Operational exceptions are not title verification and never change estate checks.
export const hasUnitTitleOverride=unit=>unit?.details?.titleOverride?.active===true&&typeof unit.details.titleOverride.reason==='string'&&!!unit.details.titleOverride.reason.trim()&&!!unit.details.titleOverride.authorizedBy;
export function unitTitleStatus(unit,legalTitleClear){
 const titleOverrideActive=Boolean(unit?.details?.estateId&&hasUnitTitleOverride(unit));
 return {legalTitleClear:legalTitleClear===true,titleOverrideActive,titleLocked:legalTitleClear!==true&&!titleOverrideActive};
}
export function titleOverrideInput(body){
 if(!body||typeof body!=='object'||Array.isArray(body)||!['unlock','relock'].includes(body.action)||body.acknowledged!==true)return {error:'Select unlock or relock and acknowledge the administrative action'};
 const reason=typeof body.reason==='string'?body.reason.trim():'';
 const reference=body.reference===undefined||body.reference===null?'':typeof body.reference==='string'?body.reference.trim():null;
 if(!reason||reason.length>2000)return {error:'An administrative reason of 1–2000 characters is required'};
 if(reference===null||reference.length>300)return {error:'Optional supporting reference must be at most 300 characters'};
 return {action:body.action,reason,reference};
}
