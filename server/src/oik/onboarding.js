import {ROLES,accountRoleFor,accountRolesFor} from './policy.js';
export const ROLE_TUTORIALS=Object.freeze({
 admin:['Open Administration > Users to invite named users and review access.','Use Roles & Permissions, Audit Trail and Migration Readiness to monitor controls.','Review dashboards and lead assignments; departmental evidence and approval rules still apply.'],
 super_admin:['Open Administration > Users to manage privileged and regular accounts.','Review Roles & Permissions and the audit trail; manage all departmental modules using their normal workflows.','Maintain independent verification, actual payment evidence and MFA; never share an administrator account.'],
 board:['Open Dashboard and Reports to review sales, collections and estate performance.','Expand records to inspect their status and use authorized report exports.','Track exceptions with the responsible department; board access is primarily oversight.'],
 sales_head:['Open Sales > Leads to review and assign enquiries.','Use Sales Pipeline, Allocations and Referral Partners to progress qualified business.','Submit marketing items and coordinate Finance and Legal verification.'],
 telesales_supervisor:['Review your team’s Leads and overdue follow-ups.','Assign team records and check inspections and subscription progress.','Escalate blocked or unqualified cases to the sales head.'],
 telesales:['Open Sales > Leads, expand your assigned lead and record contact and qualification.','Book inspections, capture interest and progress eligible subscriptions.','Record claimed payments only; Finance independently confirms receipts.'],
 field_sales:['Open Inspections to view bookings and record attendance or no-shows.','Record site feedback against your assigned leads and follow up with the sales team.','Submit marketing content or property enquiries within your assigned scope.'],
 social_media_manager:['Open Social Media Publishing and select an enabled destination to create posts or upload media.','Review submitted posts, record approval evidence or rejection reasons, and approve eligible posts.','Publish approved posts now or schedule them; review provider delivery status. For connection changes, contact an administrator.'],
 hr:['Open Administration > Users to invite employees, update their names, assign operational roles and reporting supervisors, or suspend accounts.','Use Teams to create or edit employee teams and use Staff Activity to review recorded business actions.','Review aggregate staff performance under Reports. Administrator, executive, HR and external accounts are managed by administrators; password reset credentials remain restricted.'],
 finance:['Open Payments & Receipts, review claimed payments and upload verified bank evidence.','Confirm or reject independently; maintain payment plans and reconcile commissions.','Review financial reports and escalate discrepancies.'],
 legal:['Review Due Diligence and Title Documents before verifying estates.','Use Clients for KYC, Document Templates and Client Documents for authorized drafting and issuance.','Request agreements and countersign only when the independent signing requirements are met.'],
 cx:['Open Client Care & Complaints and Conversations to respond to assigned client issues.','Record responses, resolutions and satisfaction; use the documented chatbot handoff controls.','Track Privacy & Compliance Requests and escalate overdue cases.'],
 facility:['Open Rentals & Tenancies and Maintenance to review active leases and work orders.','Record inspections, manage renewals and close maintenance with evidence.','Verify property availability before starting a new tenancy.'],
 compliance:['Open Marketing Approvals to review submitted content and record the decision with evidence.','Review Privacy & Compliance Requests and Compliance Readiness.','Monitor exceptions and the audit trail without bypassing approval requirements.'],
 agent:['Sign in to view eligible public inventory and estates.','Submit referred leads through Sales > Leads and monitor their permitted status.','Contact your referral coordinator about next steps; private client and finance data remain restricted.'],
 buyer:['Open your client portal to view your own subscriptions, allocations, payment plans and confirmed receipts.','Review authorized agreements and documents before signing with your own credentials.','Contact Client Care about your property or discrepancies.'],
});
export function accountOrigin(env=process.env){
 const raw=env.OIK_APP_URL||'https://crm-eight-sigma-12.vercel.app';
 const url=new URL(raw);
 if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('OIK_APP_URL must be a trusted HTTPS origin');
 return url.origin;
}
export function onboardingMessage(user,origin=accountOrigin()){
 const roles=accountRolesFor(user),role=roles[0];
 const steps=roles.flatMap(r=>ROLE_TUTORIALS[r]||[]);
 if(!steps.length||!ROLES[role])throw Error('Unknown onboarding role');
 return ['Welcome '+user.name+' to OiK Investments CRM.',(roles.length>1?'Your roles: ':'Your role: ')+roles.map(r=>ROLES[r]).join(', '),
 'Getting started:','1. Open the single-use invitation link below within 24 hours and choose a strong password.',
 '2. Sign in at '+origin+'/login and enroll your authenticator app when prompted.',
 '3. Enter the six-digit MFA code and open '+origin+'/oik.',
 'Your role tutorial:',...steps.map((step,i)=>String(i+1)+'. '+step),
 'Only use your own named account. If you did not expect this invitation, contact your administrator.'].join('\n\n');
}
export const RECOVERY_MESSAGE='If an eligible account exists, a secure link will be sent to its registered email address. Check your inbox and spam folder.';
export const RESET_TTL_MS=30*60*1000;

export function credentialLink(origin,kind,token){
 if(!['invite','reset'].includes(kind)||typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))throw Error('Invalid credential link');
 return accountOrigin({OIK_APP_URL:origin})+'/login#'+kind+'='+encodeURIComponent(token);
}
