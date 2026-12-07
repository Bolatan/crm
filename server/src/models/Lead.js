import mongoose from 'mongoose';

const { Schema } = mongoose;

export const LEAD_STATUSES = [
  'new',
  'contacted',
  'qualified',
  'nurturing',
  'disqualified',
  'converted',
];

const sourceSchema = new Schema(
  {
    provider: { type: String, default: 'manual' }, // manual | meta | linkedin | tiktok | web
    platform: String, // facebook | instagram | ...
    platformLeadId: String,
    pageId: String,
    formId: String,
    campaignId: String,
    campaignName: String,
    adsetId: String,
    adsetName: String,
    adId: String,
    adName: String,
    submittedAt: Date,
  },
  { _id: false },
);

const leadSchema = new Schema(
  {
    name: { type: String, trim: true, maxlength: 200 },
    email: { type: String, trim: true, lowercase: true, maxlength: 320 },
    phone: { type: String, trim: true, maxlength: 40 },
    company: { type: String, trim: true, maxlength: 200 },
    status: { type: String, enum: LEAD_STATUSES, default: 'new' },
    owner: { type: String, trim: true, maxlength: 100 },
    notes: { type: String, maxlength: 5000 },
    answers: Schema.Types.Mixed, // raw form answers keyed by question name
    source: { type: sourceSchema, default: () => ({}) },
    duplicateOf: { type: Schema.Types.ObjectId, ref: 'Lead' },
  },
  { timestamps: true },
);

// A platform lead can only be stored once, so webhook retries never create duplicates.
leadSchema.index(
  { 'source.provider': 1, 'source.platformLeadId': 1 },
  { unique: true, partialFilterExpression: { 'source.platformLeadId': { $type: 'string' } } },
);
leadSchema.index({ email: 1 });
leadSchema.index({ phone: 1 });
leadSchema.index({ status: 1, createdAt: -1 });

leadSchema.set('toJSON', {
  transform: (_doc, ret) => {
    ret.id = ret._id.toString();
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

export default mongoose.models.Lead ?? mongoose.model('Lead', leadSchema);
