import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { connectDB } from '../db.js';
import ChartAccount from '../models/ChartAccount.js';
import JournalEntry from '../models/JournalEntry.js';
import AccountingPeriod from '../models/AccountingPeriod.js';
import EnterpriseAudit from '../models/EnterpriseAudit.js';
import { buildAccountingExport, buildExcelXml, buildReportPdf } from '../services/accountingReportExport.js';
import { requireAuth, requireRole } from '../middleware/session.js';

const router = Router();
router.use(requireAuth, async (_req, _res, next) => {
  try { await connectDB(); next(); } catch (error) { next(error); }
});
const financeRoles = requireRole('admin', 'manager');
const money = z.number().int().safe().nonnegative();
const accountSchema = z.object({
  code: z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9._-]+$/),
  name: z.string().trim().min(2).max(120),
  type: z.enum(['asset','liability','equity','income','expense']),
  description: z.string().trim().max(500).optional(),
  isCashAccount: z.boolean().optional(),
  cashFlowCategory: z.enum(['operating','investing','financing']).optional(),
}).strict();
const journalSchema = z.object({
  date: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
  memo: z.string().trim().min(3).max(500),
  sourceType: z.enum(['manual','sale','payment','refund','commission','procurement','payroll','rental','gateway','opening_balance']).default('manual'),
  sourceId: z.string().max(120).optional(),
  lines: z.array(z.object({
    accountId: z.string().refine(mongoose.isValidObjectId),
    debitMinor: money.default(0), creditMinor: money.default(0),
    description: z.string().trim().max(240).optional(),
    taxType: z.enum(['none','vat','withholding']).default('none'),
    taxRateBasisPoints: z.number().int().min(0).max(10000).default(0),
  }).strict().refine(x => (x.debitMinor > 0) !== (x.creditMinor > 0), 'Each line must contain either a debit or credit.')).min(2).max(100),
}).strict().superRefine((value, ctx) => {
  const debit = value.lines.reduce((sum, line) => sum + line.debitMinor, 0);
  const credit = value.lines.reduce((sum, line) => sum + line.creditMinor, 0);
  if (!Number.isSafeInteger(debit) || debit <= 0 || debit !== credit) ctx.addIssue({ code: 'custom', path: ['lines'], message: 'Debits and credits must be equal positive safe integers.' });
});
const logAudit = (recordId, kind, action, actor, before, after) =>
  EnterpriseAudit.create({ recordId, kind, action, actor, before: before || null, after: after || null });

