import mongoose from 'mongoose';

const { Schema } = mongoose;
export const ROLES = ['admin', 'manager', 'rep'];
const savedViewSchema = new Schema({
  name: { type: String, required: true, maxlength: 80 },
  filters: { type: Schema.Types.Mixed, default: {} },
  createdAt: { type: Date, default: Date.now },
}, { _id: true });
const schema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 200 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ROLES, default: 'rep' },
  supervisorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  active: { type: Boolean, default: true },
  territories: [{ type: String, trim: true }],
  languages: [{ type: String, lowercase: true, trim: true }],
  campaigns: [{ type: String, trim: true }],
  forms: [{ type: String, trim: true }],
  available: { type: Boolean, default: true },
  maxOpenLeads: { type: Number, min: 1, default: 100 },
  workingHours: { type: Schema.Types.Mixed, default: null },
  savedLeadViews: { type: [savedViewSchema], default: [] },
}, { timestamps: true });
schema.set('toJSON', {
  transform: (_doc, ret) => {
    ret.id = ret._id.toString();
    delete ret._id;
    delete ret.__v;
    delete ret.passwordHash;
    return ret;
  },
});
export default mongoose.models.User ?? mongoose.model('User', schema);
