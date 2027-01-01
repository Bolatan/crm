import {Router} from 'express';
import mongoose from 'mongoose';
import {connectDB} from '../db.js';
import {runInTransaction} from '../services/tx.js';
import {audit} from './models.js';
import {allowed,fail,load,role} from './access.js';
import {create} from './workflow.js';
import {websiteAssetType,websiteImportBlockReason,websiteUnitInput} from './websiteUnitImportRules.js';
import {normalizeWebsiteProperty,validSignature,validSourceId,isNewRevision,canRepairVariants,variantReceiptVersion} from './websitePropertyRules.js';
import {secretList} from './webhookSecrets.js';

const schema=new mongoose.Schema({
 _id:{type:String,required:true},revision:{type:Number,required:true},removed:{type:Boolean,default:false},
 snapshot:{type:mongoose.Schema.Types.Mixed,default:null},unitId:{type:mongoose.Schema.Types.ObjectId,default:null},
 receivedAt:{type:Date,required:true},
},{timestamps:true});
const WebsiteListing=mongoose.models.WebsiteListing||mongoose.model('WebsiteListing',schema);
export async function websitePropertyIntake(req,res,next){
 try{
  res.set('Cache-Control','no-store');
  const secrets=secretList(process.env.CRM_PROPERTY_WEBHOOK_SECRET,process.env.CRM_PROPERTY_WEBHOOK_SECRETS_EXTRA).filter(x=>x.length>=32);
  if(!secrets.length)return res.status(503).json({error:'Website property secret is not configured'});
  if(!secrets.some(x=>validSignature(req.rawBody,req.get('x-oik-signature'),x)))return res.status(401).json({error:'Invalid webhook signature'});
  const event=normalizeWebsiteProperty(req.body);
  if(!event)return res.status(422).json({error:'Invalid website property snapshot'});
  await connectDB();
  // A transaction preserves monotonic revisions and audit history; duplicate first inserts may race.
  for(let attempt=0;attempt<3;attempt++){
   try{
    let applied=false;
    await runInTransaction(async session=>{
     applied=false;
     const prior=await WebsiteListing.findById(event.sourceId).session(session);
     if(!isNewRevision(prior,event.revision)){
      if(canRepairVariants(prior,event)){
       prior.snapshot={...prior.snapshot,variants:event.snapshot.variants,...(event.snapshot.variantSyncVersion?{variantSyncVersion:event.snapshot.variantSyncVersion}:{})};
       prior.receivedAt=new Date();
       prior.markModified('snapshot');
       await prior.save({session});
       await audit(req,'website_listing_variants_repaired','website_listing',event.sourceId,{after:{revision:event.revision,optionCount:event.snapshot.variants.length}},session);
       applied=true;
      }
      return;
     }
     const change={revision:event.revision,removed:event.operation==='delete',receivedAt:new Date(),...(event.operation==='upsert'?{snapshot:event.snapshot}:{})};
     if(prior){Object.assign(prior,change);await prior.save({session});}
     else await WebsiteListing.create([{_id:event.sourceId,...change}],{session});
     await audit(req,'website_listing_'+event.operation,'website_listing',event.sourceId,{after:{revision:event.revision,removed:change.removed}},session);
     applied=true;
    });
    return res.json({ok:true,idempotent:!applied,...(Array.isArray(event.snapshot?.variants)?{variantSyncVersion:variantReceiptVersion(event)}:{})});
   }catch(err){if(err?.code!==11000||attempt===2)throw err;}
  }
 }catch(err){next(err);}
}
const router=Router();
const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
router.get('/',wrap(async(req,res)=>{
 await connectDB();
 if((await allowed(req,'website_listing')).scope!=='all')fail(403,'Website listings require all-record access');
 const filter={};
 if(req.query.after){if(!validSourceId(req.query.after))fail(400,'Invalid cursor');filter._id={$gt:req.query.after};}
 const rows=await WebsiteListing.find(filter).sort({_id:1}).limit(51).lean();
 const page=rows.slice(0,50);
 res.json({listings:page.map(x=>({id:x._id,revision:x.revision,removed:x.removed,snapshot:x.snapshot?{...x.snapshot,type:websiteAssetType(x.snapshot.type)??x.snapshot.type}:null,unitId:x.unitId,importedUnitId:x.importedUnitId,importBlockReason:websiteImportBlockReason(x),receivedAt:x.receivedAt})),next:rows.length>50?page[page.length-1]._id:null});
}));
router.patch('/:id/link',wrap(async(req,res)=>{
 await connectDB();
 if((await allowed(req,'website_listing','edit')).scope!=='all'||role(req)!=='admin')fail(403,'Administrator access required');
 if(!validSourceId(req.params.id)||!req.body||!Object.hasOwn(req.body,'unitId'))fail(400,'Invalid listing or unit reference');
 const unitId=req.body.unitId;
 await runInTransaction(async session=>{
  const listing=await WebsiteListing.findById(req.params.id).session(session);
  if(!listing)fail(404,'Website listing not found');
  if(listing.importedUnitId&&String(unitId)!==String(listing.importedUnitId))fail(409,'An imported listing is permanently linked to its CRM unit');
  if(unitId!==null){if(listing.removed)fail(422,'Cannot link a removed listing');await load(req,'property_unit',unitId,session);}
  const before=listing.unitId;
  listing.unitId=unitId;
  await listing.save({session});
  await audit(req,'website_listing_link','website_listing',listing.id,{before:{unitId:before},after:{unitId}},session);
 });
 res.json({ok:true});
}));
// Explicit import, not automatic inventory creation. Save both the record and
// its permanent source link in one transaction, so retries cannot duplicate it.
router.post('/:id/import',wrap(async(req,res)=>{
 await connectDB();
 if((await allowed(req,'website_listing','edit')).scope!=='all'||role(req)!=='admin')fail(403,'Administrator access required');
 await allowed(req,'property_unit','create');
 if(!validSourceId(req.params.id))fail(400,'Invalid website listing reference');
 let result;
 await runInTransaction(async session=>{
  const listing=await WebsiteListing.findById(req.params.id).session(session);
  if(!listing)fail(404,'Website listing not found');
  const reason=websiteImportBlockReason(listing);
  if(reason)fail(409,reason);
  const checked=websiteUnitInput(listing,req.body);
  if(checked.error)fail(checked.conflict?409:422,checked.error);
  // Reuse validation, estate/block capacity, unit reference and audit controls.
  const unit=await create(req,'property_unit',checked.input,session);
  unit.details.websiteListingId=listing.id;
  unit.details.websiteListingReference=listing.snapshot.listingId||listing.id;
  unit.details.websiteListingRevision=listing.revision;
  unit.markModified('details');
  await unit.save({session});
  listing.unitId=unit._id;
  listing.importedUnitId=unit._id;
  await listing.save({session});
  await audit(req,'website_listing_import','website_listing',listing.id,{after:{unitId:unit.id,revision:listing.revision,estateId:unit.details.estateId,unitNumber:unit.details.unitNumber}},session);
  result={ok:true,unitId:unit.id,title:unit.title,status:unit.status};
 });
 res.status(201).json(result);
}));
export default router;
