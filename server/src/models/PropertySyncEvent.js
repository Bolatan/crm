import mongoose from 'mongoose';
const schema=new mongoose.Schema({
  eventKey:{type:String,required:true,unique:true},
  unit:{type:mongoose.Schema.Types.ObjectId,ref:'EnterpriseRecord',required:true,index:true},
  eventType:{type:String,enum:['created','updated','availability_changed'],required:true},
  payload:{type:mongoose.Schema.Types.Mixed,required:true},
  status:{type:String,enum:['pending','processing','sent','failed'],default:'pending',index:true},
  attempts:{type:Number,default:0},
  nextAttemptAt:{type:Date,default:Date.now},
  lastError:{type:String,default:null},
  sentAt:{type:Date,default:null},
  processingAt:{type:Date,default:null},
},{timestamps:true});
schema.index({status:1,nextAttemptAt:1});
export default mongoose.models.PropertySyncEvent||mongoose.model('PropertySyncEvent',schema);
