import {DomainError} from '../services/domainError.js';
const fail=message=>{throw new DomainError(422,message);};
export const BATCH_MODULES={opportunity:'unitId',subscription:'unitId',inspection:'leadId'};
export function batchItems(module,details,ids){
 const field=BATCH_MODULES[module];
 if(!field||!details||typeof details!=='object'||Array.isArray(details)||!Array.isArray(ids)||ids.length<2||ids.length>20||ids.some(id=>typeof id!=='string'||!/^[a-f0-9]{24}$/i.test(id))||new Set(ids.map(id=>id.toLowerCase())).size!==ids.length)fail('Select 2–20 distinct valid records');
 if(Object.hasOwn(details,field))fail('Use the group selection, not an individual record');
 if(module==='opportunity'&&(!Number.isSafeInteger(details.valueMinor)||details.valueMinor<=0))fail('Enter a positive value per unit');
 return ids.map(id=>({...details,[field]:id}));
}
export function earnedCommission(amountMinor,rateBps){
 if(!Number.isSafeInteger(amountMinor)||amountMinor<=0||!Number.isInteger(rateBps)||rateBps<1||rateBps>10000)fail('Confirmed receipt amount and approved commission rate are required');
 const value=Number(BigInt(amountMinor)*BigInt(rateBps)/10000n);
 if(value<1)fail('Commission amount rounds to zero');
 return value;
}
export const EXPORT_REQUEST_ROLES=['sales_head','telesales_supervisor','telesales','field_sales','legal','cx','facility','compliance'];
export function exportRequestAllowed(role,permission){return EXPORT_REQUEST_ROLES.includes(role)&&permission?.scope!=='none'&&!!permission?.scope&&!permission.export;}
