import mongoose from 'mongoose';
const { Schema } = mongoose;
const schema = new Schema({
  workflow: { type: Schema.Types.ObjectId, ref: 'Workflow', required: true, index: true },
  workflowName: { type: String, default: '' },
  version: { type: Number, required: true },
  lead: { type: Schema.Types.ObjectId, ref: 'Lead', default: null, index: true },
  opportunity: { type: Schema.Types.ObjectId, ref: 'Opportunity', default: null, index: true },
  trigger: { type: String, required: true },
  status: { type: String, enum: ['running','succeeded','failed','skipped'], default: 'running', index: true },
  steps: [{ action: String, status: String, message: String, completedAt: Date }],
  error: { type: String, default: null },
  startedAt: { type: Date, default: Date.now },
  finishedAt: { type: Date, default: null },
  durationMs: { type: Number, default: null },
}, { timestamps: true });
schema.index({ status: 1, createdAt: -1 });
schema.set('toJSON', { transform: (_doc, ret) => { ret.id = String(ret._id); delete ret._id; delete ret.__v; return ret; } });
export default mongoose.models.WorkflowRun ?? mongoose.model('WorkflowRun', schema);
