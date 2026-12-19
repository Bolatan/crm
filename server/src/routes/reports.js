import { Router } from 'express';
import { z } from 'zod';
import { connectDB } from '../db.js';
import Lead from '../models/Lead.js';
import CRMRecord from '../models/CRMRecord.js';
import WebhookEvent from '../models/WebhookEvent.js';
import AdSpend from '../models/AdSpend.js';
import User from '../models/User.js';
import { requireRole } from '../middleware/session.js';
import nodemailer from 'nodemailer';

const router = Router();
router.use(async (_req, _res, next) => { try { await connectDB(); next(); } catch (error) { next(error); } });

const reportFields = [
  'source', 'platform', 'campaign', 'campaign_id', 'adset_id', 'ad_set', 'ad_id', 'ad_name',
  'form_id', 'form_name', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
  'first_touch', 'last_touch', 'status', 'value', 'owner', 'created_at', 'first_response_at', 'consent_marketing',
];
const groupFields = new Set(['source', 'platform', 'campaign', 'adset', 'ad', 'form', 'status', 'owner', 'utm_source', 'utm_campaign']);
const touchAttribution = (lead, model) => lead?.[`${model}_touch`] || {};
const attributionValue = (lead, field, model) => {
  const touch = touchAttribution(lead, model);
  if (field === 'source') return touch.source || touch.platform || lead.source || 'unknown';
  if (field === 'platform') return touch.platform || lead.platform || 'unknown';
  if (field === 'campaign') return touch.campaign || touch.campaign_id || touch.utm_campaign || lead.campaign || lead.utm_campaign || 'unknown';
  if (field === 'adset') return touch.ad_set || touch.adset_id || lead.ad_set || lead.adset_id || 'unknown';
  if (field === 'ad') return touch.ad_name || touch.ad_id || lead.ad_name || lead.ad_id || 'unknown';
  if (field === 'form') return touch.form_name || touch.form_id || lead.form_name || lead.form_id || 'unknown';
  if (field === 'utm_source') return touch.utm_source || lead.utm_source || 'unknown';
  if (field === 'utm_campaign') return touch.utm_campaign || lead.utm_campaign || 'unknown';
  if (field === 'owner') return lead.owner?.name || 'Unassigned';
  return lead[field] || 'unknown';
};

function dateRange(query) {
  const now = new Date();
  const to = query.to ? new Date(`${String(query.to).slice(0, 10)}T23:59:59.999Z`) : now;
  const from = query.from ? new Date(`${String(query.from).slice(0, 10)}T00:00:00.000Z`) : new Date(now.getTime() - 29 * 86400000);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from > to) return null;
  return { from, to };
}

async function reportOwnerIds(req) {
  if (req.user.role === 'admin') return null;
  if (req.user.role === 'rep') return [req.user.id];
  const representatives = await User.find({ supervisorId: req.user.id, role: 'rep' }).select('_id').lean();
  return [req.user.id, ...representatives.map((user) => String(user._id))];
}

async function loadLeads(req, range, ownerIds) {
  const filter = { created_at: { $gte: range.from, $lte: range.to } };
  const visibleOwnerIds = ownerIds ?? await reportOwnerIds(req);
  if (visibleOwnerIds) filter.owner = { $in: visibleOwnerIds };
  return Lead.find(filter)
    .select(reportFields.join(' '))
    .populate({ path: 'owner', select: 'name email' })
    .sort({ created_at: -1 })
    .limit(20000)
    .lean();
}

const isQualified = (lead) => ['qualified', 'converted', 'won'].includes(lead.status);
const isWon = (lead) => lead.status === 'won';
const average = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const addGroup = (map, key) => {
  const item = map.get(key) || { key, leads: 0, qualified: 0, won: 0, wonRevenue: 0, pipelineValue: 0, responseTimes: [] };
  item.leads += 1;
  map.set(key, item);
  return item;
};