router.get('/accounts', async (_req, res) => {
  const accounts = await ChartAccount.find().sort({ code: 1 }).lean();
  res.json({ accounts });
});
router.post('/accounts', financeRoles, async (req, res) => {
  const parsed = accountSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid account', details: parsed.error.issues });
  try {
    const account = await ChartAccount.create({ ...parsed.data, createdBy: req.user.id });
    await logAudit(account._id, 'chart_account', 'created', req.user.id, null, parsed.data);
    res.status(201).json({ account });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ error: 'Account code already exists' });
    throw error;
  }
});
router.patch('/accounts/:id', financeRoles, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid account id' });
  const parsed = accountSchema.partial().strict().safeParse(req.body);
  if (!parsed.success || !Object.keys(parsed.data || {}).length) return res.status(400).json({ error: 'Provide valid account fields', details: parsed.error?.issues });
  const before = await ChartAccount.findById(req.params.id).lean();
  if (!before) return res.status(404).json({ error: 'Account not found' });
  if (before.system && parsed.data.code && parsed.data.code !== before.code) return res.status(409).json({ error: 'System account code cannot be changed' });
  const account = await ChartAccount.findByIdAndUpdate(req.params.id, { $set: parsed.data }, { new: true, runValidators: true });
  await logAudit(account._id, 'chart_account', 'updated', req.user.id, before, parsed.data);
  res.json({ account });
});
router.get('/periods', async (_req, res) => {
  res.json({ periods: await AccountingPeriod.find().sort({ year: -1, month: -1 }).limit(60).lean() });
});
router.post('/periods/:year/:month/close', financeRoles, async (req, res) => {
  const year = Number(req.params.year), month = Number(req.params.month);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return res.status(400).json({ error: 'Invalid accounting period' });
  const existing = await AccountingPeriod.findOne({ year, month });
  if (existing?.status === 'closed') return res.status(409).json({ error: 'This accounting period is already closed' });
  const period = existing
    ? await AccountingPeriod.findByIdAndUpdate(existing._id, { $set: { status: 'closed', closedAt: new Date(), closedBy: req.user.id } }, { new: true })
    : await AccountingPeriod.create({ year, month, status: 'closed', closedAt: new Date(), closedBy: req.user.id });
  await logAudit(period._id, 'accounting_period', 'closed', req.user.id, { status: existing?.status || 'new' }, { status: 'closed' });
  res.json({ period });
});
router.post('/periods/:year/:month/reopen', requireRole('admin'), async (req, res) => {
  const year = Number(req.params.year), month = Number(req.params.month);
  const reason = z.string().trim().min(10).max(500).safeParse(req.body?.reason);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12 || !reason.success) return res.status(400).json({ error: 'A valid period and reason of at least 10 characters are required' });
  const before = await AccountingPeriod.findOne({ year, month }).lean();
  if (!before || before.status !== 'closed') return res.status(404).json({ error: 'Closed period not found' });
  const period = await AccountingPeriod.findByIdAndUpdate(before._id, { $set: { status: 'open', reopenedAt: new Date(), reopenedBy: req.user.id } }, { new: true });
  await logAudit(period._id, 'accounting_period', 'reopened', req.user.id, { status: 'closed' }, { status: 'open', reason: reason.data });
  res.json({ period });
});
router.get('/journals', async (req, res) => {
  const filter = {};
  if (req.query.from || req.query.to) filter.date = {};
  if (req.query.from) filter.date.$gte = new Date(String(req.query.from));
  if (req.query.to) filter.date.$lte = new Date(String(req.query.to));
  const entries = await JournalEntry.find(filter).sort({ date: -1 }).limit(250).populate('lines.account', 'code name type').lean();
  res.json({ entries });
});
router.post('/journals', financeRoles, async (req, res) => {
  const parsed = journalSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid journal entry', details: parsed.error.issues });
  const input = parsed.data, date = new Date(input.date);
  if (!Number.isFinite(date.getTime())) return res.status(400).json({ error: 'Invalid journal date' });
  const period = await AccountingPeriod.findOne({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 }).lean();
  if (period?.status === 'closed') return res.status(409).json({ error: 'The accounting period is closed' });
  const ids = [...new Set(input.lines.map(line => line.accountId))];
  const accounts = await ChartAccount.find({ _id: { $in: ids }, active: true }).lean();
  if (accounts.length !== ids.length) return res.status(422).json({ error: 'Every journal account must exist and be active' });
  const byId = new Map(accounts.map(account => [String(account._id), account]));
  const lines = input.lines.map(line => {
    const account = byId.get(line.accountId);
    return { account: account._id, accountCode: account.code, accountName: account.name, accountType: account.type, isCashAccount: Boolean(account.isCashAccount), cashFlowCategory: account.cashFlowCategory || 'operating', debitMinor: line.debitMinor, creditMinor: line.creditMinor, description: line.description || '', taxType: line.taxType, taxRateBasisPoints: line.taxRateBasisPoints };
  });
  const total = lines.reduce((sum, line) => sum + line.debitMinor, 0);
  const journalNumber = 'JRN-' + date.toISOString().slice(0,10).replaceAll('-','') + '-' + new mongoose.Types.ObjectId().toString().slice(-6).toUpperCase();
  const entry = await JournalEntry.create({ journalNumber, date, memo: input.memo, sourceType: input.sourceType, sourceId: input.sourceId || null, lines, debitTotalMinor: total, creditTotalMinor: total, createdBy: req.user.id });
  await logAudit(entry._id, 'journal_entry', 'posted', req.user.id, null, { journalNumber, debitTotalMinor: total, lines });
  res.status(201).json({ entry });
});
router.get('/reports/trial-balance', async (req, res) => {
  const match = { status: 'posted' };
  if (req.query.asOf) match.date = { $lte: new Date(String(req.query.asOf)) };
  const rows = await JournalEntry.aggregate([
    { $match: match }, { $unwind: '$lines' },
    { $group: { _id: '$lines.account', code: { $first: '$lines.accountCode' }, name: { $first: '$lines.accountName' }, debitMinor: { $sum: '$lines.debitMinor' }, creditMinor: { $sum: '$lines.creditMinor' } } },
    { $sort: { code: 1 } },
  ]);
  const accounts = await ChartAccount.find().select('_id type').lean();
  const typeMap = new Map(accounts.map(account => [String(account._id), account.type]));
  const result = rows.map(row => ({ ...row, type: typeMap.get(String(row._id)) || 'unknown', balanceMinor: row.debitMinor - row.creditMinor }));
  res.json({ rows: result, totals: { debitMinor: result.reduce((s, r) => s + r.debitMinor, 0), creditMinor: result.reduce((s, r) => s + r.creditMinor, 0) } });
});
router.get('/reports/income-statement', async (req, res) => {
  const from = req.query.from ? new Date(String(req.query.from)) : new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1));
  const to = req.query.to ? new Date(String(req.query.to)) : new Date();
  const rows = await JournalEntry.aggregate([
    { $match: { status: 'posted', date: { $gte: from, $lte: to } } }, { $unwind: '$lines' },
    { $group: { _id: '$lines.account', code: { $first: '$lines.accountCode' }, name: { $first: '$lines.accountName' }, debitMinor: { $sum: '$lines.debitMinor' }, creditMinor: { $sum: '$lines.creditMinor' } } },
  ]);
  const accounts = await ChartAccount.find({ type: { $in: ['income','expense'] } }).select('_id type').lean();
  const typeMap = new Map(accounts.map(account => [String(account._id), account.type]));
  const lines = rows.filter(row => typeMap.has(String(row._id))).map(row => ({ ...row, type: typeMap.get(String(row._id)), balanceMinor: typeMap.get(String(row._id)) === 'income' ? row.creditMinor - row.debitMinor : row.debitMinor - row.creditMinor }));
  const incomeMinor = lines.filter(row => row.type === 'income').reduce((s, row) => s + row.balanceMinor, 0);
  const expenseMinor = lines.filter(row => row.type === 'expense').reduce((s, row) => s + row.balanceMinor, 0);
  res.json({ from, to, lines, incomeMinor, expenseMinor, netProfitMinor: incomeMinor - expenseMinor });
});
router.get('/reports/tax', async (req, res) => {
  const from = req.query.from ? new Date(String(req.query.from)) : new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1));
  const to = req.query.to ? new Date(String(req.query.to)) : new Date();
  const rows = await JournalEntry.aggregate([
    { $match: { status: 'posted', date: { $gte: from, $lte: to } } }, { $unwind: '$lines' },
    { $match: { 'lines.taxType': { $in: ['vat','withholding'] } } },
    { $group: { _id: { type: '$lines.taxType', rate: '$lines.taxRateBasisPoints' }, debitMinor: { $sum: '$lines.debitMinor' }, creditMinor: { $sum: '$lines.creditMinor' }, count: { $sum: 1 } } },
  ]);
  res.json({ from, to, rows });
});

