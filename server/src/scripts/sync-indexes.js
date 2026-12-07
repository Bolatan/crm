// Run once after deploying a schema change: `npm run indexes`
import mongoose from 'mongoose';
import { connectDB } from '../db.js';
import Lead from '../models/Lead.js';
import WebhookEvent from '../models/WebhookEvent.js';

await connectDB();
await Lead.syncIndexes();
await WebhookEvent.syncIndexes();
console.log('Indexes are in sync');
await mongoose.disconnect();