router.get('/dashboard', async (req, res) => {
  const range = dateRange(req.query);
  if (!range) return res.status(400).json({ error: 'Invalid date range' });
  const model = req.query.model === 'first' ? 'first' : 'last';
  const ownerIds = await reportOwnerIds(req);
  const ownerFilter = ownerIds ? { owner: { $in: ownerIds } } : {};
  const [loadedLeads, opportunities] = await Promise.all([
    loadLeads(req, range, ownerIds),
    CRMRecord.find({ kind: 'opportunity', $or: [{ createdAt: { $gte: range.from, $lte: range.to } }, { status: 'won', updatedAt: { $gte: range.from, $lte: range.to } }], ...ownerFilter }).select('status value owner campaign source sourceSnapshot createdAt updatedAt').populate({ path: 'owner', select: 'name' }).limit(20000).lean(),
  ]);
  const events = req.user.role === 'rep' ? [] : await WebhookEvent.find({ createdAt: { $gte: range.from, $lte: range.to }, ...(req.user.role === 'manager' ? { leadId: { $in: loadedLeads.map((lead) => lead._id) } } : {}) }).select('provider status leadId').limit(50000).lean();
  let leads = loadedLeads;
  if (req.query.campaign) leads = leads.filter((lead) => String(attributionValue(lead, 'campaign', model)).toLowerCase() === String(req.query.campaign).toLowerCase());
  if (req.query.owner && req.user.role !== 'rep') leads = leads.filter((lead) => String(lead.owner?._id || '') === String(req.query.owner));
  const filteredOpportunities = opportunities.filter((item) => {
    if (req.query.owner && req.user.role !== 'rep' && String(item.owner?._id || '') !== String(req.query.owner)) return false;
    if (req.query.campaign) {
      const snapshot = item.sourceSnapshot || {};
      const touch = snapshot[`${model}_touch`] || snapshot;
      const campaign = touch.campaign || touch.campaign_id || item.campaign || 'unknown';
      if (String(campaign).toLowerCase() !== String(req.query.campaign).toLowerCase()) return false;
    }
    return true;
  });
  const grouped = (field) => {
    const map = new Map();
    for (const lead of leads) {
      const key = String(attributionValue(lead, field, model));
      const row = addGroup(map, key);
      if (isQualified(lead)) row.qualified += 1;
      if (isWon(lead)) { row.won += 1; row.wonRevenue += Number(lead.value) || 0; }
      if (!['won', 'lost', 'converted', 'disqualified'].includes(lead.status)) row.pipelineValue += Number(lead.value) || 0;
      if (lead.first_response_at && lead.created_at) {
        const minutes = (new Date(lead.first_response_at) - new Date(lead.created_at)) / 60000;
        if (minutes >= 0) row.responseTimes.push(minutes);
      }
    }
    return [...map.values()].map(({ responseTimes, ...item }) => ({ ...item, medianResponseMinutes: median(responseTimes), averageResponseMinutes: average(responseTimes), winRate: item.leads ? (item.won / item.leads) * 100 : 0 })).sort((a, b) => b.leads - a.leads);
  };
  const wonOpportunities = filteredOpportunities.filter((item) => item.status === 'won');
  const wonRevenue = wonOpportunities.length
    ? wonOpportunities.reduce((sum, item) => sum + (Number(item.value) || 0), 0)
    : leads.filter(isWon).reduce((sum, item) => sum + (Number(item.value) || 0), 0);
  const qualified = leads.filter(isQualified).length;
  const responseTimes = leads.filter((lead) => lead.first_response_at && lead.created_at).map((lead) => (new Date(lead.first_response_at) - new Date(lead.created_at)) / 60000).filter((minutes) => minutes >= 0);
  const openPipeline = leads.filter((lead) => !['won', 'lost', 'converted', 'disqualified'].includes(lead.status));
  const spendFilter = { date: { $gte: range.from, $lte: range.to } };
  const spendRows = req.user.role === 'rep' ? [] : await AdSpend.find(spendFilter).select('amount currency platform campaignName adSetName adSetId adName adId').lean();
  const spend = spendRows.reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const spendBreakdown = (field, baseRows = []) => {
    const rows = new Map(baseRows.map((row) => [row.key.toLowerCase(), { ...row, currencies: new Set() }]));
    for (const item of spendRows) {
      const key = field === 'campaign' ? item.campaignName : field === 'adset' ? (item.adSetName || item.adSetId) : (item.adName || item.adId);
      if (!key) continue;
      const normalized = String(key).toLowerCase();
      const row = rows.get(normalized) || { key: String(key), leads: 0, qualified: 0, won: 0, wonRevenue: 0, averageResponseMinutes: null, currencies: new Set() };
      row.spend = (row.spend || 0) + Number(item.amount || 0);
      row.currencies.add(item.currency);
      rows.set(normalized, row);
    }
    return [...rows.values()].map((row) => {
      const { currencies, ...values } = row;
      const currencyList = [...currencies];
      const compatibleCurrency = currencyList.length === 1;
      return {
        ...values,
        currency: compatibleCurrency ? currencyList[0] : currencyList.length ? 'mixed' : null,
        costPerLead: compatibleCurrency && row.spend > 0 && row.leads ? row.spend / row.leads : null,
        costPerQualifiedLead: compatibleCurrency && row.spend > 0 && row.qualified ? row.spend / row.qualified : null,
        costPerWonDeal: compatibleCurrency && row.spend > 0 && row.won ? row.spend / row.won : null,
        returnOnAdSpend: compatibleCurrency && row.spend > 0 ? row.wonRevenue / row.spend : null,
      };
    }).sort((a, b) => b.leads - a.leads || (b.spend || 0) - (a.spend || 0));
  };
  const opportunityAdjustedRows = (field) => {
    const rows = grouped(field);
    if (!wonOpportunities.length) return rows;
    const map = new Map(rows.map((row) => [row.key.toLowerCase(), { ...row, won: 0, wonRevenue: 0 }]));
    for (const opportunity of wonOpportunities) {
      const snapshot = opportunity.sourceSnapshot || {};
      const touch = snapshot[`${model}_touch`] || snapshot;
      const key = field === 'campaign' ? touch.campaign || touch.campaign_id || opportunity.campaign
        : field === 'adset' ? touch.ad_set || touch.adset_id
          : field === 'ad' ? touch.ad_name || touch.ad_id
            : field === 'source' ? touch.source || touch.platform || opportunity.source : null;
      const name = String(key || 'unknown');
      const row = map.get(name.toLowerCase()) || { key: name, leads: 0, qualified: 0, won: 0, wonRevenue: 0, averageResponseMinutes: null };
      row.won += 1;
      row.wonRevenue += Number(opportunity.value) || 0;
      map.set(name.toLowerCase(), row);
    }
    return [...map.values()];
  };
  const campaigns = spendBreakdown('campaign', opportunityAdjustedRows('campaign'));
  const adSets = spendBreakdown('adset', opportunityAdjustedRows('adset'));
  const ads = spendBreakdown('ad', opportunityAdjustedRows('ad'));
  const currencies = [...new Set(spendRows.map((row) => row.currency))];
  const byProvider = new Map();
  for (const event of events) {
    const row = byProvider.get(event.provider) || { provider: event.provider, received: 0, processed: 0, failed: 0, leadsCreated: new Set() };
    row.received += 1;
    if (event.status === 'processed') row.processed += 1;
    if (event.status === 'failed') row.failed += 1;
    if (event.leadId) row.leadsCreated.add(String(event.leadId));
    byProvider.set(event.provider, row);
  }
  const repMap = new Map();
  for (const lead of leads) {
    const id = String(lead.owner?._id || 'unassigned');
    const name = lead.owner?.name || 'Unassigned';
    const row = repMap.get(id) || { id, name, leads: 0, qualified: 0, won: 0, wonRevenue: 0, pipelineValue: 0, responseTimes: [] };
    row.leads += 1;
    if (isQualified(lead)) row.qualified += 1;
    if (isWon(lead)) { row.won += 1; row.wonRevenue += Number(lead.value) || 0; }
    if (!['won', 'lost', 'converted', 'disqualified'].includes(lead.status)) row.pipelineValue += Number(lead.value) || 0;
    if (lead.first_response_at && lead.created_at) {
      const minutes = (new Date(lead.first_response_at) - new Date(lead.created_at)) / 60000;
      if (minutes >= 0) row.responseTimes.push(minutes);
    }
    repMap.set(id, row);
  }
  const reps = [...repMap.values()].map(({ responseTimes: times, ...row }) => ({ ...row, medianResponseMinutes: median(times), winRate: row.leads ? (row.won / row.leads) * 100 : 0 })).sort((a, b) => b.wonRevenue - a.wonRevenue);
  res.json({
    range: { from: range.from, to: range.to },
    model,
    role: req.user.role,
    metrics: {
      leads: leads.length,
      qualified,
      won: wonOpportunities.length || leads.filter(isWon).length,
      pipelineValue: openPipeline.reduce((sum, lead) => sum + (Number(lead.value) || 0), 0),
      wonRevenue,
      winRate: leads.length ? (leads.filter(isWon).length / leads.length) * 100 : 0,
      averageResponseMinutes: average(responseTimes),
      medianResponseMinutes: median(responseTimes),
      spend: spendRows.length && currencies.length === 1 ? spend : null,
      spendCurrency: currencies.length === 1 ? currencies[0] : currencies.length ? 'mixed' : null,
      costPerLead: currencies.length === 1 && leads.length ? spend / leads.length : null,
      costPerQualifiedLead: currencies.length === 1 && qualified ? spend / qualified : null,
      costPerWonDeal: currencies.length === 1 && (wonOpportunities.length || leads.filter(isWon).length) ? spend / (wonOpportunities.length || leads.filter(isWon).length) : null,
      returnOnAdSpend: currencies.length === 1 && spend > 0 ? wonRevenue / spend : null,
    },
    sources: grouped('source'),
    campaigns,
    adSets,
    ads,
    stages: grouped('status'),
    representatives: reps,
    ingestion: [...byProvider.values()].map(({ leadsCreated, ...row }) => ({ ...row, leadsCreated: leadsCreated.size, unmatched: Math.max(0, row.processed - leadsCreated.size) })),
    limits: { leadRows: leads.length >= 20000, ingestionRows: events.length >= 50000 },
  });
});

