// Editing is intentionally separate from approval, receipt, sale and price-change workflows.
import { DomainError } from './domainError.js';
import { buildInstallmentSchedule, calculateCommissionMinor, calculateInvoiceAmountMinor } from './enterpriseFinance.js';

const policies = {
  estate: { states: ['active'], fields: ['location', 'phase', 'plannedUnits'] },
  property_unit: { states: ['available'], fields: ['estateName', 'assetType', 'areaSqm', 'bedrooms'] },
  invoice: { states: ['draft'], fields: ['invoiceNumber', 'customerName', 'customerEmail', 'issueDate', 'dueDate', 'lines', 'vatBasisPoints', 'withholdingTaxBasisPoints', 'discountMinor', 'initialDepositMinor', 'installmentCount', 'firstInstallmentDate', 'intervalDays'] },
  contract: { states: ['draft'], fields: ['customerName', 'contractType', 'effectiveDate', 'expiryDate'] },
  commission: { states: ['pending'], fields: ['agentId', 'commissionTier', 'basisMinor', 'rateBasisPoints'] },
  legal_document: { states: ['pending'], fields: ['propertyUnitId', 'documentType', 'documentName', 'documentReference', 'notes'] },
  development_project: { states: ['active'], fields: ['estateName', 'contractor', 'budgetMinor', 'spentMinor', 'milestone', 'targetDate'] },
  agro_investment: { states: ['active'], fields: ['projectName', 'investorName', 'principalMinor', 'expectedReturnBasisPoints', 'maturityDate'] },
  procurement: { states: ['requested'], fields: ['vendorName', 'itemDescription', 'quantity', 'unitPriceMinor', 'neededBy'] },
  employee: { states: ['active'], fields: ['employeeName', 'workEmail', 'department', 'jobTitle', 'grossPayMinor', 'pensionBasisPoints', 'attendanceDays'] },
  rental: { states: ['current'], fields: ['propertyUnitId', 'tenantName', 'tenantEmail', 'monthlyRentMinor', 'leaseStart', 'leaseEnd', 'maintenanceNotes'] },
};

export function enterpriseEditProblem(record, role) {
  if (!['admin', 'manager'].includes(role) || (record.kind === 'employee' && role !== 'admin')) return 'You do not have permission to edit this record.';
  if (!Object.hasOwn(policies, record.kind) || record.deletedAt) return 'This record cannot be edited here.';
  const details = record.details || {};
  if (details.ownerId || (record.kind === 'estate' && details.code) || (record.kind === 'property_unit' && details.estateId)) return 'Use the controlled OiK workspace to edit this record.';
  if (!policies[record.kind].states.includes(record.status) || Number(record.paidMinor || 0) !== 0) return 'This record is locked in its current workflow state.';
  if (record.kind === 'property_unit' && details.availability !== 'available') return 'Only available units can be edited.';
  const statusField = { contract: 'status', commission: 'payoutStatus', legal_document: 'verificationStatus', procurement: 'approvalStatus', agro_investment: 'payoutStatus', rental: 'rentStatus' }[record.kind];
  if (statusField && details[statusField] && details[statusField] !== record.status) return 'The workflow status needs reconciliation before editing.';
  if (record.kind === 'invoice' && Array.isArray(details.schedule) && details.schedule.some(row => Number(row?.paidMinor || 0) !== 0)) return 'An invoice with recorded payment allocations cannot be edited.';
  return null;
}

/** Input to the existing kind-specific create validator: only form fields, plus immutable stock price. */
export function prepareEnterpriseEdit(record, input) {
  const policy = Object.hasOwn(policies, record.kind) && policies[record.kind];
  if (!policy || !input || typeof input !== 'object' || Array.isArray(input)) throw new DomainError(400, 'Invalid record details.');
  for (const key of Object.keys(input)) {
    if (record.kind === 'property_unit' && key === 'unitNumber' && input[key] === record.details?.unitNumber) continue;
    if (!policy.fields.includes(key)) throw new DomainError(400, 'This field cannot be edited: ' + key);
  }
  const candidate = { ...input };
  if (record.kind === 'property_unit') {
    candidate.unitNumber = record.details?.unitNumber;
    candidate.priceMinor = record.amountMinor;
    candidate.availability = 'available';
  }
  return candidate;
}

/** Preserve every non-form field, clear omitted optional fields, recalculate only editable financial terms. */
export function applyEnterpriseEdit(record, validated) {
  const policy = policies[record.kind];
  const details = { ...(record.details || {}) };
  for (const field of policy.fields) {
    if (validated[field] === undefined) delete details[field];
    else details[field] = validated[field];
  }
  let amountMinor = record.amountMinor;
  try {
    switch (record.kind) {
      case 'invoice': {
        const tax = calculateInvoiceAmountMinor(details);
        Object.assign(details, tax);
        // An invoice edit stores the canonical VAT rate, not a stale legacy tax alias.
        delete details.taxBasisPoints;
        amountMinor = tax.totalMinor;
        details.schedule = buildInstallmentSchedule(amountMinor, details.initialDepositMinor, details.installmentCount, details.firstInstallmentDate || details.dueDate, details.intervalDays, details.issueDate);
        break;
      }
      case 'commission': amountMinor = calculateCommissionMinor(details.basisMinor, details.rateBasisPoints); break;
      case 'development_project': amountMinor = details.budgetMinor; break;
      case 'agro_investment': amountMinor = details.principalMinor; break;
      case 'procurement': amountMinor = Math.round(details.quantity * details.unitPriceMinor); break;
      case 'employee': amountMinor = details.grossPayMinor; break;
      case 'rental': amountMinor = details.monthlyRentMinor; break;
    }
  } catch (error) {
    throw new DomainError(422, error.message);
  }
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) throw new DomainError(422, 'Amount exceeds the supported range.');
  return { details, amountMinor };
}
