import mongoose from 'mongoose';

const { Schema } = mongoose;
export const ROLES = ['admin', 'super_admin', 'manager', 'rep', 'board', 'sales_head', 'telesales_supervisor', 'telesales', 'field_sales', 'social_media_manager', 'hr', 'finance', 'legal', 'cx', 'facility', 'compliance', 'agent', 'buyer'];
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
  assignedRoles: {type:[{type:String,enum:ROLES}],default:undefined},
  team: {type:String,trim:true,default:''},
  supervisorId: {type:Schema.Types.ObjectId,ref:'User'}, // undefined preserves legacy team; null explicitly unassigned
  clientId: {type:Schema.Types.ObjectId,ref:'EnterpriseRecord',default:null},
  sessionVersion: {type:Number,default:0},
  mfaSecret: {type:String,select:false},
  mfaPending: {type:String,select:false},
  mfaLastStep: {type:Number,default:-1,select:false},
  loginFailures: {type:Number,default:0,select:false},
  loginLockedUntil: {type:Date,select:false},
  inviteHash: {type:String,select:false},
  inviteExpiresAt: {type:Date,select:false},
  resetHash: {type:String,select:false},
  resetExpiresAt: {type:Date,select:false},
  passwordResetRequired: {type:Boolean,default:false},
  mustChangePassword: {type:Boolean,default:false},
  temporaryPasswordExpiresAt: {type:Date,select:false},
  mustSetPassword: {type:Boolean,default:false},
  superAdminBootstrapPending: {type:Boolean,default:false},
  passwordHistory: {type:[String],select:false,default:[]},
  active: { type: Boolean, default: true },
  deletedAt: { type: Date, default: null },
  territories: [{ type: String, trim: true }],
  languages: [{ type: String, lowercase: true, trim: true }],
  campaigns: [{ type: String, trim: true }],
  forms: [{ type: String, trim: true }],
  available: { type: Boolean, default: true },
  maxOpenLeads: { type: Number, min: 1, default: 100 },
  workingHours: { type: Schema.Types.Mixed, default: null },
  savedLeadViews: { type: [savedViewSchema], default: [] },
}, { timestamps: true });
schema.index({supervisorId:1,role:1});
schema.index({resetHash:1},{sparse:true});
schema.index({inviteHash:1},{sparse:true});
schema.set('toJSON', {
  transform: (_doc, ret) => {
    ret.id = ret._id.toString();
    delete ret._id;
    delete ret.__v;
    for(const key of ['passwordHash','mfaSecret','mfaPending','mfaLastStep','loginFailures','loginLockedUntil','inviteHash','inviteExpiresAt','resetHash','resetExpiresAt','passwordHistory','temporaryPasswordExpiresAt'])delete ret[key];
    return ret;
  },
});
export default mongoose.models.User ?? mongoose.model('User', schema);
