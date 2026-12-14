import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  groupId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  sourceKey: { type: String, trim: true, maxlength: 180, default: null },
  sourceRecordId: { type: mongoose.Schema.Types.ObjectId, default: null, index: true },
  sourceKind: { type: String, trim: true, maxlength: 40, default: 'journal' },
  account: { type: String, trim: true, minlength: 2, maxlength: 100, required: true },
  debitMinor: { type: Number, min: 0, required: true },
  creditMinor: { type: Number, min: 0, required: true },
  currency: { type: String, enum: ['NGN'], default: 'NGN', immutable: true },
  reference: { type: String, trim: true, minlength: 3, maxlength: 120, required: true },
  description: { type: String, trim: true, minlength: 3, maxlength: 500, required: true },
  effectiveAt: { type: Date, required: true },
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: { createdAt: true, updatedAt: false } });

schema.index({ sourceKey: 1, account: 1 }, { unique: true, partialFilterExpression: { sourceKey: { $type: 'string' } } });
schema.index({ effectiveAt: -1, createdAt: -1 });

const refuse = () => { throw new Error('Ledger entries are immutable; post a correcting journal instead'); };
schema.pre(['updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany', 'findOneAndUpdate', 'findOneAndReplace', 'findOneAndDelete'], { document: false, query: true }, refuse);
schema.pre(['updateOne', 'deleteOne'], { document: true, query: false }, refuse);
schema.pre('save', function onlyInserts() { if (!this.isNew) refuse(); });
schema.pre('validate', function balancedLine() {
  if (this.debitMinor > 0 && this.creditMinor > 0) this.invalidate('debitMinor', 'A ledger line cannot debit and credit at the same time');
  if (this.debitMinor === 0 && this.creditMinor === 0) this.invalidate('debitMinor', 'A ledger line must have a debit or a credit');
});

export default mongoose.models.EnterpriseLedger ?? mongoose.model('EnterpriseLedger', schema);
