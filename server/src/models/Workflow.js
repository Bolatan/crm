import mongoose from 'mongoose';

const { Schema } = mongoose;
const conditionSchema = new Schema({
  field: { type: String, required: true, maxlength: 100 },
  operator: { type: String, enum: ['equals','not_equals','contains','not_contains','greater_than','less_than','exists','not_exists'], default: 'equals' },
  value: { type: Schema.Types.Mixed, default: null },
}, { _id: false });
const actionSchema = new Schema({
  type: { type: String, enum: ['assign','message','create_task','update_field','webhook','nurture_sequence'], required: true },
  config: { type: Schema.Types.Mixed, default: {} },
}, { _id: true });
const schema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, default: '', maxlength: 1000 },
  trigger: {
    type: { type: String, enum: ['lead_created','field_changed','stage_changed','inactivity'], required: true },
    field: { type: String, default: null },
    minutes: { type: Number, min: 1, max: 525600, default: null },
  },
  conditions: { type: [conditionSchema], default: [] },
  actions: { type: [actionSchema], default: [] },
  active: { type: Boolean, default: true, index: true },
  version: { type: Number, default: 1, min: 1 },
  versionHistory: [{ version: Number, snapshot: Schema.Types.Mixed, changedBy: { type: Schema.Types.ObjectId, ref: 'User' }, changedAt: { type: Date, default: Date.now } }],
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  lastRunAt: { type: Date, default: null },
}, { timestamps: true });
schema.index({ active: 1, 'trigger.type': 1 });
schema.set('toJSON', { transform: (_doc, ret) => { ret.id = String(ret._id); delete ret._id; delete ret.__v; return ret; } });
export default mongoose.models.Workflow ?? mongoose.model('Workflow', schema);
