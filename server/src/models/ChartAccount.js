import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  code: { type: String, required: true, trim: true, uppercase: true, maxlength: 20 },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  type: { type: String, enum: ['asset', 'liability', 'equity', 'income', 'expense'], required: true },
  description: { type: String, trim: true, maxlength: 500, default: '' },
  active: { type: Boolean, default: true },
  system: { type: Boolean, default: false },
  isCashAccount: { type: Boolean, default: false },
  cashFlowCategory: { type: String, enum: ['operating','investing','financing'], default: 'operating' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });
schema.index({ code: 1 }, { unique: true });
schema.index({ type: 1, active: 1 });
export default mongoose.models.ChartAccount || mongoose.model('ChartAccount', schema);
