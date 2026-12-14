// Pure business rules for sales, payment plans, receipts and receivables.
// Every amount is a whole number of kobo and nothing here touches the database,
// so these rules can be tested exhaustively and reused by routes and jobs.

const DAY_MS = 24 * 60 * 60 * 1000;

export const SALE_STAGES = ['reserved', 'offer_issued', 'deposit_paid', 'agreement_signed', 'fully_paid', 'allocation_issued', 'deed_issued'];
export const AUTO_STAGES = ['deposit_paid', 'fully_paid'];
export const STAGE_LABELS = {
  reserved: 'Plot reserved for you',
  offer_issued: 'Offer letter issued',
  deposit_paid: 'Deposit received',
  agreement_signed: 'Sales agreement signed',
  fully_paid: 'Fully paid, allocation being prepared',
  allocation_issued: 'Allocation letter issued',
  deed_issued: 'Deed issued',
};
export const stageIndex = (stage) => SALE_STAGES.indexOf(stage);

const isKobo = (value) => Number.isSafeInteger(value) && value >= 0;

/** Parse "5,000,000.50", "₦5000000" or 5000000.5 into kobo. Returns null when invalid. */
export function nairaToKobo(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    value = String(value);
  }
  if (typeof value !== 'string') return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.replace(/[\s,\u20A6]|NGN/gi, ''));
  if (!match) return null;
  const kobo = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0') || 0);
  return Number.isSafeInteger(kobo) ? kobo : null;
}

