import mongoose from 'mongoose';
const {Schema}=mongoose;
const mediaSchema=new Schema({
 _id:{type:String,required:true},owner:{type:String,required:true,immutable:true},platform:{type:String,required:true,immutable:true},destination:{type:String,required:true,immutable:true},
 mediaType:{type:String,enum:['image','video'],required:true,immutable:true},mime:{type:String,enum:['image/jpeg','image/png','video/mp4'],required:true,immutable:true},
 size:{type:Number,required:true,immutable:true},chunkCount:{type:Number,required:true,immutable:true},
 nextIndex:{type:Number,default:0},status:{type:String,enum:['uploading','ready','bound'],default:'uploading'},
 sha256:String,publicToken:{type:String,required:true,select:false,immutable:true},postId:String,expiresAt:Date
},{timestamps:true});
mediaSchema.index({publicToken:1},{unique:true});
mediaSchema.index({status:1,expiresAt:1});
export const OikSocialMedia=mongoose.models.OikSocialMedia||mongoose.model('OikSocialMedia',mediaSchema);
const chunkSchema=new Schema({_id:{type:String,required:true},assetId:{type:String,required:true,immutable:true},index:{type:Number,required:true,immutable:true},bytes:{type:Buffer,required:true,immutable:true}},{versionKey:false});
chunkSchema.index({assetId:1});
export const OikSocialMediaChunk=mongoose.models.OikSocialMediaChunk||mongoose.model('OikSocialMediaChunk',chunkSchema);
