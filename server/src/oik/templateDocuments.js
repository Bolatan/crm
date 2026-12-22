import EnterpriseRecord from '../models/EnterpriseRecord.js';
import {buildSimplePdf} from '../services/simplePdf.js';
import {hardRole,allowed,load,internal,fail} from './access.js';
import {templateCompatible,templateLines} from './templateRules.js';
import {audit} from './models.js';
const modules=['subscription','tenancy','client_document','allocation'];
async function parentFor(req,module,id){
 hardRole(req,'legal');
 await allowed(req,'document_template','read',['legal']);
 if(!modules.includes(module))fail(422,'Unsupported transaction type');
 return load(req,module,id,null,'read',['legal']);
}
export async function draftTemplates(req,module,id){
 const parent=await parentFor(req,module,id);
 const rows=await EnterpriseRecord.find({kind:'document_template',deletedAt:null,status:'approved'}).sort({createdAt:-1}).limit(100).lean();
 return rows.filter(row=>templateCompatible(row.details.templateKind,module,parent)).map(row=>({id:String(row._id),title:row.title,version:row.details.version,kind:row.details.templateKind}));
}
export async function renderDraft(req,templateId,module,id){
 const parent=await parentFor(req,module,id),template=await load(req,'document_template',templateId,null,'read',['legal']);
 if(template.status!=='approved'||!templateCompatible(template.details.templateKind,module,parent))fail(409,'An approved template for this transaction type is required');
 const source=module==='client_document'||module==='allocation'?await internal('subscription',parent.details.subscriptionId):parent;
 const client=await internal('client',source.details.clientId),unit=await internal('property_unit',source.details.unitId),estate=await internal('estate',unit.details.estateId);
 const values={company:process.env.COMPANY_NAME||'OiK Investment Limited',client:client.title,unit:unit.title,unit_reference:unit.details.unitNumber,estate:estate.title,transaction_reference:source.details.reference||source.id,amount:'NGN '+(source.amountMinor/100).toFixed(2),lease_start:source.details.leaseStart?.slice(0,10),lease_end:source.details.leaseEnd?.slice(0,10),template_version:template.details.version};
 const lines=templateLines(template.details.body,values);
 const bytes=buildSimplePdf([{text:'DRAFT - NOT SIGNED OR ISSUED',size:17,bold:true},{text:template.title.slice(0,70),size:14,bold:true},{text:'Template version: '+template.details.version.slice(0,50),size:10},...lines.map(text=>({text,size:10,gap:15})),{text:'Legal review and existing signing / issuance controls are required.',size:10,bold:true}]);
 await audit(req,'template_draft_generated',module,id,{after:{templateId,version:template.details.version}});
 return {name:'draft-'+id+'.pdf',mime:'application/pdf',bytes};
}
