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

export function calculateCommissionMinor(basisMinor, rateBasisPoints) {
  if (!Number.isSafeInteger(basisMinor) || basisMinor < 0 || !Number.isInteger(rateBasisPoints) || rateBasisPoints < 0 || rateBasisPoints > 10000) throw new RangeError('Invalid commission terms');
  const commission = Number((BigInt(basisMinor) * BigInt(rateBasisPoints) + 5000n) / 10000n);
  if (!Number.isSafeInteger(commission)) throw new RangeError('Commission exceeds the supported range');
  return commission;
}
