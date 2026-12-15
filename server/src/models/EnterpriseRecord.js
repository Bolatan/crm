import mongoose from 'mongoose';

export const ENTERPRISE_KINDS = [
  'estate',
  'property_unit',
  'invoice',
  'receipt',
  'refund',
  'contract',
  'commission',
  'legal_document',
  'development_project',
  'agro_investment',
  'procurement',
  'employee',
  'rental',
  'development_cost',
  'agro_payout',
  'procurement_payment',
  'attendance',
  'payroll_run',
  'rental_payment',
  'maintenance_request',
  'development_task',
  'development_progress',
  'agro_return',
  'support_ticket',
  'agro_site',
  'agro_activity',
  'procurement_vendor',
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
schema.index({ 'details.employeeId': 1, 'details.workDate': 1 }, {
  unique: true,
  partialFilterExpression: { kind: 'attendance', 'details.employeeId': { $type: 'objectId' }, 'details.workDate': { $type: 'string' } },
});
schema.index({ 'details.employeeId': 1, 'details.period': 1 }, {
  unique: true,
  partialFilterExpression: { kind: 'payroll_run', 'details.employeeId': { $type: 'objectId' }, 'details.period': { $type: 'string' } },
});
schema.index({ 'details.rentalId': 1, 'details.period': 1 }, {
  unique: true,
  partialFilterExpression: { kind: 'rental_payment', 'details.rentalId': { $type: 'objectId' }, 'details.period': { $type: 'string' } },
});
schema.index({ 'details.reference': 1 }, {
  unique: true,
  partialFilterExpression: { 'details.reference': { $type: 'string' } },
});
schema.index({ kind: 1, 'details.investmentId': 1 }, {
  unique: true,
  partialFilterExpression: { kind: 'agro_return', 'details.investmentId': { $type: 'objectId' } },
});
schema.index({ 'details.invoiceMatch.reference': 1 }, {
  unique: true,
  partialFilterExpression: { kind: 'procurement', 'details.invoiceMatch.reference': { $type: 'string' } },
});
schema.index({ 'details.taxIdNormalized': 1 }, {
  unique: true,
  partialFilterExpression: { kind: 'procurement_vendor', 'details.taxIdNormalized': { $type: 'string' } },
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
