import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { connectDB } from '../db.js';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import EnterpriseAudit from '../models/EnterpriseAudit.js';
import PriceChange from '../models/PriceChange.js';
import { requireAuth, requireRole } from '../middleware/session.js';
import { DomainError } from '../services/domainError.js';
import { runInTransaction } from '../services/tx.js';
import { parsePlotCsv } from '../services/plotImport.js';
import { queuePropertySync } from '../services/propertyInventorySync.js';

const router = Router();
router.use(requireAuth, requireRole('admin', 'manager'));
router.use(async (_req, _res, next) => {
  try { await connectDB(); next(); } catch (error) { next(error); }
});

const isId = (value) => mongoose.isValidObjectId(value);
const audit = (entry, session) => EnterpriseAudit.create([entry], session ? { session } : undefined);

// US-PRP-01: add many plots to an estate from a CSV. Good rows are saved; bad rows are reported by row number.
router.post('/units/import', async (req, res) => {
  const parsed = z.object({ estateName: z.string().trim().min(1).max(160), csv: z.string().min(1).max(2_000_000) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide the estate name and the CSV text', details: parsed.error.issues });
  const { estateName, csv } = parsed.data;
  const estate = await EnterpriseRecord.findOne({ kind: 'estate', title: estateName }).select('_id');
  if (!estate) return res.status(404).json({ error: `Estate "${estateName}" was not found. Create the estate first.` });
  const { valid, errors, total } = parsePlotCsv(csv);
  let created = 0;
  if (valid.length) {
    const existing = await EnterpriseRecord.find({ kind: 'property_unit', 'details.estateName': estateName, 'details.unitNumber': { $in: valid.map((v) => v.plotNumber) } }).select('details.unitNumber').lean();
    const taken = new Set(existing.map((r) => r.details.unitNumber));
    const fresh = [];
    for (const row of valid) {
      if (taken.has(row.plotNumber)) errors.push({ row: row.row, error: `Plot ${row.plotNumber} already exists in ${estateName}` });
      else fresh.push(row);
    }
    if (fresh.length) {
      try {
        const docs = await EnterpriseRecord.insertMany(fresh.map((row) => ({
          kind: 'property_unit', title: `${estateName}, plot ${row.plotNumber}`, status: 'available', amountMinor: row.priceMinor,
          details: { estateName, unitNumber: row.plotNumber, assetType: row.assetType, areaSqm: row.areaSqm, priceMinor: row.priceMinor, availability: 'available' },
          createdBy: req.user.id, updatedBy: req.user.id,
        })), { ordered: false });
        created = docs.length;
      } catch (error) {
        if (error?.code !== 11000 && !error?.writeErrors) throw error;
        created = error.insertedDocs?.length ?? 0;
        errors.push({ row: 0, error: 'Some plots were added by someone else while the import ran. Check the estate and run the import again.' });
      }
    }
  }
  errors.sort((a, b) => a.row - b.row);
  if (created) await audit({ recordId: estate._id, kind: 'estate', action: 'units_imported', actor: req.user.id, after: { estateName, created, rejected: errors.length } });
  if (created) {
    const newUnits = await EnterpriseRecord.find({ kind: 'property_unit', 'details.estateName': estateName }).select('_id').lean();
    for (const unit of newUnits) await queuePropertySync(unit._id, 'created');
  }
  res.status(created ? 201 : 422).json({ created, rejected: errors.length, total, errors });
});

// US-PRP-05: price changes need a second pair of eyes, and the old price stays in history.
router.post('/units/:id/price-change', async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid unit id' });
  const parsed = z.object({ newPriceMinor: z.number().int().safe().positive(), reason: z.string().trim().min(5).max(500) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'A new price and a reason of at least 5 characters are required', details: parsed.error.issues });
  const unit = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'property_unit' });
  if (!unit) return res.status(404).json({ error: 'Property unit not found' });
  if (!['available', 'reserved'].includes(unit.status)) return res.status(409).json({ error: 'The price can only change while a plot is available or reserved' });
  if (parsed.data.newPriceMinor === unit.amountMinor) return res.status(422).json({ error: 'The new price is the same as the current price' });
  let change;
  try {
    change = await PriceChange.create({
      unit: unit._id, unitLabel: `${unit.details?.estateName ?? 'Estate'}, ${unit.details?.unitNumber ?? unit.title}`,
      oldPriceMinor: unit.amountMinor, newPriceMinor: parsed.data.newPriceMinor, reason: parsed.data.reason, requestedBy: req.user.id,
    });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ error: 'This plot already has a price change waiting for approval' });
    throw error;
  }
  await audit({ recordId: unit._id, kind: 'property_unit', action: 'price_change_requested', actor: req.user.id, amountMinor: change.newPriceMinor, reason: parsed.data.reason, before: { priceMinor: change.oldPriceMinor }, after: { priceMinor: change.newPriceMinor } });
  res.status(201).json({ change });
});

router.get('/price-changes', async (req, res) => {
  const filter = ['pending', 'approved', 'rejected'].includes(String(req.query.status)) ? { status: String(req.query.status) } : {};
  res.json({ changes: await PriceChange.find(filter).sort({ createdAt: -1 }).limit(200) });
});

router.get('/units/:id/price-history', async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid unit id' });
  res.json({ history: await PriceChange.find({ unit: req.params.id, status: 'approved' }).sort({ decidedAt: -1 }) });
});

router.post('/price-changes/:id/decision', async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid price change id' });
  const parsed = z.object({ approve: z.boolean(), note: z.string().trim().max(500).optional() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Say whether the price change is approved', details: parsed.error.issues });
  const change = await PriceChange.findById(req.params.id);
  if (!change) return res.status(404).json({ error: 'Price change not found' });
  if (change.status !== 'pending') return res.status(409).json({ error: 'This price change has already been decided' });
  const { approve, note } = parsed.data;
  if (approve && String(change.requestedBy) === req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'A different manager must approve a price change you requested' });
  }
  const now = new Date();
  await runInTransaction(async (session) => {
    const decided = await PriceChange.findOneAndUpdate(
      { _id: change._id, status: 'pending' },
      { $set: { status: approve ? 'approved' : 'rejected', decidedBy: req.user.id, decidedAt: now, decisionNote: note ?? null } },
      { new: true, session },
    );
    if (!decided) throw new DomainError(409, 'This price change has already been decided');
    if (approve) {
      const updated = await EnterpriseRecord.updateOne(
        { _id: change.unit, kind: 'property_unit', amountMinor: change.oldPriceMinor, status: { $in: ['available', 'reserved'] } },
        { $set: { amountMinor: change.newPriceMinor, 'details.priceMinor': change.newPriceMinor, updatedBy: req.user.id } },
        { session },
      );
      if (updated.modifiedCount !== 1) throw new DomainError(409, 'The plot was sold or repriced after this request was made. Reject it and raise a new one.');
    }
    await audit({ recordId: change.unit, kind: 'property_unit', action: 'price_change_decided', actor: req.user.id, statusFrom: 'pending', statusTo: approve ? 'approved' : 'rejected', amountMinor: change.newPriceMinor, reason: note ?? null, before: { priceMinor: change.oldPriceMinor }, after: { priceMinor: approve ? change.newPriceMinor : change.oldPriceMinor } }, session);
  });
  if (approve) await queuePropertySync(change.unit, 'updated');
  res.json({ change: await PriceChange.findById(change._id) });
});

export default router;
