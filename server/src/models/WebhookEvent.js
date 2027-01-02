import mongoose from 'mongoose';

const { Schema } = mongoose;

const attemptLogSchema = new Schema(
  {
    at: { type: Date, default: Date.now },
    status: { type: String, required: true },
    attempt: { type: Number, required: true },
    error: { type: String, default: null },
  },
  { _id: false },
);

// Every platform notification is stored before processing, so no lead is lost if processing fails.
const webhookEventSchema = new Schema(
  {
    provider: { type: String, required: true },
    externalId: { type: String, required: true },
    eventType: { type: String, enum: ['lead', 'message', 'generic'], default: 'lead' },
    connectorId: { type: Schema.Types.ObjectId, ref: 'Connector', default: null },
    formId: { type: String, default: null },
    payload: Schema.Types.Mixed,
    status: { type: String, enum: ['received', 'processed', 'failed'], default: 'received' },
    attempts: { type: Number, default: 0 },
    error: String,
    nextRetryAt: { type: Date, default: null },
    lastAttemptAt: { type: Date, default: null },
    deadLetter: { type: Boolean, default: false },
    awaitingFormDiscovery:{type:Boolean,default:false},
    processingToken:{type:String,default:null,select:false},
    processingUntil:{type:Date,default:null},
    alertedAt: { type: Date, default: null },
    logs: { type: [attemptLogSchema], default: [] },
    leadId: { type: Schema.Types.ObjectId, ref: 'Lead' },
    processedAt: Date,
  },
  { timestamps: true },
);

webhookEventSchema.index({ provider: 1, externalId: 1 }, { unique: true });
webhookEventSchema.index({ status: 1, updatedAt: 1 });
webhookEventSchema.index({ status: 1, deadLetter: 1, nextRetryAt: 1 });
webhookEventSchema.index({connectorId:1,status:1,deadLetter:1,nextRetryAt:1});

webhookEventSchema.set('toJSON', {
  transform: (_d, r) => {
    r.id = r._id.toString();
    delete r._id;
    delete r.__v;
    return r;
  },
});

export default mongoose.models.WebhookEvent ?? mongoose.model('WebhookEvent', webhookEventSchema);
