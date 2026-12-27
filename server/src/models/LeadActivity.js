import mongoose from 'mongoose';

const { Schema } = mongoose;
const schema = new Schema({
  lead: { type: Schema.Types.ObjectId, ref: 'Lead', required: true, index: true },
  actor: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  type: { type: String, required: true, maxlength: 80 },
  details: { type: Schema.Types.Mixed, default: {} },
}, { timestamps: { createdAt: 'created_at', updatedAt: false } });

schema.index({ lead: 1, created_at: -1 });
schema.index({ type: 1, created_at: -1, _id: -1 });
schema.set('toJSON', {
  transform: (_doc, ret) => { ret.id = ret._id.toString(); delete ret._id; delete ret.__v; return ret; },
});
export default mongoose.models.LeadActivity ?? mongoose.model('LeadActivity', schema);
