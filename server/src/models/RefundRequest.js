import mongoose from 'mongoose';
const schema=new mongoose.Schema({
  sale:{type:mongoose.Schema.Types.ObjectId,ref:'Sale',required:true,index:true},
  payment:{type:mongoose.Schema.Types.ObjectId,ref:'Payment',required:true,index:true},
  amountMinor:{type:Number,required:true,min:1},
  reason:{type:String,required:true,trim:true,maxlength:500},
  status:{type:String,enum:['pending','approved','rejected','processed'],default:'pending',index:true},
  requestedBy:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true},
  approvedBy:{type:mongoose.Schema.Types.ObjectId,ref:'User',default:null},
  approvedAt:{type:Date,default:null},
  rejectedBy:{type:mongoose.Schema.Types.ObjectId,ref:'User',default:null},
  rejectionReason:{type:String,default:null,maxlength:500},
  processedBy:{type:mongoose.Schema.Types.ObjectId,ref:'User',default:null},
  processedAt:{type:Date,default:null},
  refundReference:{type:String,default:null,maxlength:120},
  creditNoteNumber:{type:String,default:null,unique:true,sparse:true},
},{timestamps:true});
export default mongoose.models.RefundRequest||mongoose.model('RefundRequest',schema);
