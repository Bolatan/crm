// Attribution is derived from persisted identifiers, never from form-supplied names.
export const oversightRole=role=>['admin','super_admin','board'].includes(role);
export const validStaffId=value=>value!=null&&/^[a-f0-9]{24}$/i.test(String(value));
export const staffIds=values=>[...new Set(values.filter(validStaffId).map(String))];
export const staffNames=users=>new Map(users.map(u=>[String(u._id),u.name+(u.active===false?' (inactive)':'')]));
export function staffName(id,names,missing='Unassigned'){
 if(!id)return missing;
 return names.get(String(id))||'Former or unavailable staff';
}
export function attribution(module,doc,names){
 if(module==='lead')return {assignedStaffName:staffName(doc.owner,names)};
 if(module==='inspection')return {
  bookedByName:staffName(doc.createdBy,names,'Booking staff not recorded'),
  assignedStaffName:staffName(doc.details?.ownerId??doc.createdBy,names),
 };
 return {};
}
// Executive activity is intentionally different from unrestricted security audit data.
// Only successful business actions from modules with full read scope are included.
const restricted=new Set(['activity','audit','users','teams','permissions','migration','privacy_request','governance']);
export function activityModules(permissions){
 return Object.entries(permissions).filter(([m,p])=>p.scope==='all'&&!restricted.has(m)).map(([m])=>m);
}
export function activityEvent(event,names){
 const {_id,createdAt,role,action,module,recordId,actor}=event;
 return {_id,createdAt,role,action,module,recordId,actorName:staffName(actor,names,'System')};
}
