import mongoose from 'mongoose';

const { Schema } = mongoose;

const schema = new Schema({
  receiptNumber: { type: String, required: true, unique: true },
  sale: { type: Schema.Types.ObjectId, ref: 'Sale', required: true, index: true },
  lead: { type: Schema.Types.ObjectId, ref: 'Lead', required: true, index: true },
  amountMinor: { type: Number, required: true, min: 1 },
  method: { type: String, enum: ['bank_transfer', 'cash', 'pos', 'cheque', 'online'], required: true },
  reference: { type: String, required: true, trim: true, maxlength: 120 },
  // Lower-case, space-free copy used to spot a bank reference that has been entered before.
  referenceKey: { type: String, required: true, index: true },
  receivedAt: { type: Date, required: true },
  allocations: [{
    seq: { type: Number, required: true },
    label: { type: String, required: true },
    amountMinor: { type: Number, required: true, min: 1 },
    _id: false,
  }],
  balanceAfterMinor: { type: Number, required: true, min: 0 },
  refundedMinor: { type: Number, default: 0, min: 0 },
  gatewayProvider: { type: String, enum: ['paystack','flutterwave',null], default: null },
  gatewayReference: { type: String, default: null, maxlength: 160 },
  duplicateConfirmed: { type: Boolean, default: false },
  recordedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

schema.index({ receivedAt: -1 });
schema.set('toJSON', { transform: (_doc, ret) => { ret.id = String(ret._id); delete ret._id; delete ret.__v; return ret; } });

export default mongoose.models.Payment ?? mongoose.model('Payment', schema);
