import mongoose from 'mongoose';
const { Schema } = mongoose;
const thread = new Schema({
  _id: String,
  source: { type: String, enum: ['bridge', 'legacy'], required: true },
  botId: String, providerConversationId: String, providerUserId: String,
  status: { type: String, enum: ['ai', 'human', 'closed'], default: 'ai' },
  assignedTo: String, lastMessageAt: Date, lastMessage: String,
  lease: String, leaseUntil: Date, lastSendAt: Date, syncError: String,
  historicalCursor: String, historicalComplete: Boolean,
  nativeSyncPending: Boolean, nativeSyncAttemptAt: Date, nativeSyncedAt: Date, providerUpdatedAt: Date, historyIntegration: String, edgeRecentAt: Date
}, { timestamps: true });
thread.index({ lastMessageAt: -1, _id: 1 });
thread.index({ botId: 1, providerConversationId: 1 });
thread.index({botId:1,historyIntegration:1,nativeSyncPending:1,nativeSyncAttemptAt:1});
const message = new Schema({
  threadId: {type:String, required:true}, externalId: {type:String, required:true},
  clientRequestId: String,
  sender: {type:String, enum:['visitor','ai','agent'], required:true},
  text: String, payload: Schema.Types.Mixed, sentAt: Date, actorId: String,
  providerMessageId: String, deliveryDiagnostic: String,
  status: {type:String, enum:['pending','sent','unknown','accepted','rejected'], default:'sent'},
  hidden: {type:Boolean, default:false}
}, { timestamps:true });
message.index({threadId:1,externalId:1},{unique:true});
message.index({threadId:1,clientRequestId:1},{unique:true,partialFilterExpression:{clientRequestId:{$type:'string'}}});
message.index({threadId:1,sentAt:-1,_id:-1});
export const ChatThread=mongoose.models.BotpressChatThread??mongoose.model('BotpressChatThread',thread);
export const ChatMessage=mongoose.models.BotpressChatMessage??mongoose.model('BotpressChatMessage',message);

const syncState=new Schema({_id:String,cursor:String,lease:String,leaseUntil:Date,lastSuccessAt:Date,lastError:String},{timestamps:true});
export const NativeChatSync=mongoose.models.BotpressNativeChatSync??mongoose.model('BotpressNativeChatSync',syncState);

const historySource=new Schema({_id:String,integration:{type:String,required:true},verifiedAt:Date},{timestamps:true});
export const BotpressHistorySource=mongoose.models.BotpressHistorySource??mongoose.model('BotpressHistorySource',historySource);

const handoffOperation=new Schema({_id:String,threadId:{type:String,required:true},ticketId:String,actorId:String,action:String,status:String,message:String},{timestamps:true});
handoffOperation.index({threadId:1,createdAt:-1});
export const DeskHandoffOperation=mongoose.models.BotpressDeskHandoffOperation??mongoose.model('BotpressDeskHandoffOperation',handoffOperation);
