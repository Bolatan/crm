// The same field descriptions drive server validation and the mobile-friendly forms.
import {TEMPLATE_KINDS} from './templateRules.js';
import {CONSENT,CHECKS} from './policy.js';
const t=(label,required=true)=>({label,type:'text',required});
const n=(label,required=true)=>({label,type:'number',required});
const d=(label,required=true)=>({label,type:'date',required});
const s=(label,options,required=true)=>({label,type:'select',options,required});
const r=(label,module,required=true)=>({label,type:'reference',module,required});
const b=label=>({label,type:'boolean'});
const money=label=>({...n(label+' (kobo)'),integer:true});
const e=(label,required=true)=>({label,type:'email',required});
export const FIELDS={
 estate:{code:t('Estate code'),class:s('Class',['Residential','Industrial','Built','Agribusiness']),lifecycle:s('Lifecycle',['Planned','Prelaunch','Selling','Sold out','Letting & Resale']),location:t('Location'),lga:t('LGA'),state:t('State'),grossArea:n('Gross area (sqm)'),netArea:n('Net sellable area (sqm)'),priceBasis:t('Price basis'),titleRoute:t('Title route'),launchDate:d('Launch date',false),layoutReference:t('Registered layout reference',false),accessRoad:t('Access road status')},
 block:{estateId:r('Estate','estate'),blockCode:{label:'Block code',type:'generated',required:false},unitCount:n('Registered unit count'),unitType:s('Type',['plot','house','flat','commercial']),sizeBand:t('Size band')},
 property_unit:{estateId:r('Estate','estate'),blockId:r('Block','block',false),unitNumber:{label:'Unique unit reference',type:'generated',required:false},assetType:s('Type',['plot','house','flat','commercial']),areaSqm:n('Size (sqm)'),priceMinor:money('Sale price'),premiumFlags:t('Premium flags',false),bedrooms:n('Bedrooms',false),condition:t('Condition',false),annualRentMinor:{...money('Annual rent'),required:false},serviceChargeMinor:{...money('Service charge'),required:false},furnishing:t('Furnishing',false),handoverDate:d('Handover date',false)},
 due_diligence:{estateId:r('Estate','estate'),checkType:s('Check',CHECKS),result:s('Result',['CLEAR','NOT CLEAR','PENDING','N/A']),evidence:t('Uploaded estate evidence file ID'),verifiedAt:d('Verification date')},
 title_document:{estateId:r('Estate','estate'),documentType:s('Document type',['registered_survey','deed','certificate_of_occupancy','gazette','excision','governors_consent','legal_opinion','other']),documentReference:t('Reference number'),file:t('Legacy scan reference (optional)',false)},
 lead:{email:e('Email',false),phone:t('Phone',false),source:s('Source',['manual','website','facebook','instagram','linkedin','tiktok','whatsapp','google','generic']),interest:t('Interest'),value:n('Estimated value (NGN)',false),nextAction:t('Next action',false),nextActionDate:d('Next action date (WAT)',false),nextActionTime:{label:'Next action time (WAT)',type:'time',required:false},consentBasis:s('Lawful basis',CONSENT),consentDate:d('Consent date'),consentEvidence:t('Consent / lawful basis evidence')},
 client:{email:e('Email',false),phone:t('Phone',false),address:t('Address'),idReference:t('Legacy ID reference (optional)',false),diaspora:b('Diaspora'),consentBasis:s('Lawful basis',CONSENT),consentDate:d('Consent date'),consentEvidence:t('Lawful basis evidence'),leadId:r('Linked lead','lead',false)},
 company:{rcNumber:t('RC number'),sector:t('Sector'),contactId:r('Contact person','client')},
 opportunity:{clientId:r('Client','client'),estateId:r('Estate','estate'),unitId:r('Unit','property_unit'),valueMinor:money('Value'),probability:n('Probability (%)'),closeDate:d('Expected close')},
 referral:{contact:t('Contact'),agreementReference:t('Agreement reference'),commissionBasis:t('Commission basis'),commissionRateBps:{...n('Commission rate (basis points; 100 = 1%)',false),integer:true},agentEmail:e('Agent email')},
 document_template:{templateKind:s('Document type',TEMPLATE_KINDS),version:t('Version'),body:{label:'Approved wording with placeholders',type:'multiline',required:true}},
 referral_commission:{referralId:r('Referral partner','referral'),receiptReference:t('Finance-confirmed receipt reference')},
 export_request:{requestedModule:t('Module'),purpose:t('Business purpose')},
 inspection:{leadId:r('Lead','lead'),estateId:r('Estate','estate'),unitId:r('Unit','property_unit',false),scheduledAt:d('Date and time'),inspectionType:s('Type',['convoy','private','virtual'])},
 subscription:{leadId:r('Lead','lead'),clientId:r('Client','client'),unitId:r('Unit','property_unit')},
 payment_plan:{subscriptionId:r('Subscription','subscription'),depositMinor:money('Deposit'),installments:n('Installment count'),firstDueAt:d('First due date')},
 purchase_receipt:{subscriptionId:r('Subscription','subscription',false),tenancyId:r('Tenancy','tenancy',false),amountMinor:money('Amount'),bankAccountId:{label:'Company bank account',type:'bank',required:true},method:s('Mode',['bank_transfer','cash','pos','cheque']),bankReference:t('Bank transaction reference'),receivedAt:d('Payment date')},
 allocation:{subscriptionId:r('Subscription','subscription'),letterReference:t('Allocation letter reference')},
 client_document:{subscriptionId:r('Subscription','subscription'),documentType:s('Type',['deed','survey','allocation_letter','other']),templateVersion:t('Template version'),file:t('Legacy file reference (optional)',false),signedReference:t('Signed document reference (optional)',false)},
 resale:{unitId:r('Unit','property_unit'),clientId:r('Current owner','client'),askingPriceMinor:money('Asking price'),mode:s('Type',['resale','buy_back']),titleReference:t('Existing deed reference')},
 tenancy:{unitId:r('Unit','property_unit'),clientId:r('Prospective tenant','client'),annualRentMinor:money('Annual rent'),depositMinor:money('Deposit'),leaseStart:d('Lease start'),leaseEnd:d('Lease end')},
 maintenance:{unitId:r('Unit','property_unit'),issue:t('Issue'),priority:s('Priority',['low','normal','high','critical']),costMinor:money('Estimated cost'),assignee:t('Assigned officer')},
 ticket:{clientId:r('Client','client'),subject:t('Subject'),priority:s('Priority',['low','normal','high','critical']),channel:s('Channel',['phone','email','social','portal','in_person','chatbot']),description:t('Complaint'),deskTicketId:t('Exact Desk ticket ID (manually verify selected client before linking; optional)',false)},
 marketing_item:{estateId:r('Estate','estate'),unitId:r('Unit','property_unit',false),channel:s('Channel',['website','facebook','instagram','linkedin','tiktok','whatsapp','print','other']),content:t('Exact content'),mediaReference:t('Media reference',false)},
 privacy_request:{clientId:r('Client','client',false),requestType:s('Type',['access','rectification','erasure','breach','suspicious_transaction','retention_review','transfer_assessment']),description:t('Description'),owner:t('Responsible officer'),dueAt:d('Response deadline')},
};
export const ACTIONS={
 lead:[['contact','Record contact'],['qualify','Qualify'],['convert','Convert lead']],
 inspection:[['attend','Mark attended'],['no_show','Mark no-show']],
 client:[['verify_kyc','Legal: complete KYC','uploaded KYC file ID']],
 document_template:[['template_approve','Legal: approve version','legal review reference']],
 referral_commission:[['commission_approve','Finance: approve commission','approval evidence / reference'],['commission_paid','Finance: record payout','uploaded payout evidence file ID']],
 export_request:[['export_review','Administrator: approve request','decision reference'],['export_deny','Administrator: deny request','reason'],['export_fulfill','Administrator: record authorized export','secure delivery reference']],
 opportunity:[['qualify','Qualify'],['offer','Offer'],['lost','Close lost','reason'],['move_stage','Move stage']],
 subscription:[['inspection','Confirm attended inspection'],['disclosure','Record written disclosure','evidence'],['reserve','Reserve for 14 days'],['cancel','Cancel unpaid subscription','reason']],
 purchase_receipt:[['confirm','Finance: confirm against bank statement','uploaded bank statement evidence file ID'],['reject','Finance: reject payment claim','reason']],
 title_document:[['verify','Legal: verify title','uploaded title file ID']],
 client_document:[['issue','Legal: issue signed document','uploaded issued document file ID']],
 resale:[['approve','Legal: verify title history','uploaded resale title evidence file ID'],['list','List resale'],['resale_offer','Record agreed offer'],['resale_settle','Finance: verify settlement','uploaded settlement evidence file ID'],['resale_transfer','Legal: complete transfer','uploaded signed transfer evidence file ID'],['resale_cancel','Cancel before settlement','reason']],
 tenancy:[['viewed','Record viewing'],['offer','Record tenant references','evidence'],['activate','Activate signed lease'],['renew','Renew lease','date'],['vacate','Vacate / reconcile deposit','evidence']],
 maintenance:[['close','Close maintenance','evidence']],
 ticket:[['respond','Record first response','evidence'],['resolve','Resolve','evidence'],['rate','Record satisfaction (1–5)','rating']],
 marketing_item:[['approve','Compliance: approve','evidence'],['reject','Compliance: reject','reason'],['publish','Mark published']],
 privacy_request:[['resolve','Resolve request','evidence']],
};
