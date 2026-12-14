import {Router} from 'express';
import {timingSafeEqual} from 'node:crypto';
import {connectDB} from '../db.js';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import {requireAuth,requireRole} from '../middleware/session.js';
import {queueFullPropertySync,processPropertySyncEvents} from '../services/propertyInventorySync.js';
const router=Router();
router.use(async(_req,_res,next)=>{try{await connectDB();next();}catch(error){next(error);}});
router.get('/inventory',async(req,res)=>{
 const token=process.env.PROPERTY_WEBSITE_SYNC_TOKEN;
 const supplied=req.get('authorization')||'';const expected=token?`Bearer ${token}`:'';
 const a=Buffer.from(supplied),b=Buffer.from(expected);
 if(!token||a.length!==b.length||!timingSafeEqual(a,b))return res.status(401).json({error:'Unauthorized'});
 const units=await EnterpriseRecord.find({kind:'property_unit'}).select('title status amountMinor details.estateName details.unitNumber details.assetType details.areaSqm details.availability updatedAt').sort({'details.estateName':1,'details.unitNumber':1}).lean();
 res.setHeader('Cache-Control','private, max-age=60');
 res.json({currency:'NGN',generatedAt:new Date(),units:units.map(unit=>({id:String(unit._id),title:unit.title,estateName:unit.details?.estateName||null,unitNumber:unit.details?.unitNumber||null,assetType:unit.details?.assetType||null,areaSqm:unit.details?.areaSqm||null,priceMinor:unit.amountMinor,currency:'NGN',status:unit.status,availability:unit.details?.availability||unit.status,updatedAt:unit.updatedAt}))});
});
router.post('/full-sync',requireAuth,requireRole('admin','manager'),async(_req,res)=>{
 const queued=await queueFullPropertySync();
 const delivery=await processPropertySyncEvents({limit:500});
 res.json({queued,delivery});
});
export default router;
