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
  'block', 'due_diligence', 'title_document', 'client', 'company', 'oik_opportunity', 'referral', 'inspection',
  'subscription', 'payment_plan', 'purchase_receipt', 'allocation', 'client_document', 'resale', 'tenancy',
  'maintenance', 'ticket', 'marketing_item', 'privacy_request', 'referral_commission', 'export_request', 'document_template',
];

const schema = new mongoose.Schema({
  deletedAt: { type: Date, default: null },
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
schema.index({ 'details.reference': 1 }, {
  unique: true,
  partialFilterExpression: { 'details.reference': { $type: 'string' } },
});

// Identity uniqueness applies to all client records, including archived ones.
schema.index({'details.email':1},{unique:true,partialFilterExpression:{kind:'client','details.email':{$type:'string'}}});
schema.index({'details.phone':1},{unique:true,partialFilterExpression:{kind:'client','details.phone':{$type:'string'}}});
schema.index({'details.code':1},{unique:true,partialFilterExpression:{kind:'estate','details.code':{$type:'string'}}});
schema.index({'details.estateId':1,'details.unitNumber':1},{unique:true,partialFilterExpression:{kind:'property_unit','details.estateId':{$type:'string'},'details.unitNumber':{$type:'string'}}});

schema.index({'details.bankAccountId':1,'details.bankReference':1},{unique:true,partialFilterExpression:{kind:'purchase_receipt','details.bankAccountId':{$type:'string'},'details.bankReference':{$type:'string'}}});
schema.index({'details.leadId':1},{unique:true,partialFilterExpression:{kind:'client','details.leadId':{$type:'string'}}});
schema.index({'details.receiptId':1},{unique:true,partialFilterExpression:{kind:'referral_commission','details.receiptId':{$type:'string'}}});
schema.index({'details.deskTicketId':1},{unique:true,partialFilterExpression:{kind:'ticket','details.deskTicketId':{$type:'string'}}});
schema.index({title:1,'details.templateKind':1,'details.version':1},{unique:true,partialFilterExpression:{kind:'document_template','details.version':{$type:'string'}}});
schema.set('toJSON', {
  transform: (_doc, ret) => {
    ret.id = String(ret._id);
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

export default mongoose.models.EnterpriseRecord ?? mongoose.model('EnterpriseRecord', schema);