export function formatNaira(kobo) {
  const abs = Math.abs(kobo);
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${kobo < 0 ? '-' : ''}NGN ${whole}.${String(abs % 100).padStart(2, '0')}`;
}

export const startOfUtcDay = (date) => {
  const d = new Date(date);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
};

/** Add whole months in UTC, clamping to the last day (31 Jan + 1 month = 28/29 Feb). */
export function addMonthsUtc(date, months) {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(date.getUTCDate(), lastDay)));
}

/**
 * Build the schedule of amounts and due dates for a sale (US-FIN-01).
 * The lines always add up to the net price. With a deposit, the deposit is line 1 and the
 * balance is split evenly across the installments, any odd kobo going to the last one.
 */
export function buildSchedule({ type = 'installment', netPriceMinor, depositMinor = 0, installments = 1, firstDueDate, intervalMonths = 1 }) {
  if (!isKobo(netPriceMinor) || netPriceMinor < 1) throw new RangeError('Sale price must be a positive whole number of kobo');
  const first = startOfUtcDay(new Date(firstDueDate));
  if (Number.isNaN(first.getTime())) throw new RangeError('A valid first due date is required');
  const line = (seq, kind, label, amountMinor, offsetMonths) => ({
    seq, kind, label, amountMinor, dueDate: addMonthsUtc(first, offsetMonths), paidMinor: 0, status: 'pending', paidAt: null,
  });
  if (type === 'outright') {
    if (depositMinor) throw new RangeError('An outright payment has no deposit');
    return [line(1, 'full', 'Full payment', netPriceMinor, 0)];
  }
  if (type !== 'installment') throw new RangeError('Choose an outright or installment plan');
  if (!Number.isInteger(installments) || installments < 1 || installments > 120) throw new RangeError('Installments must be between 1 and 120');
  if (!Number.isInteger(intervalMonths) || intervalMonths < 1 || intervalMonths > 12) throw new RangeError('The interval must be between 1 and 12 months');
  if (!isKobo(depositMinor)) throw new RangeError('The deposit must be a whole number of kobo');
  const remaining = netPriceMinor - depositMinor;
  if (remaining < installments) throw new RangeError('The balance after the deposit is too small for that many installments');
  const base = Math.floor(remaining / installments);
  const lines = [];
  if (depositMinor > 0) lines.push(line(1, 'deposit', 'Initial deposit', depositMinor, 0));
  for (let i = 0; i < installments; i += 1) {
    const amount = base + (i === installments - 1 ? remaining - base * installments : 0);
    lines.push(line(lines.length + 1, 'installment', `Installment ${i + 1} of ${installments}`, amount, lines.length * intervalMonths));
  }
  return lines;
}

export const outstandingMinor = (installments) => installments.reduce((sum, i) => sum + (i.amountMinor - i.paidMinor), 0);

/**
 * Apply a payment to the earliest unpaid installments first (US-FIN-02). Anything above the
 * installment due flows into the next one, so the excess is visible as a separate allocation line.
 */
export function allocatePayment(installments, amountMinor) {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new RangeError('Payment amount must be a positive whole number of kobo');
  if (amountMinor > outstandingMinor(installments)) throw new RangeError('Payment exceeds the outstanding balance');
  let remaining = amountMinor;
  const allocations = [];
  for (const inst of [...installments].sort((a, b) => a.seq - b.seq)) {
    const due = inst.amountMinor - inst.paidMinor;
    if (due <= 0) continue;
    const applied = Math.min(due, remaining);
    allocations.push({ seq: inst.seq, label: inst.label, amountMinor: applied });
    remaining -= applied;
    if (remaining === 0) break;
  }
  return allocations;
}

export function applyAllocations(installments, allocations, paidAt) {
  const bySeq = new Map(allocations.map((a) => [a.seq, a.amountMinor]));
  return installments.map((inst) => {
    const add = bySeq.get(inst.seq) ?? 0;
    if (!add) return { ...inst };
    const paidMinor = inst.paidMinor + add;
    const settled = paidMinor >= inst.amountMinor;
    return { ...inst, paidMinor, status: settled ? 'paid' : 'partial', paidAt: settled ? paidAt : inst.paidAt ?? null };
  });
}

/** The stage that payments alone justify (US-SLS-03): first line paid, or everything paid. */
export function stageFromPayments(installments) {
  if (!installments.length) return null;
  if (installments.every((i) => i.paidMinor >= i.amountMinor)) return 'fully_paid';
  const first = [...installments].sort((a, b) => a.seq - b.seq)[0];
  return first.paidMinor >= first.amountMinor ? 'deposit_paid' : null;
}

/** Returns a message when a manual stage change is not allowed, otherwise null. */
export function manualStageError({ stage, hasPlan }, target) {
  if (!SALE_STAGES.includes(target)) return 'Unknown stage';
  if (AUTO_STAGES.includes(target)) return 'That stage is set automatically when payments are recorded';
  if (stageIndex(target) <= stageIndex(stage)) return 'A sale can only move forward through its stages';
  if (target === 'offer_issued' && !hasPlan) return 'Create the payment plan before issuing the offer';
  if (target === 'agreement_signed' && stageIndex(stage) < stageIndex('offer_issued')) return 'Issue the offer before the agreement is signed';
  if (target === 'allocation_issued' && stageIndex(stage) < stageIndex('fully_paid')) return 'The sale must be fully paid before an allocation letter is issued';
  if (target === 'deed_issued' && stage !== 'allocation_issued') return 'The allocation letter must be issued before the deed';
  return null;
}

// ---- Discounts (US-SLS-04) ------------------------------------------------------------------
// Limits are in basis points of the list price. The defaults are placeholders: confirm them with
// management and set DISCOUNT_LIMIT_REP_BPS / DISCOUNT_LIMIT_MANAGER_BPS in the environment.

export function discountLimitBps(role, env = process.env) {
  const read = (key, fallback) => {
    const raw = env[key];
    const n = Number(raw);
    return raw === undefined || raw === '' || !Number.isInteger(n) || n < 0 || n > 10000 ? fallback : n;
  };
  if (role === 'admin') return 10000;
  if (role === 'manager') return read('DISCOUNT_LIMIT_MANAGER_BPS', 500);
  return read('DISCOUNT_LIMIT_REP_BPS', 0);
}

export const discountBps = (discountMinor, priceMinor) =>
  discountMinor ? Number((BigInt(discountMinor) * 10000n + BigInt(priceMinor) - 1n) / BigInt(priceMinor)) : 0;

export function evaluateDiscount({ discountMinor, priceMinor, role }, env = process.env) {
  if (!discountMinor) return { status: 'none', bps: 0, requiredRole: null };
  if (discountMinor >= priceMinor) throw new RangeError('A discount must be smaller than the price');
  const bps = discountBps(discountMinor, priceMinor);
  if (bps <= discountLimitBps(role, env)) return { status: 'applied', bps, requiredRole: null };
  return { status: 'pending', bps, requiredRole: bps <= discountLimitBps('manager', env) ? 'manager' : 'admin' };
}

export const canApproveDiscount = (role, bps, env = process.env) =>
  (role === 'manager' || role === 'admin') && bps <= discountLimitBps(role, env);

// ---- Receivables ageing (US-FIN-06) ---------------------------------------------------------

export const AGEING_BUCKETS = ['notDue', 'd0_30', 'd31_60', 'd61_90', 'd90_plus'];
export const daysPastDue = (dueDate, asOf) => Math.floor((startOfUtcDay(asOf) - startOfUtcDay(dueDate)) / DAY_MS);

/** Days since the due date: 0 to 30 includes "due today"; a negative number means not yet due. */
export function ageingBucket(days) {
  if (days < 0) return 'notDue';
  if (days <= 30) return 'd0_30';
  if (days <= 60) return 'd31_60';
  if (days <= 90) return 'd61_90';
  return 'd90_plus';
}

const emptyBuckets = () => Object.fromEntries([...AGEING_BUCKETS, 'totalMinor'].map((key) => [key, 0]));

/** rows: [{ buyerKey, buyerName, estateName, installments }] */
export function buildAgeingReport(rows, asOf) {
  const totals = emptyBuckets();
  const byBuyer = new Map();
  const byEstate = new Map();
  for (const row of rows) {
    for (const inst of row.installments) {
      const outstanding = inst.amountMinor - inst.paidMinor;
      if (outstanding <= 0) continue;
      const bucket = ageingBucket(daysPastDue(inst.dueDate, asOf));
      const add = (map, key, label) => {
        const entry = map.get(key) ?? { key, label, ...emptyBuckets() };
        entry[bucket] += outstanding;
        entry.totalMinor += outstanding;
        map.set(key, entry);
      };
      totals[bucket] += outstanding;
      totals.totalMinor += outstanding;
      add(byBuyer, String(row.buyerKey), row.buyerName);
      add(byEstate, row.estateName || 'Unassigned', row.estateName || 'Unassigned');
    }
  }
  const sorted = (map) => [...map.values()].sort((a, b) => b.totalMinor - a.totalMinor);
  return { asOf, totals, byBuyer: sorted(byBuyer), byEstate: sorted(byEstate) };
}

// ---- Reminders (US-FIN-03) ------------------------------------------------------------------

/** Which reminders are due now, skipping any already sent. Paid installments never remind. */
export function classifyReminders(installments, now, { upcomingDays = 3, escalationDays = 14 } = {}) {
  const actions = [];
  for (const inst of installments) {
    const outstanding = inst.amountMinor - inst.paidMinor;
    if (outstanding <= 0) continue;
    const late = daysPastDue(inst.dueDate, now);
    const sent = inst.reminders ?? {};
    const add = (action) => actions.push({ seq: inst.seq, label: inst.label, dueDate: inst.dueDate, outstandingMinor: outstanding, action });
    if (late <= 0 && -late <= upcomingDays && !sent.upcomingAt) add('upcoming');
    if (late > 0 && !sent.overdueAt) add('overdue');
    if (late > escalationDays && !sent.escalatedAt) add('escalate');
  }
  return actions;
}