router.get('/reports/balance-sheet', async (req, res) => {
  const asOf = req.query.asOf ? new Date(String(req.query.asOf)) : new Date();
  if (Number.isNaN(asOf.getTime())) return res.status(400).json({ error: 'Invalid asOf date' });
  const rows = await JournalEntry.aggregate([
    { $match: { status: 'posted', date: { $lte: asOf } } }, { $unwind: '$lines' },
    { $group: { _id: { account: '$lines.account', code: '$lines.accountCode', name: '$lines.accountName', type: '$lines.accountType' }, debitMinor: { $sum: '$lines.debitMinor' }, creditMinor: { $sum: '$lines.creditMinor' } } },
  ]);
  const accountDefinitions = await ChartAccount.find().select('_id type').lean();
  const typeById = new Map(accountDefinitions.map(account => [String(account._id), account.type]));
  const accounts = rows.map(row => {
    const type = row._id.type || typeById.get(String(row._id.account));
    const balanceMinor = type === 'asset' ? row.debitMinor - row.creditMinor : row.creditMinor - row.debitMinor;
    return { code: row._id.code, name: row._id.name, type, debitMinor: row.debitMinor, creditMinor: row.creditMinor, balanceMinor };
  });
  const assets = accounts.filter(row => row.type === 'asset');
  const liabilities = accounts.filter(row => row.type === 'liability');
  const equity = accounts.filter(row => row.type === 'equity');
  const incomeMinor = accounts.filter(row => row.type === 'income').reduce((sum,row)=>sum+row.balanceMinor,0);
  const expenseMinor = accounts.filter(row => row.type === 'expense').reduce((sum,row)=>sum+row.balanceMinor,0);
  const currentEarningsMinor = incomeMinor - expenseMinor;
  const totalAssetsMinor = assets.reduce((sum,row)=>sum+row.balanceMinor,0);
  const totalLiabilitiesMinor = liabilities.reduce((sum,row)=>sum+row.balanceMinor,0);
  const totalEquityMinor = equity.reduce((sum,row)=>sum+row.balanceMinor,0)+currentEarningsMinor;
  res.json({ asOf, assets, liabilities, equity, currentEarningsMinor, totals: { assetsMinor: totalAssetsMinor, liabilitiesMinor: totalLiabilitiesMinor, equityMinor: totalEquityMinor, liabilitiesAndEquityMinor: totalLiabilitiesMinor+totalEquityMinor, differenceMinor: totalAssetsMinor-totalLiabilitiesMinor-totalEquityMinor } });
});
router.get('/reports/cash-flow', async (req, res) => {
  const from = req.query.from ? new Date(String(req.query.from)) : new Date(Date.UTC(new Date().getUTCFullYear(),0,1));
  const to = req.query.to ? new Date(String(req.query.to)) : new Date();
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) return res.status(400).json({ error: 'Invalid date range' });
  const accountDefinitions = await ChartAccount.find().select('_id isCashAccount cashFlowCategory').lean();
  const accountMap = new Map(accountDefinitions.map(account => [String(account._id), account]));
  const [openingEntries, periodEntries] = await Promise.all([
    JournalEntry.find({ status:'posted', date: { $lt: from } }).select('lines').lean(),
    JournalEntry.find({ status:'posted', date: { $gte: from, $lte: to } }).select('date lines').sort({date:1}).lean(),
  ]);
  const isCash = line => line.isCashAccount ?? accountMap.get(String(line.account))?.isCashAccount ?? false;
  const categoryOf = line => line.cashFlowCategory || accountMap.get(String(line.account))?.cashFlowCategory || 'operating';
  const cashMovement = entry => (entry.lines||[]).filter(isCash).reduce((sum,line)=>sum+line.debitMinor-line.creditMinor,0);
  const openingBalanceMinor=openingEntries.reduce((sum,entry)=>sum+cashMovement(entry),0);
  const categories={operating:0,investing:0,financing:0};
  for(const entry of periodEntries){
    const delta=cashMovement(entry);
    if(!delta)continue;
    const counterparts=(entry.lines||[]).filter(line=>!isCash(line));
    const relevant=counterparts.map(line=>({category:categoryOf(line),weight:delta>0?line.creditMinor:line.debitMinor})).filter(x=>x.weight>0);
    const totalWeight=relevant.reduce((sum,x)=>sum+x.weight,0);
    if(!totalWeight){categories.operating+=delta;continue;}
    let allocated=0;
    relevant.forEach((item,index)=>{
      const amount=index===relevant.length-1?delta-allocated:Math.trunc(delta*item.weight/totalWeight);
      categories[item.category]+=amount;allocated+=amount;
    });
  }
  const netChangeMinor=categories.operating+categories.investing+categories.financing;
  res.json({from,to,openingBalanceMinor,categories,netChangeMinor,closingBalanceMinor:openingBalanceMinor+netChangeMinor});
});


