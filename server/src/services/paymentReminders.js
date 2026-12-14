import Sale from '../models/Sale.js';
import User from '../models/User.js';
import Alert from '../models/Alert.js';
import { classifyReminders } from './salesFinance.js';
import { sendPaymentEvent } from './paymentEvents.js';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import EnterpriseAudit from '../models/EnterpriseAudit.js';
import { classifyInvoiceReminders } from './enterpriseFinance.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const FLAGS = { upcoming: 'upcomingAt', overdue: 'overdueAt', escalate: 'escalatedAt' };
const EVENTS = { upcoming: 'payment.reminder', overdue: 'payment.overdue', escalate: 'payment.escalated' };

const intEnv = (env, key, fallback) => {
  const n = Number(env[key]);
  return env[key] === undefined || env[key] === '' || !Number.isInteger(n) || n < 0 || n > 365 ? fallback : n;
};

/**
 * Daily job (US-FIN-03): reminders before a due date, an overdue notice after it, and a manager
 * alert once an installment is late beyond the escalation threshold. Each reminder is claimed with a
 * conditional update first, so running the job twice never sends the same reminder twice.
 */
export async function runEnterpriseInvoiceReminders({ now = new Date(), env = process.env } = {}) {
  const options = {
    upcomingDays: intEnv(env, 'ENTERPRISE_PAYMENT_REMINDER_DAYS_BEFORE', 3),
    escalationDays: intEnv(env, 'ENTERPRISE_PAYMENT_ESCALATION_DAYS', 14),
  };
  const horizon = new Date(now.getTime() + (options.upcomingDays + 1) * DAY_MS);
  const invoices = await EnterpriseRecord.find({
    kind: 'invoice',
    status: { $in: ['issued', 'partially_paid'] },
    'details.schedule': { $elemMatch: { status: { $ne: 'paid' }, dueDate: { $lte: horizon } } },
  }).limit(5000).lean();
  const managers = await User.find({ active: true, role: { $in: ['admin', 'manager'] } }).select('_id').lean();
  const counts = { upcoming: 0, overdue: 0, escalate: 0 };
  const events = [];
  const alerts = [];
  for (const invoice of invoices) {
    for (const action of classifyInvoiceReminders(invoice.details?.schedule, now, options)) {
      const flag = FLAGS[action.action];
      const claimed = await EnterpriseRecord.updateOne(
        {
          _id: invoice._id,
          kind: 'invoice',
          status: { $in: ['issued', 'partially_paid'] },
          details: { $exists: true },
          'details.schedule': { $elemMatch: { number: action.number, status: { $ne: 'paid' }, [`reminders.${flag}`]: null } },
        },
        { $set: { [`details.schedule.$.reminders.${flag}`]: now, updatedBy: invoice.updatedBy || invoice.createdBy } },
      );
      if (claimed.modifiedCount !== 1) continue;
      counts[action.action] += 1;
      const event = {
        type: EVENTS[action.action],
        invoiceId: String(invoice._id),
        invoiceNumber: invoice.details?.invoiceNumber,
        customer: { name: invoice.details?.customerName, email: invoice.details?.customerEmail },
        installment: { number: action.number, label: action.label, dueDate: action.dueDate, outstandingMinor: action.outstandingMinor },
      };
      events.push(event);
      await EnterpriseAudit.create({
        recordId: invoice._id,
        kind: 'invoice',
        action: action.action === 'escalate' ? 'invoice_reminder_escalated' : 'invoice_reminder_sent',
        actor: invoice.updatedBy || invoice.createdBy,
        amountMinor: action.outstandingMinor,
        reason: `${action.action}:${action.number}`,
        after: { reminderType: action.action, installmentNumber: action.number, sentAt: now },
      });
      if (action.action === 'escalate') {
        for (const manager of managers) {
          alerts.push({
            type: 'payment_overdue', severity: 'critical', userId: manager._id,
            title: 'Invoice installment overdue beyond the threshold',
            message: `${invoice.details?.customerName || 'A customer'} (${invoice.details?.invoiceNumber || invoice.title}) has an installment more than ${options.escalationDays} days overdue.`,
            actionUrl: `/enterprise?invoice=${invoice._id}`,
          });
        }
      }
    }
  }
  if (alerts.length) await Alert.insertMany(alerts);
  const delivered = events.length ? await sendPaymentEvent('payment.enterprise_reminders', { reminders: events }, env) : null;
  return { checked: invoices.length, upcoming: counts.upcoming, overdue: counts.overdue, escalated: counts.escalate, delivered };
}

export async function runPaymentReminders({ now = new Date(), env = process.env } = {}) {
  const options = {
    upcomingDays: intEnv(env, 'PAYMENT_REMINDER_DAYS_BEFORE', 3),
    escalationDays: intEnv(env, 'PAYMENT_ESCALATION_DAYS', 14),
  };
  const horizon = new Date(now.getTime() + (options.upcomingDays + 1) * DAY_MS);
  const sales = await Sale.find({
    status: 'active',
    installments: { $elemMatch: { status: { $ne: 'paid' }, dueDate: { $lte: horizon } } },
  }).limit(5000).lean();
  const managers = await User.find({ active: true, role: { $in: ['admin', 'manager'] } }).select('_id').lean();
  const counts = { upcoming: 0, overdue: 0, escalate: 0 };
  const events = [];
  const alerts = [];
  for (const sale of sales) {
    for (const action of classifyReminders(sale.installments, now, options)) {
      const flag = FLAGS[action.action];
      const claimed = await Sale.updateOne(
        { _id: sale._id, installments: { $elemMatch: { seq: action.seq, [`reminders.${flag}`]: null } } },
        { $set: { [`installments.$.reminders.${flag}`]: now } },
      );
      if (claimed.modifiedCount !== 1) continue;
      counts[action.action] += 1;
      events.push({
        type: EVENTS[action.action],
        saleId: String(sale._id),
        saleNumber: sale.saleNumber,
        buyer: { name: sale.customerName, email: sale.customerEmail, phone: sale.customerPhone },
        installment: { seq: action.seq, label: action.label, dueDate: action.dueDate, outstandingMinor: action.outstandingMinor },
      });
      if (action.action === 'escalate') {
        for (const manager of managers) {
          alerts.push({
            type: 'payment_overdue',
            severity: 'critical',
            userId: manager._id,
            leadId: sale.lead,
            title: 'Payment overdue beyond the threshold',
            message: `${sale.customerName} (${sale.saleNumber}) has an installment more than ${options.escalationDays} days overdue.`,
            actionUrl: `/enterprise?sale=${sale._id}`,
          });
        }
      }
    }
  }
  if (alerts.length) await Alert.insertMany(alerts);
  const delivered = events.length ? await sendPaymentEvent('payment.reminders', { reminders: events }, env) : null;
  return { checked: sales.length, upcoming: counts.upcoming, overdue: counts.overdue, escalated: counts.escalate, delivered };
}
