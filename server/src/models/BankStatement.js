import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  statementNumber: { type: String, required: true, unique: true },
  bankName: { type: String, required: true, trim: true, maxlength: 120 },
  accountLabel: { type: String, required: true, trim: true, maxlength: 80 },
  periodStart: { type: Date, required: true },
  periodEnd: { type: Date, required: true },
  status: { type: String, enum: ['imported','reconciled'], default: 'imported', index: true },
  lineCount: { type: Number, default: 0, min: 0 },
  matchedCount: { type: Number, default: 0, min: 0 },
  importedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  reconciledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  reconciledAt: { type: Date, default: null },
}, { timestamps: true });
schema.index({ periodStart: 1, periodEnd: 1 });
export default mongoose.models.BankStatement || mongoose.model('BankStatement', schema);
