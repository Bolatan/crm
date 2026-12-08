import mongoose from 'mongoose';
const { Schema } = mongoose;
const stageSchema = new Schema({ name: { type: String, required: true, trim: true }, probability: { type: Number, min: 0, max: 100, default: 0 }, requiredFields: [{ type: String }] }, { _id: true });
const pipelineSchema = new Schema({ name: { type: String, required: true, trim: true }, stages: { type: [stageSchema], default: [] }, active: { type: Boolean, default: true } }, { timestamps: true });
export const Pipeline = mongoose.models.Pipeline ?? mongoose.model('Pipeline', pipelineSchema);
const historySchema = new Schema({ stageId: Schema.Types.ObjectId, stageName: String, probability: Number, changedAt: { type: Date, default: Date.now }, changedBy: Schema.Types.ObjectId, note: String }, { _id: false });
const opportunitySchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 200 },
  account: { type: String, trim: true, default: '' }, contact: { type: String, trim: true, default: '' },
  pipeline: { type: Schema.Types.ObjectId, ref: 'Pipeline', required: true },
  stage: { type: Schema.Types.ObjectId, required: true }, stageName: { type: String, required: true },
  probability: { type: Number, min: 0, max: 100, default: 0 },
  value: { type: Number, min: 0, required: true }, currency: { type: String, enum: ['NGN','USD','GBP','EUR'], default: 'NGN' },
  expectedCloseDate: { type: Date, default: null }, owner: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  nextStep: { type: String, trim: true, default: '' }, lossReason: { type: String, default: null },
  stageHistory: { type: [historySchema], default: [] }, sourceLead: { type: Schema.Types.ObjectId, ref: 'Lead', default: null },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null }, closedAt: Date,
}, { timestamps: true });
opportunitySchema.index({ pipeline: 1, stage: 1, owner: 1 });
opportunitySchema.index({ expectedCloseDate: 1, currency: 1 });
export const Opportunity = mongoose.models.Opportunity ?? mongoose.model('Opportunity', opportunitySchema);
const productSchema = new Schema({ name: { type: String, required: true, trim: true }, sku: { type: String, trim: true, unique: true, sparse: true }, description: String, active: { type: Boolean, default: true }, prices: [{ currency: { type: String, enum: ['NGN','USD','GBP','EUR'] }, amount: { type: Number, min: 0, required: true }, priceBook: { type: String, default: 'Default' } }] }, { timestamps: true });
export const Product = mongoose.models.Product ?? mongoose.model('Product', productSchema);
