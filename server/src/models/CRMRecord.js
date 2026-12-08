import mongoose from 'mongoose';

const { Schema } = mongoose;
const schema = new Schema({
  kind: { type: String, enum: ['contact', 'account', 'opportunity'], required: true, index: true },
  sourceLead: { type: Schema.Types.ObjectId, ref: 'Lead', default: null, index: true },
  relatedLeads: [{ type: Schema.Types.ObjectId, ref: 'Lead' }],
  account: { type: Schema.Types.ObjectId, ref: 'CRMRecord', default: null },
  parentAccount: { type: Schema.Types.ObjectId, ref: 'CRMRecord', default: null },
  contactRelationships: [{ contact: { type: Schema.Types.ObjectId, ref: 'CRMRecord' }, label: { type: String, trim: true, maxlength: 80 } }],
  tags: [{ type: String, trim: true, lowercase: true, maxlength: 40 }],
  customFields: { type: Schema.Types.Mixed, default: {} },
  notes: { type: String, default: null, maxlength: 10000 },
  interactions: [{ kind: { type: String, enum: ['note', 'call', 'meeting', 'email', 'other'], default: 'note' }, subject: { type: String, trim: true, maxlength: 200 }, body: { type: String, maxlength: 5000 }, occurredAt: { type: Date, default: Date.now }, createdBy: { type: Schema.Types.ObjectId, ref: 'User' } }],
  tasks: [{ title: { type: String, required: true, trim: true, maxlength: 200 }, dueAt: Date, status: { type: String, enum: ['open', 'completed'], default: 'open' }, assignedTo: { type: Schema.Types.ObjectId, ref: 'User' }, createdAt: { type: Date, default: Date.now } }],
  files: [{ name: { type: String, required: true, trim: true, maxlength: 200 }, url: { type: String, required: true, maxlength: 2000 }, mimeType: { type: String, maxlength: 120 }, addedAt: { type: Date, default: Date.now }, addedBy: { type: Schema.Types.ObjectId, ref: 'User' } }],
  name: { type: String, required: true, trim: true },
  email: { type: String, lowercase: true, trim: true, default: null },
  phone: { type: String, trim: true, default: null },
  company: { type: String, trim: true, default: null },
  value: { type: Number, default: null },
  status: { type: String, default: 'open' },
  source: { type: String, default: null },
  campaign: { type: String, default: null },
  owner: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  sourceSnapshot: { type: Schema.Types.Mixed, default: {} },
}, { timestamps: true });
schema.index({ kind: 1, sourceLead: 1 }, { unique: true });
schema.set('toJSON', {
  transform: (_doc, ret) => { ret.id = ret._id.toString(); delete ret._id; delete ret.__v; return ret; },
});
export default mongoose.models.CRMRecord ?? mongoose.model('CRMRecord', schema);
