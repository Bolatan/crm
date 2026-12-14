import mongoose from 'mongoose';

const { Schema } = mongoose;
const schema = new Schema({
  content: { type: String, required: true, trim: true, maxlength: 3000 },
  mediaUrl: { type: String, default: null },
  mediaType: { type: String, enum: ['none', 'image', 'video'], default: 'none' },
  platforms: [{ type: String, enum: ['facebook', 'instagram', 'linkedin', 'tiktok', 'whatsapp'] }],
  targets: { type: Schema.Types.Mixed, default: {} },
  whatsapp: { type: Schema.Types.Mixed, default: {} },
  scheduledAt: { type: Date, default: null },
  status: { type: String, enum: ['draft', 'scheduled', 'publishing', 'published', 'partial', 'failed', 'cancelled'], default: 'draft' },
  results: { type: [Schema.Types.Mixed], default: [] },
  attempts: { type: Number, default: 0 },
  lastError: { type: String, default: null },
  nextRetryAt: { type: Date, default: null },
  publishedAt: { type: Date, default: null },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });
schema.index({ status: 1, scheduledAt: 1, nextRetryAt: 1 });
schema.set('toJSON', { transform: (_doc, ret) => { ret.id = String(ret._id); delete ret._id; delete ret.__v; return ret; } });
export default mongoose.models.MarketingPost ?? mongoose.model('MarketingPost', schema);
