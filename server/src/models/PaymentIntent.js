import mongoose from 'mongoose';
const schema=new mongoose.Schema({
  provider:{type:String,enum:['paystack','flutterwave'],required:true,index:true},
  sale:{type:mongoose.Schema.Types.ObjectId,ref:'Sale',required:true,index:true},
  lead:{type:mongoose.Schema.Types.ObjectId,ref:'Lead',required:true},
  createdBy:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true},
  amountMinor:{type:Number,required:true,min:1},
  currency:{type:String,enum:['NGN'],default:'NGN'},
  reference:{type:String,required:true,unique:true,index:true},
  providerTransactionId:{type:String,default:null,index:true},
  authorizationUrl:{type:String,default:null},
  status:{type:String,enum:['pending','succeeded','failed','expired'],default:'pending',index:true},
  payment:{type:mongoose.Schema.Types.ObjectId,ref:'Payment',default:null},
  rawResponse:{type:mongoose.Schema.Types.Mixed,default:null},
  verifiedAt:{type:Date,default:null},
},{timestamps:true});
schema.index({sale:1,status:1,createdAt:-1});
export default mongoose.models.PaymentIntent||mongoose.model('PaymentIntent',schema);
