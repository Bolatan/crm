import mongoose from 'mongoose';
const { Schema } = mongoose;
export const LEAD_STATUSES = ['new','contacted','qualified','won','lost'];
export const LEAD_SOURCES = ['facebook','instagram','tiktok','google','website','manual','linkedin','whatsapp'];
const schema = new Schema({
 name:{type:String,required:true,trim:true,maxlength:200}, email:{type:String,lowercase:true,trim:true,default:null},
 phone:{type:String,trim:true,default:null}, company:{type:String,trim:true,default:null}, answers:Schema.Types.Mixed, message:{type:String,default:null}, source:{type:String,enum:LEAD_SOURCES,default:'manual'},
 campaign:{type:String,default:null}, status:{type:String,enum:LEAD_STATUSES,default:'new'}, value:{type:Number,min:0,default:null},
 notes:{type:String,default:null}, platform:{type:String,default:null}, platform_lead_id:{type:String,default:null},
 page_name:String,form_name:String,ad_set:String,ad_name:String,utm_source:String,utm_medium:String,utm_campaign:String,
 utm_content:String,utm_term:String,submission_time:Date,consent_marketing:{type:Boolean,default:false},
 consent_email:{type:Boolean,default:false},consent_sms:{type:Boolean,default:false},consent_whatsapp:{type:Boolean,default:false},
 consent_phone:{type:Boolean,default:false},consent_text:String,consent_policy_url:String,consent_form_version:String,
 consent_captured_at:Date,consent_source:String,is_duplicate:{type:Boolean,default:false},
 duplicate_of:{type:Schema.Types.ObjectId,ref:'Lead',default:null},normalised_email:String,normalised_phone:String,
 first_contacted_at:Date,sla_breached:{type:Boolean,default:false},ingestion_status:{type:String,default:'succeeded'},
 ingestion_error:String,raw_payload:{type:Schema.Types.Mixed,select:false},source_meta:Schema.Types.Mixed
},{timestamps:{createdAt:'created_at',updatedAt:'updated_at'}});
schema.index({platform:1,platform_lead_id:1},{unique:true,partialFilterExpression:{platform_lead_id:{$type:'string'}}});
schema.index({email:1}); schema.index({phone:1}); schema.index({normalised_email:1}); schema.index({normalised_phone:1}); schema.index({status:1,created_at:-1});
schema.set('toJSON',{transform:(_d,r)=>{r.id=r._id.toString();delete r._id;delete r.__v;delete r.raw_payload;return r;}});
export default mongoose.models.Lead ?? mongoose.model('Lead',schema);
