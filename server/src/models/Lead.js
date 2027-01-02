import mongoose from 'mongoose';
import {captureSortDate} from '../oik/cpuReadRules.js';

const { Schema } = mongoose;

export const LEAD_STATUSES = [
  'new', 'contacted', 'qualified', 'nurturing', 'disqualified', 'converted',
  // Retain legacy values so existing records and clients remain compatible.
  'won', 'lost',
];
export const LEAD_SOURCES = [
  'facebook', 'instagram', 'tiktok', 'google', 'website', 'manual', 'linkedin',
  'whatsapp', 'messenger', 'x', 'snapchat', 'pinterest', 'generic',
];

const schema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 200 },
    email: { type: String, lowercase: true, trim: true, default: null },
    phone: { type: String, trim: true, default: null },
    company: { type: String, trim: true, default: null },
    country: { type: String, trim: true, uppercase: true, default: 'NG' },
    language: { type: String, trim: true, lowercase: true, default: null },
    territory: { type: String, trim: true, default: null },
    answers: Schema.Types.Mixed,
    custom_fields: Schema.Types.Mixed,
    message: { type: String, default: null },
    source: { type: String, enum: LEAD_SOURCES, default: 'manual' },
    campaign: { type: String, default: null },
    status: { type: String, enum: LEAD_STATUSES, default: 'new' },
    value: { type: Number, min: 0, default: null },
    notes: { type: String, default: null },
    owner: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    assigned_at: { type: Date, default: null },
    assignment_notice_revision: { type: String, default: null },
    assignment_method: { type: String, default: null },
    assignment_queue: { type: String, default: 'unassigned' },
    lead_followup_notice: {owner:String,dueAt:String,action:String,revision:String},
    tags: [{ type: String, trim: true, lowercase: true }],
    score: { type: Number, min: 0, max: 100, default: 0 },
    score_breakdown: { type: Schema.Types.Mixed, default: {} },
    disqualified_reason: { type: String, default: null },
    converted_at: { type: Date, default: null },
    conversion: { type: Schema.Types.Mixed, default: null },

    // Attribution & source details.
    first_touch: { type: Schema.Types.Mixed, default: null },
    last_touch: { type: Schema.Types.Mixed, default: null },
    touch_history: { type: [Schema.Types.Mixed], default: [] },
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
    capture_sort_at: { type: Date },

    // Consent, duplicate management and normalized identity.
    consent_basis: {type:String, enum:['consent','contract','legal_obligation','legitimate_interest','vital_interest','public_interest']},
    consent_date: Date,
    deletedAt: {type:Date,default:null},
    referralAgent: {type:Schema.Types.ObjectId,ref:'User'},
    consent_marketing: { type: Boolean, default: false },
    consent_email: { type: Boolean, default: false },
    emailMarketingConsent: { email:String, evidence:String, consentedAt:Date, recordedAt:Date, recordedBy:Schema.Types.ObjectId },
    consent_sms: { type: Boolean, default: false },
    consent_whatsapp: { type: Boolean, default: false },
    consent_phone: { type: Boolean, default: false },
    consent_text: String,
    consent_evidence_file: {type:Schema.Types.ObjectId,ref:'OikFile'},
    consent_evidence_file_name: String,
    consent_policy_url: String,
    consent_form_version: String,
    consent_captured_at: Date,
    consent_source: String,
    is_duplicate: { type: Boolean, default: false },
    duplicate_of: { type: Schema.Types.ObjectId, ref: 'Lead', default: null },
    duplicate_resolution: { type: String, enum: ['pending', 'linked', 'merged', 'dismissed', null], default: null },
    normalised_email: String,
    normalised_phone: String,
    validation_flags: [{ type: String }],

    // First-response SLA.
    first_contacted_at: Date,
    first_response_at: Date,
    sla_due_at: Date,
    sla_breached: { type: Boolean, default: false },
    sla_escalated_at: Date,
    ingestion_status: { type: String, default: 'succeeded' },
    ingestion_error: String,
    raw_payload: { type: Schema.Types.Mixed, select: false },
    source_meta: Schema.Types.Mixed,

    primary_conversation_id: { type: Schema.Types.ObjectId, ref: 'Conversation', default: null },
    conversation_ids: [{ type: Schema.Types.ObjectId, ref: 'Conversation' }],
  },
  { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } },
);