router.get('/reports/:report/export', financeRoles, async (req,res)=>{
 const allowed=['trial-balance','income-statement','balance-sheet','cash-flow','tax'];
 if(!allowed.includes(req.params.report))return res.status(404).json({error:'Unknown accounting report'});
 const date=value=>value?new Date(String(value)):null;
 const asOf=date(req.query.asOf)||new Date();
 const from=date(req.query.from)||new Date(Date.UTC(new Date().getUTCFullYear(),0,1));
 const rawTo=date(req.query.to)||new Date();
 const to=/^\\d{4}-\\d{2}-\\d{2}$/.test(String(req.query.to||''))?new Date(rawTo.getTime()+86399999):rawTo;
 if([asOf,from,to].some(d=>Number.isNaN(d.getTime()))||from>to)return res.status(400).json({error:'Invalid report date range'});
 const report=await buildAccountingExport({report:req.params.report,from,to,asOf});
 const format=String(req.query.format||'xls').toLowerCase();
 const safeName=req.params.report+'-'+new Date().toISOString().slice(0,10);
 if(format==='pdf'){
  res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition',`attachment; filename="${safeName}.pdf"`);return res.send(buildReportPdf(report));
 }
 if(format==='xls'){
  res.setHeader('Content-Type','application/vnd.ms-excel; charset=utf-8');res.setHeader('Content-Disposition',`attachment; filename="${safeName}.xls"`);return res.send('\\uFEFF'+buildExcelXml(report));
 }
 return res.status(400).json({error:'format must be xls or pdf'});
});

export default router;
