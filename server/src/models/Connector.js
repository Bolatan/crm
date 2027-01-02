import mongoose from 'mongoose';

const { Schema } = mongoose;

const formQuestionSchema = new Schema(
  {
    key: { type: String, required: true },
    questionId: { type: String, default: null },
    options: { type: [{ _id: false, id: String, label: String }], default: [] },
    label: { type: String, default: '' },
    type: { type: String, default: 'CUSTOM' },
  },
  { _id: false },
);

const leadFormSchema = new Schema(
  {
    formId: { type: String, required: true },
    formName: { type: String, default: '' },
    linkedinVersionId: { type: String, default: null },
    status: { type: String, default: 'ACTIVE' },
    placement: { type: String, enum: ['facebook', 'instagram', 'both', 'linkedin', 'tiktok', 'other'], default: 'both' },
    enabled: { type: Boolean, default: true },
    mappingId: { type: Schema.Types.ObjectId, ref: 'FieldMapping', default: null },
    questions: { type: [formQuestionSchema], default: [] },
    autoDiscoveredAt:{type:Date,default:null},
    initialSyncFrom:{type:Date,default:null},
    providerCreatedAt:{type:Date,default:null},
    syncLeaseToken:{type:String,default:null},
    syncLeaseUntil:{type:Date,default:null},
    incrementalWindowMs:{type:Number,default:null},
    recoveryCursorAt:{type:Date,default:null},
    recoveryRangeEnd:{type:Date,default:null},
    recoveryWindowMs:{type:Number,default:null},
    lastSyncedAt: { type: Date, default: null },
    lastAttemptAt: { type: Date, default: null },
    lastSyncError: {type:String,default:null},
    lastBackfillAt: { type: Date, default: null },
    recoveryBackfillVersion: { type: Number, default: 0 },
    recoveryBackfillAttemptAt: { type: Date, default: null },
    recoveryAttemptCount: { type: Number, default: 0 },
    recoveryAttemptState: { type: String, enum: ['running','failed','complete','pending'], default: null },
    recoveryLastError: { type: String, default: null },
    recoveryBackfillAt: { type: Date, default: null },
    recoveryInterestsRestored: { type: Number, default: 0 },
  },
  { _id: false },
);

const pageAssetSchema = new Schema(
  {
    pageId: { type: String, required: true },
    pageName: { type: String, default: '' },
    pageAccessToken: { type: String, default: null },
    instagramAccountId: { type: String, default: null },
    instagramUsername: { type: String, default: null },
    enabled: { type: Boolean, default: true },
    subscribedWebhook: { type: Boolean, default: false },
    autoImportNewLeadForms:{type:Boolean,default:true},
    lastFormDiscoveryAt:{type:Date,default:null},
    lastFormDiscoveryError:{type:String,default:null},
    discoveryLeaseToken:{type:String,default:null},
    discoveryLeaseUntil:{type:Date,default:null},
    webhookSubscriptionId: { type: String, default: null },
    webhookError: { type: String, default: null },
    forms: { type: [leadFormSchema], default: [] },
  },
  { _id: false },
);

const connectorSchema = new Schema(
  {
    provider: { type: String, required: true, trim: true, lowercase: true },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    status: {
      type: String,
      enum: ['connected', 'expiring', 'expired', 'revoked', 'error', 'disconnected'],
      default: 'disconnected',
    },
    accountId: { type: String, default: null },
    accountName: { type: String, default: null },
    accessToken: { type: String, default: null },
    refreshToken: { type: String, default: null },
    tokenExpiresAt: { type: Date, default: null },
    scopes: { type: [String], default: [] },
    webhookStatus: {
      type: String,
      enum: ['active', 'pending', 'error', 'inactive'],
      default: 'inactive',
    },
    webhookSecret: { type: String, default: null },
    webhookKey: { type: String, default: null },
    pollIntervalMinutes: { type: Number, default: 5, min: 1, max: 1440 },
    lastPollAt: { type: Date, default: null },
    lastWebhookAt: { type: Date, default: null },
    lastUnmatchedWebhookAt: { type: Date, default: null },
    lastHealthCheckAt: { type: Date, default: null },
    healthError: { type: String, default: null },
    pages: { type: [pageAssetSchema], default: [] },
    defaultMappingId: { type: Schema.Types.ObjectId, ref: 'FieldMapping', default: null },
    config: { type: Schema.Types.Mixed, default: {} },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

connectorSchema.index({ provider: 1, accountId: 1 });
connectorSchema.index({ webhookKey: 1 }, { sparse: true });

connectorSchema.set('toJSON', {
  transform: (_d, r) => {
    r.id = r._id.toString();
    r.hasAccessToken = Boolean(r.accessToken);
    r.hasRefreshToken = Boolean(r.refreshToken);
    r.hasWebhookSecret = Boolean(r.webhookSecret);
    delete r._id;
    delete r.__v;
    delete r.accessToken;
    delete r.refreshToken;
    delete r.webhookSecret;
    if (Array.isArray(r.pages)) {
      r.pages = r.pages.map((p) => {
        const { pageAccessToken, ...rest } = p;
        return { ...rest, hasPageToken: Boolean(pageAccessToken) };
      });
    }
    return r;
  },
});

export default mongoose.models.Connector ?? mongoose.model('Connector', connectorSchema);

