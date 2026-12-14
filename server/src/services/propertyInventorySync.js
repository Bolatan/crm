import {createHmac} from 'node:crypto';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import PropertySyncEvent from '../models/PropertySyncEvent.js';
const publicUnit=unit=>({
 id:String(unit._id),title:unit.title,estateName:unit.details?.estateName||null,unitNumber:unit.details?.unitNumber||null,
 assetType:unit.details?.assetType||null,areaSqm:unit.details?.areaSqm||null,priceMinor:unit.amountMinor,
 currency:'NGN',status:unit.status,availability:unit.details?.availability||unit.status,updatedAt:unit.updatedAt,
});
export async function queuePropertySync(unitId,eventType='updated',{deliver=true}={}){
 const unit=await EnterpriseRecord.findOne({_id:unitId,kind:'property_unit'}).lean();
 if(!unit)return null;
 const payload={event:eventType,property:publicUnit(unit)};
 const dayKey=new Date().toISOString().slice(0,10);
 const eventKey=`${unit._id}:${new Date(unit.updatedAt||Date.now()).getTime()}:${eventType}:${dayKey}`;
 try{
  const event=await PropertySyncEvent.create({eventKey,unit:unit._id,eventType,payload});
  if(deliver)await processPropertySyncEvents({limit:5});
  return event;
 }catch(error){if(error?.code===11000)return null;throw error;}
}
export async function queueFullPropertySync(){
 const units=await EnterpriseRecord.find({kind:'property_unit'}).select('_id').lean();
 let queued=0;for(const unit of units){if(await queuePropertySync(unit._id,'updated',{deliver:false}))queued++;}
 return {units:units.length,queued};
}
export async function processPropertySyncEvents({limit=50,now=new Date()}={}){
 const url=process.env.PROPERTY_WEBSITE_SYNC_URL,token=process.env.PROPERTY_WEBSITE_SYNC_TOKEN,secret=process.env.PROPERTY_WEBSITE_SYNC_SECRET;
 if(!url||!token||!secret)return {configured:false,processed:0,failed:0};
 const staleBefore=new Date(now.getTime()-15*60*1000);
 const events=await PropertySyncEvent.find({$or:[{status:{$in:['pending','failed']},nextAttemptAt:{$lte:now}},{status:'processing',processingAt:{$lte:staleBefore}}]}).sort({createdAt:1}).limit(limit);
 let processed=0,failed=0;
 for(const candidate of events){
  const lockFilter={_id:candidate._id,status:candidate.status,...(candidate.status==='processing'?{processingAt:{$lte:staleBefore}}:{})};
  const locked=await PropertySyncEvent.findOneAndUpdate(lockFilter,{$set:{status:'processing',processingAt:now}},{new:true});
  if(!locked)continue;
  const body=JSON.stringify({eventId:String(locked._id),eventKey:locked.eventKey,...locked.payload});
  const signature=createHmac('sha256',secret).update(body).digest('hex');
  try{
   const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${token}`,'x-oik-signature':signature},body,signal:AbortSignal.timeout(10000)});
   if(!response.ok)throw new Error(`Website endpoint returned HTTP ${response.status}`);
   await PropertySyncEvent.updateOne({_id:locked._id,status:'processing'},{$set:{status:'sent',sentAt:new Date(),processingAt:null,lastError:null},$inc:{attempts:1}});
   processed++;
  }catch(error){
   const attempts=locked.attempts+1;
   await PropertySyncEvent.updateOne({_id:locked._id,status:'processing'},{$set:{status:'failed',processingAt:null,lastError:String(error.message||error).slice(0,500),nextAttemptAt:new Date(Date.now()+Math.min(3600000,30000*2**Math.min(attempts,7)))},$inc:{attempts:1}});
   failed++;
  }
 }
 return {configured:true,checked:events.length,processed,failed};
}
export function verifyPropertySyncSignature(body,signature,secret=process.env.PROPERTY_WEBSITE_SYNC_SECRET){
 if(!signature||!secret)return false;
 const expected=createHmac('sha256',secret).update(body).digest('hex');
 const a=Buffer.from(expected),b=Buffer.from(String(signature));
 return a.length===b.length&&a.equals(b);
}
