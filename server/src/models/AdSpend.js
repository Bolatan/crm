import mongoose from 'mongoose';

const { Schema } = mongoose;
const schema = new Schema({
  platform: { type: String, required: true, trim: true, lowercase: true, maxlength: 40 },
  campaignId: { type: String, trim: true, maxlength: 200, default: null },
  campaignName: { type: String, required: true, trim: true, maxlength: 200 },
  adSetId: { type: String, trim: true, maxlength: 200, default: null },
  adSetName: { type: String, trim: true, maxlength: 200, default: null },
  adId: { type: String, trim: true, maxlength: 200, default: null },
  adName: { type: String, trim: true, maxlength: 200, default: null },
  date: { type: Date, required: true },
  amount: { type: Number, required: true, min: 0 },
  currency: { type: String, required: true, uppercase: true, minlength: 3, maxlength: 3, default: 'NGN' },
  origin: { type: String, enum: ['manual'], default: 'manual' },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

schema.index({ platform: 1, campaignName: 1, adSetName: 1, adName: 1, date: 1 }, { unique: true });
schema.index({ date: 1, platform: 1 });
schema.set('toJSON', {
  transform: (_doc, ret) => { ret.id = ret._id.toString(); delete ret._id; delete ret.__v; return ret; },
});

export default mongoose.models.AdSpend ?? mongoose.model('AdSpend', schema);