router.get('/builder', async (req, res) => {
  const range = dateRange(req.query);
  const group = String(req.query.group || 'source');
  if (!range) return res.status(400).json({ error: 'Invalid date range' });
  if (!groupFields.has(group)) return res.status(400).json({ error: 'Unsupported grouping' });
  const model = req.query.model === 'first' ? 'first' : 'last';
  let leads = await loadLeads(req, range);
  for (const field of ['source', 'status', 'campaign', 'platform']) {
    if (req.query[field]) leads = leads.filter((lead) => String(attributionValue(lead, field, model)).toLowerCase() === String(req.query[field]).toLowerCase());
  }
  if (req.query.consent === 'true') leads = leads.filter((lead) => lead.consent_marketing === true);
  if (req.query.consent === 'false') leads = leads.filter((lead) => lead.consent_marketing !== true);
  const map = new Map();
  for (const lead of leads) {
    const row = addGroup(map, String(attributionValue(lead, group, model)));
    if (isQualified(lead)) row.qualified += 1;
    if (isWon(lead)) { row.won += 1; row.wonRevenue += Number(lead.value) || 0; }
    if (lead.first_response_at && lead.created_at) row.responseTimes.push((new Date(lead.first_response_at) - new Date(lead.created_at)) / 60000);
  }
  const rows = [...map.values()].map(({ responseTimes, ...row }) => ({ ...row, averageResponseMinutes: average(responseTimes) })).sort((a, b) => b.leads - a.leads);
  res.json({ rows, group, model, count: leads.length });
});

