import mongoose from 'mongoose';
const {Schema}=mongoose;
const configSchema=new Schema({key:{type:String,unique:true,required:true},value:{type:Schema.Types.Mixed,required:true}},{timestamps:true});
export const OikConfig=mongoose.models.OikConfig||mongoose.model('OikConfig',configSchema);
const sessionSchema=new Schema({user:{type:Schema.Types.ObjectId,required:true,index:true},version:{type:Number,required:true},lastSeen:{type:Date,required:true},expiresAt:{type:Date,required:true}},{timestamps:true});
sessionSchema.index({expiresAt:1},{expireAfterSeconds:0});
export const OikSession=mongoose.models.OikSession||mongoose.model('OikSession',sessionSchema);
const auditSchema=new Schema({actor:{type:Schema.Types.ObjectId,default:null},role:String,assignedRoles:[String],action:{type:String,required:true},module:String,recordId:String,ip:String,result:{type:String,enum:['allowed','blocked'],required:true},reason:String,before:Schema.Types.Mixed,after:Schema.Types.Mixed},{timestamps:{createdAt:true,updatedAt:false}});
auditSchema.index({createdAt:-1});
const immutable=()=>{throw new Error('Audit events are immutable');};
auditSchema.pre(['updateOne','updateMany','replaceOne','deleteOne','deleteMany','findOneAndUpdate','findOneAndReplace','findOneAndDelete'],immutable);
auditSchema.pre('save',function(){if(!this.isNew)immutable();});
export const OikAudit=mongoose.models.OikAudit||mongoose.model('OikAudit',auditSchema);
export const audit=(req,action,module,recordId,extra={},session=null)=>OikAudit.create([{actor:req.user?.id||null,role:req.user?.accountRole||req.user?.role,assignedRoles:req.user?.assignedRoles||undefined,ip:req.ip,action,module,recordId:recordId?String(recordId):undefined,result:'allowed',...extra}],{session});

const noticeSchema=new Schema({key:{type:String,unique:true,required:true},roles:[String],clientId:{type:String,default:null},userId:{type:String,default:null},title:{type:String,required:true},message:{type:String,required:true},module:String,recordId:String},{timestamps:true});
export const OikNotice=mongoose.models.OikNotice||mongoose.model('OikNotice',noticeSchema);
export const notice=(session,key,data)=>OikNotice.updateOne({key},{$setOnInsert:{key,...data}},{upsert:true,session});

const recoveryRateSchema=new Schema({key:{type:String,required:true,unique:true},count:{type:Number,default:0},expiresAt:{type:Date,required:true}});
recoveryRateSchema.index({expiresAt:1},{expireAfterSeconds:0});
export const OikRecoveryRate=mongoose.models.OikRecoveryRate||mongoose.model('OikRecoveryRate',recoveryRateSchema);
