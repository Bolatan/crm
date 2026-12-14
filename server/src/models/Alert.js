import mongoose from 'mongoose';

const { Schema } = mongoose;
export const ALERT_TYPES = [
  'ingestion_failed', 'ingestion_dead_letter', 'token_expiring', 'token_expired',
  'permission_revoked', 'webhook_unhealthy', 'lead_assigned', 'lead_sla_breached', 'reservation_expired', 'payment_overdue',
];
const alertSchema = new Schema({
  type: { type: String, enum: ALERT_TYPES, required: true },
  severity: { type: String, enum: ['info', 'warning', 'critical'], default: 'warning' },
  provider: { type: String, default: null },
  connectorId: { type: Schema.Types.ObjectId, ref: 'Connector', default: null },
  eventId: { type: Schema.Types.ObjectId, ref: 'WebhookEvent', default: null },
  userId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  leadId: { type: Schema.Types.ObjectId, ref: 'Lead', default: null },
  title: { type: String, required: true, maxlength: 200 },
  message: { type: String, required: true, maxlength: 2000 },
  actionUrl: { type: String, default: null },
  acknowledged: { type: Boolean, default: false },
  acknowledgedAt: { type: Date, default: null },
  acknowledgedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });
alertSchema.index({ acknowledged: 1, createdAt: -1 });
alertSchema.index({ connectorId: 1, type: 1, acknowledged: 1 });
alertSchema.index({ userId: 1, acknowledged: 1, createdAt: -1 });
alertSchema.set('toJSON', {
  transform: (_d, r) => { r.id = r._id.toString(); delete r._id; delete r.__v; return r; },
});
export default mongoose.models.Alert ?? mongoose.model('Alert', alertSchema);
