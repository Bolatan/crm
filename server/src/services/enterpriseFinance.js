export function calculateInvoiceAmountMinor(details) {
  if (!Array.isArray(details?.lines) || details.lines.length < 1) throw new RangeError('Invoice needs at least one line');
  const subtotal = details.lines.reduce((sum, line) => {
    const lineMinor = Math.round(Number(line.quantity) * Number(line.unitPriceMinor));
    if (!Number.isSafeInteger(lineMinor) || lineMinor < 0 || !Number.isSafeInteger(sum + lineMinor)) throw new RangeError('Invoice total exceeds the supported range');
    return sum + lineMinor;
  }, 0);
  const discount = Number(details.discountMinor || 0);
  const taxBasisPoints = Number(details.taxBasisPoints || 0);
  if (!Number.isSafeInteger(discount) || discount < 0 || discount > subtotal || !Number.isInteger(taxBasisPoints) || taxBasisPoints < 0 || taxBasisPoints > 10000) throw new RangeError('Invoice discount or tax rate is invalid');
  const taxable = subtotal - discount;
  const tax = Number((BigInt(taxable) * BigInt(taxBasisPoints) + 5000n) / 10000n);
  const total = taxable + tax;
  if (!Number.isSafeInteger(total)) throw new RangeError('Invoice total exceeds the supported range');
  return total;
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
