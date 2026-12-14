import mongoose from 'mongoose';

export const AUDIT_ACTIONS = [
  'created', 'status_changed', 'payment_recorded', 'portal_invite_created', 'reservation_extended', 'reservation_expired',
  'sale_created', 'sale_cancelled', 'sale_stage_changed', 'discount_decided', 'plan_created', 'plan_changed',
  'units_imported', 'price_change_requested', 'price_change_decided',
];

const schema = new mongoose.Schema({
  recordId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  kind: { type: String, required: true, maxlength: 40 },
  action: { type: String, enum: ['created', 'status_changed', 'payment_recorded', 'commission_paid', 'commission_clawed_back', 'legal_verified', 'legal_rejected', 'sale_cancelled', 'sale_transferred', 'refund_issued', 'portal_invite_created', 'reservation_extended', 'reservation_expired'], required: true },
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  statusFrom: { type: String, maxlength: 40, default: null },
  statusTo: { type: String, maxlength: 40, default: null },
  amountMinor: { type: Number, min: 0, default: null },
  reason: { type: String, maxlength: 500, default: null },
  expiresAt: { type: Date, default: null },
  // Old and new values of whatever changed (US-CCF-03).
  before: { type: mongoose.Schema.Types.Mixed, default: undefined },
  after: { type: mongoose.Schema.Types.Mixed, default: undefined },
}, { timestamps: { createdAt: true, updatedAt: false } });

schema.index({ createdAt: -1 });

// The log is append-only. These hooks make the application refuse every edit and delete, including
// from administrators. For a guarantee at database level, also give the application's database user
// insert and find rights only on this collection.
const refuse = () => { throw new Error('Audit entries are immutable and cannot be edited or deleted'); };
schema.pre(['updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany', 'findOneAndUpdate', 'findOneAndReplace', 'findOneAndDelete'], { document: false, query: true }, refuse);
schema.pre(['updateOne', 'deleteOne'], { document: true, query: false }, refuse);
schema.pre('save', function onlyInserts() { if (!this.isNew) refuse(); });

export default mongoose.models.EnterpriseAudit ?? mongoose.model('EnterpriseAudit', schema);
