import mongoose from 'mongoose';
import { SALE_STAGES } from '../services/salesFinance.js';

const { Schema } = mongoose;

const installmentSchema = new Schema({
  seq: { type: Number, required: true, min: 1 },
  kind: { type: String, enum: ['full', 'deposit', 'installment'], required: true },
  label: { type: String, required: true, maxlength: 80 },
  dueDate: { type: Date, required: true },
  amountMinor: { type: Number, required: true, min: 1 },
  paidMinor: { type: Number, default: 0, min: 0 },
  status: { type: String, enum: ['pending', 'partial', 'paid'], default: 'pending' },
  paidAt: { type: Date, default: null },
  reminders: {
    upcomingAt: { type: Date, default: undefined },
    overdueAt: { type: Date, default: undefined },
    escalatedAt: { type: Date, default: undefined },
  },
}, { _id: false });

const schema = new Schema({
  saleNumber: { type: String, required: true, unique: true },
  // The unit and customer are linked by id; the name and plot label are copied so a sale reads
  // the same even if the CRM record or the plot is later edited.
  unit: { type: Schema.Types.ObjectId, ref: 'EnterpriseRecord', required: true },
  unitLabel: { type: String, required: true, maxlength: 200 },
  estateName: { type: String, default: null, maxlength: 160 },
  lead: { type: Schema.Types.ObjectId, ref: 'Lead', required: true },
  opportunity: { type: Schema.Types.ObjectId, ref: 'Opportunity', default: null },
  agent: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  customerName: { type: String, required: true, maxlength: 200 },
  customerEmail: { type: String, default: null },
  customerPhone: { type: String, default: null },
  // The price agreed at sale time. Later price-list changes never alter it (US-PRP-05).
  listPriceMinor: { type: Number, required: true, min: 1 },
  discountMinor: { type: Number, default: 0, min: 0 },
  netPriceMinor: { type: Number, required: true, min: 1 },
  discount: {
    status: { type: String, enum: ['none', 'applied', 'pending', 'approved', 'rejected'], default: 'none' },
    requestedMinor: { type: Number, default: 0, min: 0 },
    bps: { type: Number, default: 0, min: 0 },
    requiredRole: { type: String, enum: ['manager', 'admin', null], default: null },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    decidedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    decidedAt: { type: Date, default: null },
    note: { type: String, maxlength: 500, default: null },
  },
  planType: { type: String, enum: ['outright', 'installment', null], default: null },
  installments: { type: [installmentSchema], default: [] },
  paidMinor: { type: Number, default: 0, min: 0 },
  stage: { type: String, enum: SALE_STAGES, default: 'reserved' },
  stageHistory: [{
    stage: { type: String, enum: SALE_STAGES, required: true },
    at: { type: Date, default: Date.now },
    by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    note: { type: String, maxlength: 500, default: null },
    auto: { type: Boolean, default: false },
    _id: false,
  }],
  status: { type: String, enum: ['active', 'cancelled'], default: 'active' },
  cancelledAt: { type: Date, default: null },
  cancelReason: { type: String, maxlength: 500, default: null },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true, optimisticConcurrency: true });

// A plot can have only one live sale: the database itself refuses a second one (BO-1).
schema.index({ unit: 1 }, { unique: true, partialFilterExpression: { status: 'active' } });
schema.index({ lead: 1, status: 1 });
schema.index({ agent: 1, createdAt: -1 });
schema.index({ opportunity: 1 });
schema.index({ status: 1, 'installments.dueDate': 1 });

schema.virtual('balanceMinor').get(function balance() { return this.netPriceMinor - this.paidMinor; });
schema.set('toJSON', {
  virtuals: true,
  transform: (_doc, ret) => { ret.id = String(ret._id); delete ret._id; delete ret.__v; return ret; },
});

export default mongoose.models.Sale ?? mongoose.model('Sale', schema);
