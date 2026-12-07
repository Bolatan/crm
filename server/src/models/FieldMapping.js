import mongoose from 'mongoose';

const { Schema } = mongoose;

export const MAPPING_TRANSFORMS = ['none', 'trim', 'lowercase', 'number', 'boolean', 'date'];

const mappingRuleSchema = new Schema(
  {
    sourceKey: { type: String, required: true, trim: true },
    sourceLabel: { type: String, default: '' },
    targetField: { type: String, required: true, trim: true },
    transform: { type: String, enum: MAPPING_TRANSFORMS, default: 'none' },
  },
  { _id: false },
);

const fieldMappingSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 160 },
    provider: { type: String, required: true, trim: true, lowercase: true },
    formId: { type: String, default: null },
    formName: { type: String, default: null },
    isTemplate: { type: Boolean, default: false },
    rules: { type: [mappingRuleSchema], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

fieldMappingSchema.index({ provider: 1, formId: 1 });

fieldMappingSchema.set('toJSON', {
  transform: (_d, r) => {
    r.id = r._id.toString();
    delete r._id;
    delete r.__v;
    return r;
  },
});

export default mongoose.models.FieldMapping ?? mongoose.model('FieldMapping', fieldMappingSchema);
