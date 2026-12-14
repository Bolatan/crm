import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  year: { type: Number, required: true, min: 2000, max: 2200 },
  month: { type: Number, required: true, min: 1, max: 12 },
  status: { type: String, enum: ['open','closed'], default: 'open' },
  closedAt: Date, closedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  reopenedAt: Date, reopenedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });
schema.index({ year: 1, month: 1 }, { unique: true });
export default mongoose.models.AccountingPeriod || mongoose.model('AccountingPeriod', schema);
