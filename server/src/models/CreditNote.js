import mongoose from 'mongoose';
const schema=new mongoose.Schema({
 creditNoteNumber:{type:String,required:true,unique:true},
 sale:{type:mongoose.Schema.Types.ObjectId,ref:'Sale',required:true,index:true},
 payment:{type:mongoose.Schema.Types.ObjectId,ref:'Payment',required:true,index:true},
 refundRequest:{type:mongoose.Schema.Types.ObjectId,ref:'RefundRequest',required:true,unique:true},
 amountMinor:{type:Number,required:true,min:1},
 reason:{type:String,required:true,maxlength:500},
 issuedAt:{type:Date,required:true,default:Date.now},
 issuedBy:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true},
 refundReference:{type:String,required:true,maxlength:120,unique:true},
},{timestamps:true});
export default mongoose.models.CreditNote||mongoose.model('CreditNote',schema);
