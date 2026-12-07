import mongoose from 'mongoose';

const { Schema } = mongoose;

// Every platform notification is stored before processing, so no lead is lost if processing fails.
const webhookEventSchema = new Schema(
  {
    provider: { type: String, required: true },
    externalId: { type: String, required: true },
    payload: Schema.Types.Mixed,
    status: { type: String, enum: ['received', 'processed', 'failed'], default: 'received' },
    attempts: { type: Number, default: 0 },
    error: String,
    leadId: { type: Schema.Types.ObjectId, ref: 'Lead' },
    processedAt: Date,
  },
  { timestamps: true },
);

webhookEventSchema.index({ provider: 1, externalId: 1 }, { unique: true });
webhookEventSchema.index({ status: 1, updatedAt: 1 });

export default mongoose.models.WebhookEvent ?? mongoose.model('WebhookEvent', webhookEventSchema);
