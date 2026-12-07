import mongoose from 'mongoose';

const { Schema } = mongoose;
export const ROLES = ['admin', 'manager', 'rep'];

const schema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 200 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, default: 'rep' },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);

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