schema.index({ platform: 1, platform_lead_id: 1 }, {
  unique: true,
  partialFilterExpression: { platform_lead_id: { $type: 'string' } },
});
schema.index({ deletedAt: 1, capture_sort_at: -1, _id: -1 });
schema.index({ owner: 1, deletedAt: 1, capture_sort_at: -1, _id: -1 });
schema.index({ capture_sort_at: 1, _id: 1 });
schema.index({ referralAgent: 1, deletedAt: 1, capture_sort_at: -1, _id: -1 });
schema.index({ email: 1 });
schema.index({ phone: 1 });
schema.index({ normalised_email: 1 });
schema.index({ normalised_phone: 1 });
schema.index({ status: 1, created_at: -1 });
schema.index({ owner: 1, status: 1, created_at: -1 });
schema.index({ owner: 1, 'custom_fields.nextActionDate': 1 });
schema.index({ name: 1, company: 1 });
schema.index({ sla_due_at: 1, first_response_at: 1, sla_breached: 1 });

schema.pre('save', function captureAutomationChanges() {
  if (this.isNew || this.isModified('submission_time') || !this.capture_sort_at) {
    this.capture_sort_at = captureSortDate(this.submission_time, this.created_at || (this.isNew ? new Date() : null));
  }
  const attributionFields = [
    'source', 'platform', 'campaign', 'campaign_id', 'adset_id', 'ad_set', 'ad_id', 'ad_name',
    'form_id', 'form_name', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
  ];
  const hasAttributionChange = attributionFields.some((field) => this.isModified(field));
  if (this.isNew || hasAttributionChange) {
    const touch = {
      source: this.platform || this.source || null,
      platform: this.platform || null,
      campaign: this.campaign || this.campaign_id || this.utm_campaign || null,
      campaign_id: this.campaign_id || null,
      adset_id: this.adset_id || null,
      ad_set: this.ad_set || null,
      ad_id: this.ad_id || null,
      ad_name: this.ad_name || null,
      form_id: this.form_id || null,
      form_name: this.form_name || null,
      utm_source: this.utm_source || null,
      utm_medium: this.utm_medium || null,
      utm_campaign: this.utm_campaign || null,
      utm_content: this.utm_content || null,
      utm_term: this.utm_term || null,
      captured_at: new Date(),
    };
    if (this.isNew || !this.first_touch) this.first_touch = touch;
    this.last_touch = touch;
    this.touch_history = [...(this.touch_history || []), touch].slice(-50);
  }
  if (this.$locals.skipAutomation) return;
  this.$locals.automationEvent = {
    created: this.isNew,
    changedFields: [...new Set([...this.modifiedPaths(), ...(this.$locals.automationChangedFields || [])])].filter(field=>field!=='capture_sort_at'),
    previousStatus: this.isNew ? null : this.$locals.previousStatus,
  };
  delete this.$locals.automationChangedFields;
});
schema.post('save', async function dispatchAutomation(doc) {
  const event = doc.$locals.automationEvent;
  delete doc.$locals.automationEvent;
  if (!event) return;
  try {
    const { dispatchLeadEvent } = await import('../services/automation.js');
    if (event.created) await dispatchLeadEvent(doc, 'lead_created', event.changedFields);
    else {
      if (event.changedFields.includes('status')) await dispatchLeadEvent(doc, 'stage_changed', ['status']);
      await dispatchLeadEvent(doc, 'field_changed', event.changedFields);
    }
  } catch (error) {
    console.error('Lead automation dispatch failed:', error?.message ?? error);
  }
  try {
    const conversionEvent = event.created ? 'lead' : (event.changedFields.includes('status') ? (['qualified','nurturing'].includes(doc.status) ? 'qualified' : (['converted','won'].includes(doc.status) ? 'converted' : null)) : null);
    if (conversionEvent) {
      const { sendLinkedInConversion } = await import('../services/linkedinConversions.js');
      await sendLinkedInConversion(doc, conversionEvent);
    }
  } catch (error) {
    console.error('LinkedIn conversion event failed:', error?.message ?? error);
  }
});

schema.pre('validate', function setFirstResponseDeadline(next) {
  if (this.isNew && !this.sla_due_at && this.status === 'new') {
    this.sla_due_at = new Date(Date.now() + Math.max(1, Number(process.env.LEAD_FIRST_RESPONSE_SLA_MINUTES) || 15) * 60_000);
  }
  next();
});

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

