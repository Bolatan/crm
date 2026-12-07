import mongoose from 'mongoose';

const { Schema } = mongoose;

export const CONVERSATION_CHANNELS = ['messenger', 'instagram_dm', 'whatsapp'];

const messageSchema = new Schema(
  {
    externalMessageId: { type: String, required: true },
    direction: { type: String, enum: ['inbound', 'outbound'], default: 'inbound' },
    text: { type: String, default: '' },
    timestamp: { type: Date, default: Date.now },
    raw: Schema.Types.Mixed,
  },
  { _id: false },
);

const conversationSchema = new Schema(
  {
    provider: { type: String, default: 'meta' },
    channel: { type: String, enum: CONVERSATION_CHANNELS, required: true },
    externalThreadId: { type: String, required: true },
    externalSenderId: { type: String, required: true },
    senderName: { type: String, default: null },
    senderPhone: { type: String, default: null },
    senderHandle: { type: String, default: null },
    pageId: { type: String, default: null },
    adId: { type: String, default: null },
    referral: { type: Schema.Types.Mixed, default: null },
    leadId: { type: Schema.Types.ObjectId, ref: 'Lead', default: null },
    messages: { type: [messageSchema], default: [] },
    lastMessageAt: { type: Date, default: Date.now },
    status: { type: String, enum: ['open', 'closed'], default: 'open' },
  },
  { timestamps: true },
);

conversationSchema.index({ channel: 1, externalThreadId: 1 }, { unique: true });
conversationSchema.index({ leadId: 1, lastMessageAt: -1 });

conversationSchema.set('toJSON', {
  transform: (_d, r) => {
    r.id = r._id.toString();
    delete r._id;
    delete r.__v;
    return r;
  },
});

export default mongoose.models.Conversation ?? mongoose.model('Conversation', conversationSchema);
