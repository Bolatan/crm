import mongoose from 'mongoose';
import { DomainError } from './domainError.js';

const unsupported = (error) => error?.code === 20 || /transaction numbers are only allowed/i.test(error?.message || '');

/** Run `work(session)` in a MongoDB transaction. Results must be captured in the caller's variables. */
export async function runInTransaction(work) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(() => work(session));
  } catch (error) {
    if (unsupported(error)) throw new DomainError(503, 'This operation needs a MongoDB replica set (transactions). Use MongoDB Atlas or a replica-set deployment.');
    throw error;
  } finally {
    await session.endSession();
  }
}
