import {createHash} from 'node:crypto';
import {openLead,SALES_ROLES} from './leadAutomationRules.js';
import {roleFor} from './policy.js';
export const POPUP_ADVANCE_MINUTES=30;
export const POPUP_OVERDUE_MINUTES=30;
const windowBounds=now=>({start:new Date(+now-POPUP_OVERDUE_MINUTES*60000),end:new Date(+now+POPUP_ADVANCE_MINUTES*60000)});
export const popupRoleAllowed=role=>SALES_ROLES.includes(roleFor(role));
export function followupPopupFilter(owner,now=new Date()){
 const {start,end}=windowBounds(now);
 return {owner,deletedAt:null,status:{$in:['new','contacted','qualified','nurturing']},'custom_fields.nextActionDate':{$gte:start.toISOString(),$lte:end.toISOString()},'custom_fields.nextActionTime':{$type:'string'},'custom_fields.nextAction':{$type:'string'}};
}
export function followupPopup(lead,owner,now=new Date()){
 if(!lead||!lead._id||!owner||String(lead.owner)!==String(owner)||!openLead(lead))return null;
 const {nextAction,nextActionDate,nextActionTime}=lead.custom_fields||{};
 if(typeof nextAction!=='string'||!nextAction.trim()||typeof nextActionTime!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(nextActionTime))return null;
 const due=new Date(nextActionDate),{start,end}=windowBounds(now);
 if(!Number.isFinite(+due)||due<start||due>end)return null;
 const dueAt=due.toISOString(),action=nextAction.trim();
 const key=createHash('sha256').update(JSON.stringify([String(owner),String(lead._id),dueAt,action,...(lead.custom_fields?.followupRevision?[lead.custom_fields.followupRevision]:[])])).digest('hex');
 return {key,leadId:String(lead._id),leadName:lead.name,action,dueAt,minutesUntil:Math.ceil((+due-+now)/60000)};
}
