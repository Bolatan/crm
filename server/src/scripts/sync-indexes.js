// Run once after deploying a schema change: `npm run indexes`
import mongoose from 'mongoose';
import { connectDB } from '../db.js';
import Lead from '../models/Lead.js';
import WebhookEvent from '../models/WebhookEvent.js';
import Connector from '../models/Connector.js';
import FieldMapping from '../models/FieldMapping.js';
import Alert from '../models/Alert.js';
import Conversation from '../models/Conversation.js';
import LeadActivity from '../models/LeadActivity.js';
import CRMRecord from '../models/CRMRecord.js';

await connectDB();
await Lead.syncIndexes();
await WebhookEvent.syncIndexes();
await Connector.syncIndexes();
await FieldMapping.syncIndexes();
await Alert.syncIndexes();
await Conversation.syncIndexes();
await LeadActivity.syncIndexes();
await CRMRecord.syncIndexes();
console.log('Indexes are in sync');
await mongoose.disconnect();
