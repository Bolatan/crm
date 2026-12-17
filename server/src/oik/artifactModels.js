import mongoose from 'mongoose';
const {Schema}=mongoose;
const fileSchema=new Schema({
 module:{type:String,required:true,immutable:true},recordId:{type:String,required:true,immutable:true},
 category:{type:String,required:true,immutable:true},name:{type:String,required:true,immutable:true},mime:{type:String,required:true,immutable:true},
 size:{type:Number,required:true,immutable:true},sha256:{type:String,required:true,immutable:true},
 iv:{type:Buffer,required:true,select:false,immutable:true},tag:{type:Buffer,required:true,select:false,immutable:true},ciphertext:{type:Buffer,required:true,select:false,immutable:true},
 uploadedBy:{type:Schema.Types.ObjectId,required:true,immutable:true}
},{timestamps:{createdAt:true,updatedAt:false}});
fileSchema.index({module:1,recordId:1,createdAt:-1});
const refuse=()=>{throw Error('Stored evidence is immutable');};
fileSchema.pre(['updateOne','updateMany','replaceOne','deleteOne','deleteMany','findOneAndUpdate','findOneAndReplace','findOneAndDelete'],refuse);
fileSchema.pre('save',function(){if(!this.isNew)refuse();});
export const OikFile=mongoose.models.OikFile||mongoose.model('OikFile',fileSchema);
const signerSchema=new Schema({userId:{type:String,required:true},name:{type:String,required:true},role:{type:String,required:true},signedAt:{type:Date,required:true},ip:String,consentVersion:{type:String,required:true}},{_id:false});
const signSchema=new Schema({
 module:{type:String,enum:['subscription','tenancy'],required:true,immutable:true},recordId:{type:String,required:true,immutable:true},
 clientId:{type:String,required:true,immutable:true},fileId:{type:String,required:true,immutable:true},fileSha256:{type:String,required:true,immutable:true},
 kind:{type:String,enum:['subscription_form','purchase_contract','tenancy_agreement'],required:true,immutable:true},
 termsHash:{type:String,required:true,immutable:true},renewalEnd:{type:String,default:null,immutable:true},
 createdBy:{type:String,required:true,immutable:true},expiresAt:{type:Date,required:true,immutable:true},
 status:{type:String,enum:['awaiting_client','awaiting_company','completed','cancelled'],default:'awaiting_client'},
 clientSignature:signerSchema,companySignature:signerSchema,completedAt:Date,seal:String
},{timestamps:true,optimisticConcurrency:true});
// One open version for each parent and agreement type. Completed records are preserved.
signSchema.index({recordId:1,kind:1},{unique:true,partialFilterExpression:{status:{$in:['awaiting_client','awaiting_company']}}});
signSchema.index({clientId:1,createdAt:-1});
export const OikSignature=mongoose.models.OikSignature||mongoose.model('OikSignature',signSchema);
const mailSchema=new Schema({
 key:{type:String,required:true,unique:true},kind:{type:String,required:true},
 recipientType:{type:String,enum:['client','user','lead'],required:true},recipientId:{type:String,required:true},
 module:String,recordId:String,subject:{type:String,required:true},text:{type:String,required:true},
 reminder:Schema.Types.Mixed,
 credential:{kind:String,expiresAt:Date,tokenHash:String},
 credentialToken:{type:String,select:false},
 status:{type:String,enum:['pending','sending','retry','sent','failed','skipped'],default:'pending'},
 attempts:{type:Number,default:0},nextAt:{type:Date,default:Date.now},lockedUntil:Date,lockId:String,lastError:String,sentAt:Date,messageId:String
},{timestamps:true});
mailSchema.index({status:1,nextAt:1,lockedUntil:1});
export const OikMail=mongoose.models.OikMail||mongoose.model('OikMail',mailSchema);
