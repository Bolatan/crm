import mongoose from 'mongoose';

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
}, { timestamps: { createdAt: true, updatedAt: false } });

schema.index({ createdAt: -1 });

export default mongoose.models.EnterpriseAudit ?? mongoose.model('EnterpriseAudit', schema);
