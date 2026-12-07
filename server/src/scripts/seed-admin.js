// Creates the first admin. From the server/ folder, with MONGODB_URI in .env:
//   ADMIN_EMAIL=you@oikinvestment.com ADMIN_PASSWORD='a-long-passphrase' npm run seed:admin
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { connectDB } from '../db.js';
import User from '../models/User.js';

const { ADMIN_NAME = 'Admin', ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
if (!ADMIN_EMAIL || !ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) {
  console.error('Set ADMIN_EMAIL and an ADMIN_PASSWORD of at least 12 characters.');
  process.exit(1);
}

await connectDB();
if (await User.findOne({ email: ADMIN_EMAIL.toLowerCase() })) {
  console.log(`${ADMIN_EMAIL} already exists; nothing changed.`);
} else {
  await User.create({ name: ADMIN_NAME, email: ADMIN_EMAIL, passwordHash: await bcrypt.hash(ADMIN_PASSWORD, 12), role: 'admin' });
  console.log(`Created admin ${ADMIN_EMAIL}`);
}
await mongoose.disconnect();
