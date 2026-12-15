export function calculateInvoiceAmountMinor(details) {
  if (!Array.isArray(details?.lines) || details.lines.length < 1) throw new RangeError('Invoice needs at least one line');
  const subtotal = details.lines.reduce((sum, line) => {
    const lineMinor = Math.round(Number(line.quantity) * Number(line.unitPriceMinor));
    if (!Number.isSafeInteger(lineMinor) || lineMinor < 0 || !Number.isSafeInteger(sum + lineMinor)) throw new RangeError('Invoice total exceeds the supported range');
    return sum + lineMinor;
  }, 0);
  const discount = Number(details.discountMinor || 0);
  const vatBasisPoints = Number(details.vatBasisPoints ?? details.taxBasisPoints ?? 0);
  const withholdingTaxBasisPoints = Number(details.withholdingTaxBasisPoints || 0);
  if (!Number.isSafeInteger(discount) || discount < 0 || discount > subtotal || !Number.isInteger(vatBasisPoints) || vatBasisPoints < 0 || vatBasisPoints > 10000 || !Number.isInteger(withholdingTaxBasisPoints) || withholdingTaxBasisPoints < 0 || withholdingTaxBasisPoints > 10000) throw new RangeError('Invoice discount or tax rate is invalid');
  const taxable = subtotal - discount;
  const vatMinor = Number((BigInt(taxable) * BigInt(vatBasisPoints) + 5000n) / 10000n);
  const withholdingTaxMinor = Number((BigInt(taxable) * BigInt(withholdingTaxBasisPoints) + 5000n) / 10000n);
  const total = taxable + vatMinor - withholdingTaxMinor;
  if (!Number.isSafeInteger(total) || total <= 0) throw new RangeError('Invoice total exceeds the supported range');
  return { subtotalMinor: subtotal, discountMinor: discount, taxableMinor: taxable, vatBasisPoints, vatMinor, withholdingTaxBasisPoints, withholdingTaxMinor, totalMinor: total };
}

export function buildInstallmentSchedule(totalMinor, depositMinor, installmentCount, firstDueDate, intervalDays = 30, depositDueDate = firstDueDate) {
  if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0) throw new RangeError('Plan total must be greater than zero');
  if (!Number.isSafeInteger(depositMinor) || depositMinor < 0 || depositMinor >= totalMinor) throw new RangeError('Deposit must be less than the plan total');
  if (!Number.isInteger(installmentCount) || installmentCount < 1 || installmentCount > 60) throw new RangeError('Installment count must be between 1 and 60');
  if (!Number.isInteger(intervalDays) || intervalDays < 1 || intervalDays > 365) throw new RangeError('Installment interval must be between 1 and 365 days');
  const firstDate = new Date(firstDueDate);
  if (!Number.isFinite(firstDate.getTime())) throw new RangeError('First installment date is invalid');
  const remaining = totalMinor - depositMinor;
  const regularAmount = Math.floor(remaining / installmentCount);
  const remainder = remaining % installmentCount;
  const installments = [];
  if (depositMinor > 0) installments.push({ number: 0, label: 'Initial deposit', amountMinor: depositMinor, paidMinor: 0, dueDate: new Date(depositDueDate), status: 'due' });
  for (let index = 0; index < installmentCount; index += 1) {
    const dueDate = new Date(firstDate.getTime());
    dueDate.setUTCDate(dueDate.getUTCDate() + index * intervalDays);
    installments.push({ number: index + 1, label: `Installment ${index + 1}`, amountMinor: regularAmount + (index < remainder ? 1 : 0), paidMinor: 0, dueDate, status: 'due' });
  }
  if (installments.reduce((sum, item) => sum + item.amountMinor, 0) !== totalMinor) throw new RangeError('Installment schedule does not match the plan total');
  return installments;
}

export function calculateCommissionMinor(basisMinor, rateBasisPoints) {
  if (!Number.isSafeInteger(basisMinor) || basisMinor < 0 || !Number.isInteger(rateBasisPoints) || rateBasisPoints < 0 || rateBasisPoints > 10000) throw new RangeError('Invalid commission terms');
  const commission = Number((BigInt(basisMinor) * BigInt(rateBasisPoints) + 5000n) / 10000n);
  if (!Number.isSafeInteger(commission)) throw new RangeError('Commission exceeds the supported range');
  return commission;
}

export function calculateInvestmentReturnMinor(principalMinor, rateBasisPoints) {
  if (!Number.isSafeInteger(principalMinor) || principalMinor < 0 || !Number.isInteger(rateBasisPoints) || rateBasisPoints < 0 || rateBasisPoints > 100000) throw new RangeError('Invalid investment return terms');
  const amount = Number((BigInt(principalMinor) * BigInt(rateBasisPoints) + 5000n) / 10000n);
  if (!Number.isSafeInteger(amount)) throw new RangeError('Investment return exceeds the supported range');
  return amount;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const utcDay = (value) => {
  const date = new Date(value);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
};

export function classifyInvoiceReminders(schedule, now, { upcomingDays = 3, escalationDays = 14 } = {}) {
  const actions = [];
  for (const installment of schedule || []) {
    const amountMinor = Number(installment.amountMinor);
    const paidMinor = Number(installment.paidMinor || 0);
    const outstandingMinor = amountMinor - paidMinor;
    const dueDate = new Date(installment.dueDate);
    if (!Number.isSafeInteger(outstandingMinor) || outstandingMinor <= 0 || !Number.isFinite(dueDate.getTime())) continue;
    const daysLate = Math.floor((utcDay(now) - utcDay(dueDate)) / DAY_MS);
    const sent = installment.reminders || {};
    const add = (action) => actions.push({ number: installment.number, label: installment.label, dueDate: installment.dueDate, outstandingMinor, action });
    if (daysLate <= 0 && -daysLate <= upcomingDays && !sent.upcomingAt) add('upcoming');
    if (daysLate > 0 && !sent.overdueAt) add('overdue');
    if (daysLate > escalationDays && !sent.escalatedAt) add('escalate');
  }
  return actions;
}
