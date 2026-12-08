import mongoose from 'mongoose';
const { Schema } = mongoose;
const schema = new Schema({
  workflow: { type: Schema.Types.ObjectId, ref: 'Workflow', required: true },
  lead: { type: Schema.Types.ObjectId, ref: 'Lead', required: true, index: true },
  steps: [{ channel: { type: String, enum: ['email','sms','whatsapp'], required: true }, subject: String, body: { type: String, required: true }, waitHours: { type: Number, min: 0, max: 8760, default: 24 } }],
  currentStep: { type: Number, default: 0 },
  initialStatus: { type: String, default: null },
  status: { type: String, enum: ['active','completed','stopped','failed'], default: 'active', index: true },
  startedAt: { type: Date, default: Date.now },
  nextStepAt: { type: Date, default: Date.now, index: true },
  stoppedReason: { type: String, default: null },
  lastError: { type: String, default: null },
}, { timestamps: true });
schema.index({ status: 1, nextStepAt: 1 });
export default mongoose.models.NurtureEnrollment ?? mongoose.model('NurtureEnrollment', schema);