router.get('/export.csv', async (req, res) => {
  const range = dateRange(req.query);
  const group = String(req.query.group || 'source');
  if (!range) return res.status(400).json({ error: 'Invalid date range' });
  if (!groupFields.has(group)) return res.status(400).json({ error: 'Unsupported grouping' });
  const model = req.query.model === 'first' ? 'first' : 'last';
  let leads = await loadLeads(req, range);
  for (const field of ['source', 'status', 'campaign', 'platform']) {
    if (req.query[field]) leads = leads.filter((lead) => String(attributionValue(lead, field, model)).toLowerCase() === String(req.query[field]).toLowerCase());
  }
  if (req.query.consent === 'true') leads = leads.filter((lead) => lead.consent_marketing === true);
  if (req.query.consent === 'false') leads = leads.filter((lead) => lead.consent_marketing !== true);
  const columns = ['name', 'email', 'company', 'status', 'source', 'campaign', 'platform', 'form', 'adset', 'ad', 'created_at', 'value'];
  const safeCell = (value) => {
    let text = String(value ?? '');
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  const lines = [columns.join(','), ...leads.map((lead) => [
    lead.name, lead.email, lead.company, lead.status,
    attributionValue(lead, 'source', model), attributionValue(lead, 'campaign', model),
    attributionValue(lead, 'platform', model), attributionValue(lead, 'form', model),
    attributionValue(lead, 'adset', model), attributionValue(lead, 'ad', model),
    lead.created_at?.toISOString?.() || lead.created_at, lead.value,
  ].map(safeCell).join(','))];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="crm-report.csv"');
  res.send(lines.join('\r\n'));
});

router.post('/email-export', requireRole('admin', 'manager'), async (req, res) => {
  const parsed = z.object({
    email: z.string().trim().email().max(254),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    model: z.enum(['first', 'last']).default('last'),
    group: z.enum([...groupFields]).default('campaign'),
    campaign: z.string().trim().max(200).optional(),
    owner: z.string().trim().max(100).optional(),
    source: z.string().trim().max(200).optional(),
    platform: z.string().trim().max(200).optional(),
    status: z.string().trim().max(80).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid report email request' });
  const { email, model, group, ...filters } = parsed.data;
  const range = dateRange(filters);
  if (!range) return res.status(400).json({ error: 'Invalid date range' });
  const smtpHost = process.env.SMTP_HOST;
  const smtpPort = Number(process.env.SMTP_PORT || 587);
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;
  const from = process.env.REPORT_FROM_EMAIL;
  if (!smtpHost || !smtpUser || !smtpPass || !from || !Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
    return res.status(503).json({ error: 'Report email is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and REPORT_FROM_EMAIL.' });
  }
  let leads = await loadLeads(req, range);
  for (const field of ['source', 'status', 'campaign', 'platform']) {
    if (filters[field]) leads = leads.filter((lead) => String(attributionValue(lead, field, model)).toLowerCase() === filters[field].toLowerCase());
  }
  if (filters.owner) leads = leads.filter((lead) => String(lead.owner?._id || '') === filters.owner);
  const rows = new Map();
  for (const lead of leads) {
    const key = String(attributionValue(lead, group, model));
    const row = rows.get(key) || { key, leads: 0, qualified: 0, won: 0, wonRevenue: 0, pipelineValue: 0, responseTimes: [] };
    row.leads += 1;
    if (isQualified(lead)) row.qualified += 1;
    if (isWon(lead)) { row.won += 1; row.wonRevenue += Number(lead.value) || 0; }
    if (!['won', 'lost', 'converted', 'disqualified'].includes(lead.status)) row.pipelineValue += Number(lead.value) || 0;
    if (lead.first_response_at && lead.created_at) {
      const minutes = (new Date(lead.first_response_at) - new Date(lead.created_at)) / 60000;
      if (minutes >= 0) row.responseTimes.push(minutes);
    }
    rows.set(key, row);
  }
  const safeCell = (value) => {
    let text = String(value ?? '');
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  const headings = [group, 'Leads', 'Qualified', 'Won', 'Won revenue', 'Pipeline value', 'Median response (minutes)', 'Win rate (%)'];
  const lines = [headings, ...[...rows.values()].map((row) => [row.key, row.leads, row.qualified, row.won, row.wonRevenue, row.pipelineValue, median(row.responseTimes), row.leads ? (row.won / row.leads) * 100 : 0])]
    .map((line) => line.map(safeCell).join(','));
  try {
    const transporter = nodemailer.createTransport({ host: smtpHost, port: smtpPort, secure: smtpPort === 465, auth: { user: smtpUser, pass: smtpPass } });
    await transporter.sendMail({
      from,
      to: email,
      subject: `CRM ${group} report (${range.from.toISOString().slice(0, 10)} to ${range.to.toISOString().slice(0, 10)})`,
      text: `Your filtered CRM report is attached as CSV. Requested by ${req.user.role}.`,
      attachments: [{ filename: 'crm-report.csv', content: lines.join('\\r\\n'), contentType: 'text/csv; charset=utf-8' }],
    });
    return res.json({ sent: true });
  } catch (error) {
    req.log?.error?.({ err: error }, 'Report email delivery failed');
    return res.status(502).json({ error: 'Unable to send the report email' });
  }
});

router.get('/spend', requireRole('admin', 'manager'), async (req, res) => {
  const range = dateRange(req.query);
  if (!range) return res.status(400).json({ error: 'Invalid date range' });
  const spend = await AdSpend.find({ date: { $gte: range.from, $lte: range.to } }).sort({ date: -1 }).limit(500).lean();
  res.json({ spend });
});

router.post('/spend', requireRole('admin', 'manager'), async (req, res) => {
  const parsed = z.object({
    platform: z.string().trim().min(1).max(40),
    campaignId: z.string().trim().max(200).nullable().optional(),
    campaignName: z.string().trim().min(1).max(200),
    adSetId: z.string().trim().max(200).nullable().optional(),
    adSetName: z.string().trim().max(200).nullable().optional(),
    adId: z.string().trim().max(200).nullable().optional(),
    adName: z.string().trim().max(200).nullable().optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    amount: z.number().finite().min(0).max(1_000_000_000),
    currency: z.string().trim().regex(/^[A-Za-z]{3}$/).default('NGN'),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid spend record', details: parsed.error.issues });
  const date = new Date(`${parsed.data.date}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== parsed.data.date) return res.status(400).json({ error: 'Invalid spend date' });
  try {
    const spend = await AdSpend.create({ ...parsed.data, date, createdBy: req.user.id, origin: 'manual' });
    return res.status(201).json({ spend });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ error: 'Spend for this campaign, ad set, ad, and date already exists' });
    throw error;
  }
});

export default router;
