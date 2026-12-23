// Blueprint role ceilings are deliberately enforced independently of administrator configuration.
export const enabled = () => process.env.OIK_BLUEPRINT_MODE === 'true';
export const ROLES = {
 admin:'System Administrator', super_admin:'Super Administrator', board:'Executive / Director', sales_head:'Head of Sales & Marketing',
 telesales_supervisor:'Telesales Supervisor', telesales:'Telesales Executive', field_sales:'Field Sales / Marketer', social_media_manager:'Social Media Manager', hr:'Human Resources Officer',
 finance:'Finance Officer', legal:'Legal & Documentation', cx:'Customer Care Officer',
 facility:'Property / Facility Manager', compliance:'Compliance Officer', agent:'External Agent',
 buyer:'Client Portal',
};
export const accountRoleFor = role => ({manager:'sales_head',rep:'telesales'}[role] || role);
// Operational admin compatibility keeps existing admin-only integrations and data scopes working.
export const roleFor = role => role === 'super_admin' ? 'admin' : accountRoleFor(role);
export const isSuperAdmin = req => req.user?.role === 'admin' && req.user?.accountRole === 'super_admin';
export const INSPECTION_OUTCOME_ROLES=['field_sales','facility','telesales'];
// Administrative access is limited to these transaction workflows, not finance/legal checks.
export const SUBSCRIPTION_WORKFLOW_ROLES=['admin','telesales','telesales_supervisor'];
export const ALLOCATION_CREATE_ROLES=['admin','sales_head'];
// The primary role remains backward-compatible; the validated assigned list is authoritative in controlled mode.
export const EXCLUSIVE_ROLES=['admin','super_admin','agent','buyer'];
export function accountRolesFor(user){
 const primary=accountRoleFor(user?.accountRole||user?.role);
 if(!Object.hasOwn(ROLES,primary))return [];
 if(EXCLUSIVE_ROLES.includes(primary))return [primary];
 return [...new Set([primary,...(Array.isArray(user?.assignedRoles)?user.assignedRoles.map(accountRoleFor):[])])].filter(r=>Object.hasOwn(ROLES,r)&&!EXCLUSIVE_ROLES.includes(r));
}
export const operationalRoles=user=>accountRolesFor(user).map(roleFor);
export const hasAnyRole=(user,roles)=>operationalRoles(user).some(r=>roles.includes(r));
export const departmentAllowed=(req,roles)=>hasAnyRole(req.user,roles)||(isSuperAdmin(req)&&roles.some(r=>!['buyer','agent'].includes(r)));
export function parseAssignedRoles(input,primary){
 const requested=input===undefined?[primary]:input;
 if(!Array.isArray(requested)||!requested.length||requested.length>Object.keys(ROLES).length||requested.some(r=>typeof r!=='string'||!Object.hasOwn(ROLES,r)))throw Error('Select at least one valid user role');
 const roles=[...new Set(requested)];
 if(roles.length>1&&roles.some(r=>EXCLUSIVE_ROLES.includes(r)))throw Error('Administrator and external account roles must remain separate');
 // HR remains the primary identity whenever assigned so delegated account-administration safeguards cannot be bypassed.
 const first=roles.includes('hr')?'hr':roles.includes(primary)?primary:roles[0];
 return {role:first,assignedRoles:[first,...roles.filter(r=>r!==first)]};
}
export const MODULES = {
 estate:'Estates', block:'Blocks / Phases', property_unit:'Unit Inventory', website_listing:'Website Listings', due_diligence:'Due Diligence',
 title_document:'Title Documents', lead:'Leads', client:'Clients', company:'Company Accounts', opportunity:'Sales Pipeline',
 referral:'Referral Partners', referral_commission:'Referral Commissions', export_request:'Export Requests', inspection:'Inspections', subscription:'Subscriptions & Allocations',
 payment_plan:'Payment Plans', purchase_receipt:'Payments & Receipts', allocation:'Allocations',
 client_document:'Client Documents',document_template:'Document Templates', resale:'Resale & Buy-Back', tenancy:'Rentals & Tenancies',
 maintenance:'Maintenance', ticket:'Client Care & Complaints', marketing_item:'Marketing Approvals', email_marketing:'Email Marketing',
 privacy_request:'Privacy & Compliance Requests', governance:'Compliance Readiness', dashboard:'Dashboard', activity:'Staff Activity', reports:'Reports', users:'Users', teams:'Teams',
 permissions:'Roles & Permissions', audit:'Audit Trail', migration:'Migration Readiness'
};
const none = () => ({scope:'none',create:false,edit:false,delete:false,export:false,approve:false});
const grant = (scope='all', actions='') => ({...none(),scope,...Object.fromEntries(actions.split(' ').filter(Boolean).map(a=>[a,true]))});
const groups = {
 sales:['lead','client','company','opportunity','inspection','subscription','referral','resale'],
 inventory:['estate','block','property_unit'],
 money:['purchase_receipt','payment_plan','subscription','allocation','tenancy'],
 titles:['due_diligence','title_document','client_document','allocation'],
 letting:['tenancy','maintenance','inspection','client','property_unit','estate','purchase_receipt'],
 service:['ticket','privacy_request','client','subscription','tenancy','client_document'],
};
export function ceiling(role,module){
 role=roleFor(role);
 if(!Object.hasOwn(MODULES,module)||!Object.hasOwn(ROLES,role))return none();
 // HR may manage employee accounts and teams, and only see redacted employee metrics.
 if(role==='hr'){
  if(['users','teams'].includes(module))return grant('all','create edit');
  if(['dashboard','activity','reports'].includes(module))return grant('all');
  return none();
 }
 // Social publishing is separate from general administration. Read-only property references support adverts.
 if(role==='social_media_manager'){
  if(module==='marketing_item')return grant('all','create edit approve');
  if(['estate','property_unit'].includes(module))return grant('all');
  if(module==='dashboard')return grant('own');
  return none();
 }
 if(module==='website_listing')return role==='admin'?grant('all','edit'):['board','sales_head','telesales_supervisor','telesales','field_sales','finance','legal','cx','facility','compliance'].includes(role)?grant('all'):none();
 if(module==='activity')return ['admin','board'].includes(role)?grant('all'):none();
 if(module==='teams')return role==='admin'?grant('all','create edit'):none();
 if(module==='email_marketing')return role==='admin'?grant('all','create edit approve'):role==='sales_head'?grant('all','create edit'):role==='compliance'?grant('all','approve'):none();
 if(role==='admin')return grant('all','create edit delete export approve');
 if(['users','permissions','migration'].includes(module))return none();
 if(module==='document_template')return role==='legal'?grant('all','create approve'):none();
 if(module==='export_request')return ['sales_head','telesales_supervisor','telesales','field_sales','legal','cx','facility','compliance'].includes(role)?grant('own','create'):none();
 if(module==='referral_commission')return role==='sales_head'?grant('all','create'):role==='finance'?grant('all','approve export'):role==='board'?grant('all','export'):none();
 if(module==='governance')return ['legal','compliance'].includes(role)?grant('all','edit'):none();
 if(role==='board')return ['audit','privacy_request'].includes(module)?none():grant('all','export');
 if(role==='agent')return ['lead','property_unit','estate','dashboard'].includes(module)?grant(module==='lead'?'own':'all',module==='lead'?'create':''):none();
 if(role==='buyer')return ['subscription','allocation','purchase_receipt','payment_plan','client_document','tenancy','property_unit','resale','dashboard'].includes(module)?grant('own'):none();
 if(module==='dashboard'||module==='reports')return grant(role==='telesales'||role==='field_sales'?'own':role==='telesales_supervisor'?'team':'all',role==='finance'?'export':'');
 if(role==='sales_head'){
  if(groups.inventory.includes(module)||module==='purchase_receipt'||module==='payment_plan'||groups.titles.includes(module))return grant('all',module==='allocation'?'create approve':'');
  if(groups.sales.includes(module)||module==='marketing_item')return grant('all','create edit');
 }
 if(role==='telesales_supervisor'||role==='telesales'||role==='field_sales'){
  const scope=role==='telesales_supervisor'?'team':'own';
  if(groups.inventory.includes(module))return grant('all');
  if(groups.sales.includes(module)&&module!=='referral')return grant(scope,'create edit');
  if(role!=='field_sales'&&['purchase_receipt','payment_plan'].includes(module))return grant(scope,'create edit');
  if(module==='marketing_item')return grant(scope,'create edit');
 }
 if(role==='finance'&&module==='resale')return grant('all','approve export');
 if(role==='finance'&&groups.money.includes(module))return grant('all',module==='purchase_receipt'?'approve export':module==='payment_plan'?'create edit export':'export');
 if(role==='finance'&&['client','property_unit','estate'].includes(module))return grant('all');
 if(role==='legal'){
  if(groups.titles.includes(module))return grant('all','create approve');
  if(['client','subscription','property_unit','estate','resale','tenancy'].includes(module))return grant('all',['client','resale'].includes(module)?'approve':'');
 }
 if(role==='cx'&&groups.service.includes(module))return grant('all',['ticket','privacy_request'].includes(module)?'create edit':'');
 if(role==='facility'&&groups.letting.includes(module))return grant('all',['tenancy','maintenance','inspection','purchase_receipt'].includes(module)?'create edit':'');
 if(role==='facility'&&module==='lead')return grant('all');
 if(role==='compliance'){
  if(module==='marketing_item')return grant('all','approve');
  if(['audit','lead','client','estate','due_diligence','subscription','purchase_receipt','privacy_request'].includes(module))return grant('all',module==='privacy_request'?'create edit':'');
 }
 return none();
}
const rank={none:0,own:1,team:2,all:3};
export const PERMISSION_ACTIONS=['create','edit','delete','export','approve'];
export function roleGrants(user,module,overrides={},action='read',requiredRoles){
 const roles=operationalRoles(user);
 const permitted=requiredRoles?(isSuperAdmin({user})&&requiredRoles.some(r=>!['buyer','agent'].includes(r))?roles:roles.filter(r=>requiredRoles.includes(r))):roles;
 return permitted.map(role=>({role,...effective(role,module,overrides?.[role]?.[module])})).filter(p=>p.scope!=='none'&&(action==='read'||p[action]===true));
}
export function combineGrants(grants){
 const highest=grants.reduce((best,g)=>rank[g.scope]>rank[best]?g.scope:best,'none');
 return {...none(),scope:highest,...Object.fromEntries(PERMISSION_ACTIONS.map(a=>[a,grants.some(g=>g[a]===true)]))};
}
export const strongestGrant=grants=>grants.reduce((best,g)=>!best||rank[g.scope]>rank[best.scope]?g:best,null);
export function effective(role,module,override){
 const cap=ceiling(role,module);
 if(!override||roleFor(role)==='admin')return cap;
 const scope=rank[override.scope]<=rank[cap.scope]?override.scope:cap.scope;
 return {...cap,scope,...Object.fromEntries(['create','edit','delete','export','approve'].map(a=>[a,scope!=='none'&&cap[a]&&override[a]===true]))};
}
export const CHECKS=['registered_survey','surveyor_general_charting','government_acquisition','community_consent','legal_opinion','gazette_excision'];
export const CONSENT=['consent','contract','legal_obligation','legitimate_interest','vital_interest','public_interest'];
export function estateClear(checks){
 return CHECKS.every(type=>{
  const current=checks.find(c=>c.details.checkType===type);
  return current&&['CLEAR','N/A'].includes(current.details.result)&&current.details.evidence&&current.details.verifiedAt;
 });
}
export const DAY=86400000;
export const expiresOn=now=>new Date(+now+14*DAY);
export const renewalDates=end=>[90,60,30].map(days=>({days,dueAt:new Date(+new Date(end)-days*DAY)}));
export const arrearsBand=(due,now)=>[30,14,7].find(d=>+now-+new Date(due)>=d*DAY)||0;
