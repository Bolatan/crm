import mongoose from 'mongoose';
const {Schema}=mongoose;
const op=new Schema({_id:String,deskId:String,ticketId:String,actorId:String,action:String,digest:String,status:String,message:String},{timestamps:true});
op.index({deskId:1,ticketId:1,createdAt:-1});
const lock=new Schema({_id:String,owner:String,until:Date});
export const DeskInboxOperation=mongoose.models.BotpressDeskInboxOperation??mongoose.model('BotpressDeskInboxOperation',op);
export const DeskInboxLock=mongoose.models.BotpressDeskInboxLock??mongoose.model('BotpressDeskInboxLock',lock);
