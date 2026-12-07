import mongoose from 'mongoose';

const { Schema } = mongoose;

export const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'won', 'lost'];
export const LEAD_SOURCES = [
  'facebook',
  'instagram',
  'tiktok',
  'google',
  'website',
  'manual',
  'linkedin',
  'whatsapp',
  'messenger',
  'x',
  'snapchat',
  'pinterest',
  'generic',
];

const schema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 200 },
    email: { type: String, lowercase: true, trim: true, default: null },
    phone: { type: String, trim: true, default: null },
    company: { type: String, trim: true, default: null },
    answers: Schema.Types.Mixed,
    custom_fields: Schema.Types.Mixed,
    message: { type: String, default: null },
    source: { type: String, enum: LEAD_SOURCES, default: 'manual' },
    campaign: { type: String, default: null },
    status: { type: String, enum: LEAD_STATUSES, default: 'new' },
    value: { type: Number, min: 0, default: null },
    notes: { type: String, default: null },

    // Attribution & source details (FR-SC-04)
    platform: { type: String, default: null },
    platform_lead_id: { type: String, default: null },
    page_id: { type: String, default: null },
    page_name: { type: String, default: null },
    form_id: { type: String, default: null },
    form_name: { type: String, default: null },
    campaign_id: { type: String, default: null },
    adset_id: { type: String, default: null },
    ad_set: { type: String, default: null },
    ad_id: { type: String, default: null },
    ad_name: { type: String, default: null },
    utm_source: { type: String, default: null },
    utm_medium: { type: String, default: null },
    utm_campaign: { type: String, default: null },
    utm_content: { type: String, default: null },
    utm_term: { type: String, default: null },
    fbclid: { type: String, default: null },
    gclid: { type: String, default: null },
    ttclid: { type: String, default: null },
    li_fat_id: { type: String, default: null },
    click_id: { type: String, default: null },
    submission_time: { type: Date, default: null },

    // Consent & deduplication
    consent_marketing: { type: Boolean, default: false },
    consent_email: { type: Boolean, default: false },
    consent_sms: { type: Boolean, default: false },
    consent_whatsapp: { type: Boolean, default: false },
    consent_phone: { type: Boolean, default: false },
    consent_text: String,
    consent_policy_url: String,
    consent_form_version: String,
    consent_captured_at: Date,
    consent_source: String,
    is_duplicate: { type: Boolean, default: false },
    duplicate_of: { type: Schema.Types.ObjectId, ref: 'Lead', default: null },
    normalised_email: String,
    normalised_phone: String,

    // SLA & ingestion metadata
    first_contacted_at: Date,
    sla_breached: { type: Boolean, default: false },
    ingestion_status: { type: String, default: 'succeeded' },
    ingestion_error: String,
    raw_payload: { type: Schema.Types.Mixed, select: false },
    source_meta: Schema.Types.Mixed,

    // Linked conversations (FR-SC-10)
    primary_conversation_id: { type: Schema.Types.ObjectId, ref: 'Conversation', default: null },
    conversation_ids: [{ type: Schema.Types.ObjectId, ref: 'Conversation' }],
  },
  { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } },
);

schema.index(
  { platform: 1, platform_lead_id: 1 },
  { unique: true, partialFilterExpression: { platform_lead_id: { $type: 'string' } } },
);
schema.index({ email: 1 });
schema.index({ phone: 1 });
schema.index({ normalised_email: 1 });
schema.index({ normalised_phone: 1 });
schema.index({ status: 1, created_at: -1 });

schema.set('toJSON', {
  transform: (_d, r) => {
    r.id = r._id.toString();
    delete r._id;
    delete r.__v;
    delete r.raw_payload;
    return r;
  },
});

export default mongoose.models.Lead ?? mongoose.model('Lead', schema);
