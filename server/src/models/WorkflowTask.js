import mongoose from 'mongoose';
const { Schema } = mongoose;
const schema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: 200 },
  description: { type: String, default: '', maxlength: 2000 },
  lead: { type: Schema.Types.ObjectId, ref: 'Lead', default: null, index: true },
  opportunity: { type: Schema.Types.ObjectId, ref: 'Opportunity', default: null, index: true },
  assignedTo: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  dueAt: { type: Date, default: null },
  status: { type: String, enum: ['open','in_progress','completed','cancelled'], default: 'open', index: true },
  source: { type: String, default: 'automation' },
  workflow: { type: Schema.Types.ObjectId, ref: 'Workflow', default: null },
}, { timestamps: true });
schema.set('toJSON', { transform: (_doc, ret) => { ret.id = String(ret._id); delete ret._id; delete ret.__v; return ret; } });
export default mongoose.models.WorkflowTask ?? mongoose.model('WorkflowTask', schema);
