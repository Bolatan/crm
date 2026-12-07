import mongoose from 'mongoose';

const { Schema } = mongoose;
const schema = new Schema({
  kind: { type: String, enum: ['contact', 'account', 'opportunity'], required: true, index: true },
  sourceLead: { type: Schema.Types.ObjectId, ref: 'Lead', required: true, index: true },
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
