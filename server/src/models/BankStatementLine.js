import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  statement: { type: mongoose.Schema.Types.ObjectId, ref: 'BankStatement', required: true, index: true },
  lineNumber: { type: Number, required: true, min: 1 },
  transactionDate: { type: Date, required: true, index: true },
  direction: { type: String, enum: ['credit','debit'], required: true },
  amountMinor: { type: Number, required: true, min: 1 },
  reference: { type: String, trim: true, maxlength: 160, default: '' },
  referenceKey: { type: String, trim: true, lowercase: true, index: true, default: '' },
  description: { type: String, trim: true, maxlength: 500, default: '' },
  status: { type: String, enum: ['unmatched','matched','ignored'], default: 'unmatched', index: true },
  matchedPayment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', default: null },
  matchedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  matchedAt: { type: Date, default: null },
  ignoreReason: { type: String, trim: true, maxlength: 500, default: null },
}, { timestamps: true });
schema.index({ statement: 1, lineNumber: 1 }, { unique: true });
schema.index({ matchedPayment: 1 }, { unique: true, partialFilterExpression: { matchedPayment: { $type: 'objectId' } } });
export default mongoose.models.BankStatementLine || mongoose.model('BankStatementLine', schema);
