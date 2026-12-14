import mongoose from 'mongoose';

const { Schema } = mongoose;

// A requested change to a plot's list price. It takes effect only once approved, and every
// decided change stays here as the price history (US-PRP-05).
const schema = new Schema({
  unit: { type: Schema.Types.ObjectId, ref: 'EnterpriseRecord', required: true },
  unitLabel: { type: String, required: true, maxlength: 200 },
  oldPriceMinor: { type: Number, required: true, min: 1 },
  newPriceMinor: { type: Number, required: true, min: 1 },
  reason: { type: String, required: true, trim: true, minlength: 5, maxlength: 500 },
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
  requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  decidedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  decidedAt: { type: Date, default: null },
  decisionNote: { type: String, maxlength: 500, default: null },
}, { timestamps: true });

schema.index({ unit: 1 }, { unique: true, partialFilterExpression: { status: 'pending' } });
schema.index({ status: 1, createdAt: -1 });
schema.set('toJSON', { transform: (_doc, ret) => { ret.id = String(ret._id); delete ret._id; delete ret.__v; return ret; } });

export default mongoose.models.PriceChange ?? mongoose.model('PriceChange', schema);
