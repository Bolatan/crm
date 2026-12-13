import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', required: true, unique: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
  passwordHash: { type: String, required: true, select: false },
  active: { type: Boolean, default: true },
  failedLoginCount: { type: Number, default: 0, min: 0 },
  lockedUntil: { type: Date, default: null },
}, { timestamps: true });

export default mongoose.models.PortalAccount ?? mongoose.model('PortalAccount', schema);
