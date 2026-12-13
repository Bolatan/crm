import mongoose from 'mongoose';

export const ENTERPRISE_KINDS = [
  'estate',
  'property_unit',
  'invoice',
  'receipt',
  'contract',
  'commission',
  'legal_document',
  'development_project',
  'agro_investment',
  'procurement',
  'employee',
  'rental',
];

const schema = new mongoose.Schema({
  kind: { type: String, enum: ENTERPRISE_KINDS, required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 200 },
  status: { type: String, required: true, trim: true, maxlength: 40 },
  currency: { type: String, enum: ['NGN'], default: 'NGN', immutable: true },
  amountMinor: { type: Number, min: 0, default: 0 },
  paidMinor: { type: Number, min: 0, default: 0 },
  dueAt: { type: Date, default: null },
  details: { type: mongoose.Schema.Types.Mixed, default: {} },
  linkedLead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', default: null },
  linkedOpportunity: { type: mongoose.Schema.Types.ObjectId, ref: 'Opportunity', default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true, minimize: false });

schema.index({ kind: 1, status: 1, createdAt: -1 });
schema.index({ 'details.estateName': 1, 'details.unitNumber': 1 }, {
  unique: true,
  partialFilterExpression: { kind: 'property_unit', 'details.estateName': { $type: 'string' }, 'details.unitNumber': { $type: 'string' } },
});
schema.index({ kind: 1, 'details.invoiceNumber': 1 }, {
  unique: true,
  partialFilterExpression: { kind: 'invoice', 'details.invoiceNumber': { $type: 'string' } },
});
schema.index({ kind: 1, 'details.reference': 1 }, {
  unique: true,
  partialFilterExpression: { kind: 'receipt', 'details.reference': { $type: 'string' } },
});

schema.set('toJSON', {
  transform: (_doc, ret) => {
    ret.id = String(ret._id);
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

export default mongoose.models.EnterpriseRecord ?? mongoose.model('EnterpriseRecord', schema);
