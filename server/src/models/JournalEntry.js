import mongoose from 'mongoose';
const lineSchema = new mongoose.Schema({
  account: { type: mongoose.Schema.Types.ObjectId, ref: 'ChartAccount', required: true },
  accountCode: { type: String, required: true }, accountName: { type: String, required: true },
  accountType: { type: String, enum: ['asset','liability','equity','income','expense'], required: true },
  isCashAccount: { type: Boolean, default: false },
  cashFlowCategory: { type: String, enum: ['operating','investing','financing'], default: 'operating' },
  debitMinor: { type: Number, min: 0, default: 0 }, creditMinor: { type: Number, min: 0, default: 0 },
  description: { type: String, maxlength: 240, default: '' },
  taxType: { type: String, enum: ['none', 'vat', 'withholding'], default: 'none' },
  taxRateBasisPoints: { type: Number, min: 0, max: 10000, default: 0 },
}, { _id: false });
const schema = new mongoose.Schema({
  journalNumber: { type: String, required: true, unique: true }, date: { type: Date, required: true, index: true },
  memo: { type: String, required: true, trim: true, maxlength: 500 },
  sourceType: { type: String, enum: ['manual','sale','payment','refund','commission','procurement','payroll','rental','gateway','opening_balance'], default: 'manual' },
  sourceId: { type: String, default: null, index: true }, lines: { type: [lineSchema], validate: v => v.length >= 2 },
  debitTotalMinor: { type: Number, required: true, min: 1 }, creditTotalMinor: { type: Number, required: true, min: 1 },
  status: { type: String, enum: ['posted','reversed'], default: 'posted', index: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });
schema.index({ date: 1, status: 1 });
export default mongoose.models.JournalEntry || mongoose.model('JournalEntry', schema);
