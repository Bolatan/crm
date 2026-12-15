'use client';

import { useCallback, useMemo, useState } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { apiFetch, signOut } from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { EnterpriseOperationsPanel } from '@/components/enterprise/enterprise-operations-panel';
import { ArrowLeft, Building2, BriefcaseBusiness, FileText, HandCoins, Leaf, ReceiptText, Users, Wrench, House, Scale, Landmark, PackagePlus, RefreshCw, LogOut, Plus, ShieldCheck, Headphones } from 'lucide-react';

type Kind = 'estate' | 'property_unit' | 'invoice' | 'contract' | 'commission' | 'legal_document' | 'development_project' | 'agro_investment' | 'agro_site' | 'procurement' | 'employee' | 'rental' | 'support_ticket';
type Field = { name: string; label: string; type?: string; options?: string[]; required?: boolean; wide?: boolean };
type Module = { kind: Kind; label: string; eyebrow: string; description: string; icon: typeof Building2; fields: Field[]; adminOnly?: boolean; managerOnly?: boolean };
type RecordItem = { id: string; kind: Kind | 'receipt'; title: string; status: string; amountMinor: number; paidMinor: number; currency: string; details: Record<string, any>; createdAt: string; dueAt?: string | null };

const modules: Module[] = [
  { kind: 'estate', label: 'Estates', eyebrow: 'Land & inventory', description: 'Manage estate phases and planned unit inventory.', icon: Building2, fields: [{ name: 'location', label: 'Location', required: true }, { name: 'phase', label: 'Phase' }, { name: 'plannedUnits', label: 'Planned units', type: 'number' }] },
  { kind: 'property_unit', label: 'Property units', eyebrow: 'Availability', description: 'Track plots, houses, flats, pricing and availability.', icon: House, fields: [{ name: 'estateName', label: 'Estate name', required: true }, { name: 'unitNumber', label: 'Plot / unit reference', required: true }, { name: 'assetType', label: 'Asset type', options: ['plot', 'house', 'flat', 'commercial'], required: true }, { name: 'priceNaira', label: 'Price (₦)', type: 'number', required: true }, { name: 'areaSqm', label: 'Area (m²)', type: 'number' }, { name: 'bedrooms', label: 'Bedrooms', type: 'number' }] },
  { kind: 'invoice', label: 'Invoices', eyebrow: 'Finance', description: 'Issue NGN invoices with server-calculated totals and tax.', icon: FileText, fields: [{ name: 'invoiceNumber', label: 'Invoice number', required: true }, { name: 'customerName', label: 'Customer', required: true }, { name: 'customerEmail', label: 'Customer email', type: 'email' }, { name: 'issueDate', label: 'Issue date', type: 'date', required: true }, { name: 'dueDate', label: 'Due date', type: 'date', required: true }, { name: 'lineDescription', label: 'Line description', required: true, wide: true }, { name: 'quantity', label: 'Quantity', type: 'number', required: true }, { name: 'unitPriceNaira', label: 'Unit price (₦)', type: 'number', required: true }, { name: 'vatPercent', label: 'VAT (%)', type: 'number' }, { name: 'withholdingPercent', label: 'Withholding tax (%)', type: 'number' }, { name: 'discountNaira', label: 'Discount (₦)', type: 'number' }, { name: 'initialDepositNaira', label: 'Initial deposit (₦)', type: 'number' }, { name: 'installmentCount', label: 'Number of installments', type: 'number', required: true }, { name: 'firstInstallmentDate', label: 'First installment due', type: 'date', required: true }, { name: 'intervalDays', label: 'Days between installments', type: 'number', required: true }] },
  { kind: 'contract', label: 'Contracts', eyebrow: 'Sales & legal', description: 'Track offers, allocations, deeds and lease status.', icon: Scale, fields: [{ name: 'customerName', label: 'Customer', required: true }, { name: 'contractType', label: 'Document type', options: ['offer_letter', 'allocation_letter', 'deed', 'lease', 'other'], required: true }, { name: 'propertyUnitId', label: 'Property unit record ID' }, { name: 'effectiveDate', label: 'Effective date', type: 'date' }, { name: 'expiryDate', label: 'Expiry date', type: 'date' }] },
  { kind: 'commission', label: 'Commissions', eyebrow: 'Sales performance', description: 'Calculate tiered commissions and track payout states.', icon: HandCoins, fields: [{ name: 'agentId', label: 'Agent user ID', required: true }, { name: 'commissionTier', label: 'Commission tier', options: ['standard', 'silver', 'gold', 'marketer'], required: true }, { name: 'basisNaira', label: 'Commission basis (₦)', type: 'number', required: true }, { name: 'ratePercent', label: 'Rate (%)', type: 'number', required: true }] },
  { kind: 'legal_document', label: 'Legal records', eyebrow: 'Verification', description: 'Register title, survey and certificate references.', icon: ShieldCheck, fields: [{ name: 'propertyUnitId', label: 'Property unit ID', required: true }, { name: 'documentType', label: 'Document type', options: ['title', 'survey', 'certificate', 'deed', 'other'], required: true }, { name: 'documentName', label: 'Document name', required: true }, { name: 'documentReference', label: 'Reference number' }, { name: 'notes', label: 'Verification notes', wide: true }] },
  { kind: 'development_project', label: 'Development', eyebrow: 'Projects & costs', description: 'Track contractors, budgets and development milestones.', icon: BriefcaseBusiness, fields: [{ name: 'estateName', label: 'Estate', required: true }, { name: 'contractor', label: 'Contractor' }, { name: 'budgetNaira', label: 'Approved budget (₦)', type: 'number', required: true }, { name: 'milestone', label: 'Current milestone' }, { name: 'targetDate', label: 'Target date', type: 'date' }] },
  { kind: 'agro_investment', label: 'Agro investments', eyebrow: 'Portfolio', description: 'Track principal, target returns and maturity.', icon: Leaf, fields: [{ name: 'projectName', label: 'Project', required: true }, { name: 'investorName', label: 'Investor', required: true }, { name: 'principalNaira', label: 'Principal (₦)', type: 'number', required: true }, { name: 'expectedReturnPercent', label: 'Expected return (%)', type: 'number', required: true }, { name: 'maturityDate', label: 'Maturity date', type: 'date' }] },
  { kind: 'agro_site', label: 'Plantation sites', eyebrow: 'Agro operations', description: 'Track plantation locations, activity and operating costs.', icon: Leaf, fields: [{ name: 'siteName', label: 'Site name', required: true }, { name: 'location', label: 'Location', required: true }, { name: 'areaHectares', label: 'Area (hectares)', type: 'number', required: true }] },
  { kind: 'procurement', label: 'Procurement', eyebrow: 'Vendors & approvals', description: 'Submit and approve vendor purchases.', icon: PackagePlus, fields: [{ name: 'vendorName', label: 'Vendor', required: true }, { name: 'itemDescription', label: 'Item / service', required: true }, { name: 'quantity', label: 'Quantity', type: 'number', required: true }, { name: 'unitPriceNaira', label: 'Unit price (₦)', type: 'number', required: true }, { name: 'neededBy', label: 'Needed by', type: 'date' }] },
  { kind: 'employee', label: 'HR & payroll', eyebrow: 'Restricted', description: 'Restricted employee pay, attendance and review records.', icon: Users, adminOnly: true, fields: [{ name: 'employeeName', label: 'Employee name', required: true }, { name: 'workEmail', label: 'Work email', type: 'email', required: true }, { name: 'department', label: 'Department', required: true }, { name: 'jobTitle', label: 'Job title', required: true }, { name: 'grossPayNaira', label: 'Gross pay (₦)', type: 'number', required: true }, { name: 'pensionPercent', label: 'Pension rate (%)', type: 'number' }, { name: 'attendanceDays', label: 'Attendance days', type: 'number' }] },
  { kind: 'rental', label: 'Rentals', eyebrow: 'Tenancy', description: 'Track tenants, leases, monthly rent and maintenance.', icon: Landmark, fields: [{ name: 'propertyUnitId', label: 'Property unit ID', required: true }, { name: 'tenantName', label: 'Tenant', required: true }, { name: 'tenantEmail', label: 'Tenant email', type: 'email' }, { name: 'monthlyRentNaira', label: 'Monthly rent (₦)', type: 'number', required: true }, { name: 'leaseStart', label: 'Lease start', type: 'date', required: true }, { name: 'leaseEnd', label: 'Lease end', type: 'date', required: true }, { name: 'maintenanceNotes', label: 'Maintenance notes', wide: true }] },
  { kind: 'support_ticket', label: 'Customer support', eyebrow: 'Buyer portal', description: 'Review buyer questions, reply and track resolution.', icon: Headphones, fields: [], managerOnly: true },
];
const money = (minor: number) => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 2 }).format((minor || 0) / 100);
const toMinor = (value: string) => Math.round(Number(value || 0) * 100);
const toBasisPoints = (value: string) => Math.round(Number(value || 0) * 100);
function getNextAction(record: RecordItem) {
  const actions: Record<string, Record<string, { label: string; status: string }>> = {
    contract: { draft: { label: 'Send for review', status: 'review' }, review: { label: 'Mark signed', status: 'signed' } },
    commission: { pending: { label: 'Approve payout', status: 'approved' }, approved: { label: 'Record payout', status: 'paid' } },
    legal_document: { pending: { label: 'Verify document', status: 'verified' }, rejected: { label: 'Reopen review', status: 'pending' } },
    procurement: { requested: { label: 'Approve order', status: 'approved' }, approved: { label: 'Mark ordered', status: 'ordered' } },
    agro_investment: { paused: { label: 'Resume investment', status: 'active' } },
    rental: { current: { label: 'Mark rent due', status: 'due' }, due: { label: 'Mark overdue', status: 'overdue' }, overdue: { label: 'Mark current', status: 'current' } },
  };
  return actions[record.kind]?.[record.status] || null;
}
const jsonFetcher = async (url: string) => {
  const response = await apiFetch(url);
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Request failed.');
  return result;
};

function buildDetails(kind: Kind, values: Record<string, string>) {
  switch (kind) {
    case 'estate': return { location: values.location, phase: values.phase || undefined, plannedUnits: values.plannedUnits ? Number(values.plannedUnits) : undefined };
    case 'property_unit': return { estateName: values.estateName, unitNumber: values.unitNumber, assetType: values.assetType, priceMinor: toMinor(values.priceNaira), areaSqm: values.areaSqm ? Number(values.areaSqm) : undefined, bedrooms: values.bedrooms ? Number(values.bedrooms) : undefined, availability: values.availability || 'available' };
    case 'invoice': return { invoiceNumber: values.invoiceNumber, customerName: values.customerName, customerEmail: values.customerEmail || undefined, issueDate: values.issueDate, dueDate: values.dueDate, lines: [{ description: values.lineDescription, quantity: Number(values.quantity), unitPriceMinor: toMinor(values.unitPriceNaira) }], vatBasisPoints: toBasisPoints(values.vatPercent), withholdingTaxBasisPoints: toBasisPoints(values.withholdingPercent), discountMinor: toMinor(values.discountNaira), initialDepositMinor: toMinor(values.initialDepositNaira), installmentCount: Number(values.installmentCount || 1), firstInstallmentDate: values.firstInstallmentDate || values.dueDate, intervalDays: Number(values.intervalDays || 30) };
    case 'contract': return { customerName: values.customerName, contractType: values.contractType, propertyUnitId: values.propertyUnitId || undefined, opportunityId: values.crmOpportunityId || undefined, effectiveDate: values.effectiveDate || undefined, expiryDate: values.expiryDate || undefined };
    case 'commission': return { agentId: values.agentId, commissionTier: values.commissionTier || 'standard', basisMinor: toMinor(values.basisNaira), rateBasisPoints: toBasisPoints(values.ratePercent) };
    case 'legal_document': return { propertyUnitId: values.propertyUnitId, documentType: values.documentType, documentName: values.documentName, documentReference: values.documentReference || undefined, notes: values.notes || undefined };
    case 'development_project': return { estateName: values.estateName, contractor: values.contractor || undefined, budgetMinor: toMinor(values.budgetNaira), milestone: values.milestone || undefined, targetDate: values.targetDate || undefined };
    case 'agro_investment': return { projectName: values.projectName, investorName: values.investorName, principalMinor: toMinor(values.principalNaira), expectedReturnBasisPoints: toBasisPoints(values.expectedReturnPercent), maturityDate: values.maturityDate || undefined };
    case 'agro_site': return { siteName: values.siteName, location: values.location, areaHectares: Number(values.areaHectares) };
    case 'procurement': return { vendorName: values.vendorName, itemDescription: values.itemDescription, quantity: Number(values.quantity), unitPriceMinor: toMinor(values.unitPriceNaira), neededBy: values.neededBy || undefined };
    case 'employee': return { employeeName: values.employeeName, workEmail: values.workEmail, department: values.department, jobTitle: values.jobTitle, grossPayMinor: toMinor(values.grossPayNaira), pensionBasisPoints: toBasisPoints(values.pensionPercent), attendanceDays: Number(values.attendanceDays || 0) };
    case 'rental': return { propertyUnitId: values.propertyUnitId, tenantName: values.tenantName, tenantEmail: values.tenantEmail || undefined, monthlyRentMinor: toMinor(values.monthlyRentNaira), leaseStart: values.leaseStart, leaseEnd: values.leaseEnd, maintenanceNotes: values.maintenanceNotes || undefined };
    case 'support_ticket': return {};
  }
}

export function EnterpriseHub() {
  const [activeKind, setActiveKind] = useState<Kind>('property_unit');
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [title, setTitle] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const { data: recordData, error: recordError, isLoading: loading, mutate } = useSWR(`/backend/v1/enterprise?kind=${activeKind}`, jsonFetcher);
  const { data: userData } = useSWR('/backend/v1/auth/me', jsonFetcher);
  const role = userData?.user?.role || '';
  const { data: summary } = useSWR('/backend/v1/enterprise/summary', jsonFetcher);
  const { data: receiptData, mutate: mutateReceipts } = useSWR(role === 'admin' || role === 'manager' ? '/backend/v1/enterprise?kind=receipt&reconciliationStatus=pending' : null, jsonFetcher);
  const records: RecordItem[] = Array.isArray(recordData?.records) ? recordData.records : [];
  const module = useMemo(() => modules.find((item) => item.kind === activeKind)!, [activeKind]);
  const visibleModules = modules.filter((item) => (!item.adminOnly || role === 'admin') && (!item.managerOnly || role === 'admin' || role === 'manager'));

  const load = useCallback(async () => {
    setStatusMessage('');
    await mutate();
  }, [mutate]);

  const create = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setStatusMessage('');
    try {
      const response = await apiFetch('/backend/v1/enterprise', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: activeKind, title: title.trim(), details: buildDetails(activeKind, values), linkedLead: values.crmLeadId || undefined, linkedOpportunity: values.crmOpportunityId || undefined }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not save this record.');
      setTitle(''); setValues({}); setShowForm(false);
      await load();
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : 'Could not save this record.');
    } finally {
      setSaving(false);
    }
  };

  const issueInvoice = async (record: RecordItem) => {
    const response = await apiFetch(`/backend/v1/enterprise/${record.id}/status`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'issued' }) });
    if (response.ok) await load();
    else setStatusMessage((await response.json().catch(() => ({}))).error || 'Could not issue invoice.');
  };

  const updateStatus = async (record: RecordItem, status: string) => {
    let url = `/backend/v1/enterprise/${record.id}/status`;
    let method = 'PATCH';
    let body: Record<string, unknown> = { status };
    if (record.kind === 'contract' && status === 'signed') {
      if (!window.confirm('Only continue after the buyer has signed or the signing has been witnessed and recorded.')) return;
      const signerName = window.prompt('Enter the signer’s full name:');
      if (!signerName?.trim()) return;
      const signingReference = window.prompt('Optional signing reference or file reference:');
      url = `/backend/v1/enterprise-operations/contracts/${record.id}/record-signing`;
      method = 'POST';
      body = { signerName: signerName.trim(), signedAt: new Date().toISOString(), signingMethod: 'recorded', ...(signingReference?.trim() ? { signingReference: signingReference.trim() } : {}) };
    }
    if (record.kind === 'commission' && status === 'paid') {
      const paymentReference = window.prompt('Enter the commission payout reference:');
      if (!paymentReference?.trim()) return;
      url = `/backend/v1/enterprise/${record.id}/commission/pay`;
      method = 'POST';
      body = { paymentReference: paymentReference.trim(), paidAt: new Date().toISOString() };
    }
    if (record.kind === 'legal_document' && status === 'verified') {
      if (!window.confirm('Confirm that the title, owner and parcel details have all been checked against the source records.')) return;
      const verificationReference = window.prompt('Enter the verification reference or case number:');
      if (!verificationReference?.trim()) return;
      url = `/backend/v1/enterprise/${record.id}/legal/verify`;
      method = 'POST';
      body = { verificationReference: verificationReference.trim(), checklist: { titleMatches: true, ownerMatches: true, parcelMatches: true } };
    }
    if (record.kind === 'legal_document' && status === 'rejected') {
      const reason = window.prompt('Reason for rejecting this legal record:');
      if (!reason?.trim()) return;
      url = `/backend/v1/enterprise/${record.id}/legal/reject`;
      method = 'POST';
      body = { reason: reason.trim() };
    }
    const response = await apiFetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (response.ok) await load();
    else setStatusMessage((await response.json().catch(() => ({}))).error || 'Could not update record status.');
  };

  const clawbackCommission = async (record: RecordItem) => {
    if (!window.confirm(`Claw back the full ${money(record.amountMinor)} commission? This action is auditable.`)) return;
    const reason = window.prompt('Clawback reason (minimum 5 characters):');
    if (!reason?.trim()) return;
    const response = await apiFetch(`/backend/v1/enterprise/${record.id}/commission/clawback`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: reason.trim() }) });
    if (response.ok) await load();
    else setStatusMessage((await response.json().catch(() => ({}))).error || 'Could not record commission clawback.');
  };

  const reserveUnit = async (record: RecordItem) => {
    const leadId = window.prompt('Enter the CRM lead ID to reserve this unit for:');
    if (!leadId?.trim()) return;
    const opportunityId = window.prompt('Optional: enter the linked CRM opportunity ID, or leave blank:');
    const defaultExpiry = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const expiresAt = window.prompt('Reservation expiry date (YYYY-MM-DD; within 30 days):', defaultExpiry);
    if (!expiresAt) return;
    const response = await apiFetch(`/backend/v1/enterprise/${record.id}/reserve`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leadId: leadId.trim(), ...(opportunityId?.trim() ? { opportunityId: opportunityId.trim() } : {}), expiresAt }),
    });
    if (response.ok) await load();
    else setStatusMessage((await response.json().catch(() => ({}))).error || 'Could not reserve this unit.');
  };

  const extendReservation = async (record: RecordItem) => {
    const currentExpiry = record.details?.reservation?.expiresAt ? new Date(record.details.reservation.expiresAt) : new Date();
    const defaultExpiry = new Date(currentExpiry.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const expiresAt = window.prompt('New reservation expiry date (YYYY-MM-DD; within 30 days):', defaultExpiry);
    if (!expiresAt) return;
    const reason = window.prompt('Reason for extending this reservation:');
    if (!reason?.trim()) return;
    const response = await apiFetch(`/backend/v1/enterprise/${record.id}/reservation/extend`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresAt, reason: reason.trim() }),
    });
    if (response.ok) await load();
    else setStatusMessage((await response.json().catch(() => ({}))).error || 'Could not extend this reservation.');
  };

  const allocateUnit = async (record: RecordItem) => {
    const leadId = window.prompt('Enter the CRM lead ID to allocate this unit to:');
    if (!leadId?.trim()) return;
    const opportunityId = window.prompt('Optional: enter the linked CRM opportunity ID, or leave blank:');
    const response = await apiFetch(`/backend/v1/enterprise/${record.id}/allocate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leadId: leadId.trim(), ...(opportunityId?.trim() ? { opportunityId: opportunityId.trim() } : {}) }),
    });
    if (response.ok) await load();
    else setStatusMessage((await response.json().catch(() => ({}))).error || 'Could not allocate this unit.');
  };

  const reconcileReceipt = async (record: RecordItem) => {
    const receiptReference = window.prompt('Confirm the receipt reference from the bank statement:', record.details?.reference || '');
    if (!receiptReference?.trim()) return;
    const bankStatementReference = window.prompt('Enter the bank statement transaction reference:');
    if (!bankStatementReference?.trim()) return;
    const amountNaira = Number(window.prompt(`Enter the bank statement amount in naira (expected ${money(record.amountMinor)}):`, String(record.amountMinor / 100)));
    if (!Number.isFinite(amountNaira) || amountNaira <= 0 || !Number.isSafeInteger(Math.round(amountNaira * 100))) {
      setStatusMessage('Enter a valid bank statement amount greater than zero.');
      return;
    }
    const valueDate = window.prompt('Bank value date (YYYY-MM-DD):', new Date().toISOString().slice(0, 10));
    if (!valueDate) return;
    const response = await apiFetch(`/backend/v1/enterprise/${record.id}/reconcile-receipt`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ receiptReference: receiptReference.trim(), bankStatementReference: bankStatementReference.trim(), amountMinor: Math.round(amountNaira * 100), valueDate }),
    });
    if (response.ok) {
      await Promise.all([load(), mutateReceipts()]);
    } else {
      setStatusMessage((await response.json().catch(() => ({}))).error || 'Could not reconcile receipt.');
    }
  };

  const recordPayment = async (record: RecordItem) => {
    const amount = window.prompt(`Outstanding: ${money(record.amountMinor - record.paidMinor)}. Enter payment amount in naira:`);
    if (amount === null) return;
    const amountNaira = Number(amount);
    if (!Number.isFinite(amountNaira) || amountNaira <= 0 || !Number.isSafeInteger(Math.round(amountNaira * 100))) {
      setStatusMessage('Enter a valid payment amount greater than zero.');
      return;
    }
    const reference = window.prompt('Enter the bank, POS or receipt reference:');
    if (!reference?.trim()) return;
    const method = window.prompt('Payment method: bank_transfer, cash, pos, or cheque', 'bank_transfer');
    if (!method) return;
    const response = await apiFetch(`/backend/v1/enterprise/${record.id}/receipts`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amountMinor: Math.round(amountNaira * 100), reference: reference.trim(), method, receivedAt: new Date().toISOString() }),
    });
    if (response.ok) await load();
    else setStatusMessage((await response.json().catch(() => ({}))).error || 'Could not record payment.');
  };

  const cancelSale = async (record: RecordItem) => {
    if (!window.confirm(`Cancel ${record.title} and release the unit back to available inventory? Refund recorded payments and void open invoices first.`)) return;
    const reason = window.prompt('Cancellation reason (minimum 5 characters):');
    if (!reason?.trim()) return;
    const response = await apiFetch(`/backend/v1/enterprise/${record.id}/cancel-sale`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: reason.trim() }) });
    if (response.ok) await load();
    else setStatusMessage((await response.json().catch(() => ({}))).error || 'Could not cancel this sale.');
  };

  const transferSale = async (record: RecordItem) => {
    const newLeadId = window.prompt('Enter the new buyer CRM lead ID:');
    if (!newLeadId?.trim()) return;
    const opportunityId = window.prompt('Optional: enter the new buyer opportunity ID, or leave blank:');
    const reason = window.prompt('Transfer reason (minimum 5 characters):');
    if (!reason?.trim()) return;
    const response = await apiFetch(`/backend/v1/enterprise/${record.id}/transfer-sale`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ newLeadId: newLeadId.trim(), ...(opportunityId?.trim() ? { opportunityId: opportunityId.trim() } : {}), reason: reason.trim() }) });
    if (response.ok) await load();
    else setStatusMessage((await response.json().catch(() => ({}))).error || 'Could not transfer this sale.');
  };

  const refundInvoice = async (record: RecordItem) => {
    const amount = window.prompt(`Recorded payments available to refund: ${money(record.paidMinor)}. Enter amount in naira:`);
    if (amount === null) return;
    const amountNaira = Number(amount);
    if (!Number.isFinite(amountNaira) || amountNaira <= 0 || amountNaira * 100 > record.paidMinor) {
      setStatusMessage('Enter a valid refund amount that does not exceed recorded payments.');
      return;
    }
    const reference = window.prompt('Enter the bank or refund reference:');
    if (!reference?.trim()) return;
    const reason = window.prompt('Refund reason (minimum 5 characters):');
    if (!reason?.trim()) return;
    const response = await apiFetch(`/backend/v1/enterprise/${record.id}/refunds`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ amountMinor: Math.round(amountNaira * 100), method: 'bank_transfer', reference: reference.trim(), refundedAt: new Date().toISOString(), reason: reason.trim() }) });
    if (response.ok) await load();
    else setStatusMessage((await response.json().catch(() => ({}))).error || 'Could not record this refund.');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/" aria-label="Back to CRM"><Button variant="outline" size="icon"><ArrowLeft /></Button></Link>
            <div><p className="text-xs font-medium uppercase tracking-[0.16em] text-slate-500">OIK Investments</p><h1 className="text-lg font-semibold">Operations & finance</h1></div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="icon" onClick={() => void load()} disabled={loading} aria-label="Refresh records"><RefreshCw className={loading ? 'animate-spin' : ''} /></Button>
            <Button variant="outline" size="icon" onClick={signOut} aria-label="Sign out"><LogOut /></Button>
          </div>
        </div>
      </header>
      <main className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6 lg:py-8">
        <section className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl"><p className="text-sm font-medium text-slate-500">Enterprise workspace</p><h2 className="mt-1 text-3xl font-semibold tracking-tight">From plot allocation to payment record.</h2><p className="mt-2 text-sm leading-relaxed text-slate-600">One operational layer connected to your sales pipeline. Financial values are kept in kobo internally and displayed in naira.</p></div>
          {!['support_ticket', 'agro_activity'].includes(activeKind) && <Button onClick={() => { setValues(activeKind === 'invoice' ? { installmentCount: '1', intervalDays: '30' } : {}); setTitle(''); setShowForm((open) => !open); }} disabled={role === 'rep'}><Plus data-icon="inline-start" />Add record</Button>}
        </section>
        {role !== 'rep' && <section aria-label="Operational summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Card><CardHeader className="pb-2"><CardTitle className="text-xs font-medium text-slate-500">Invoices outstanding</CardTitle></CardHeader><CardContent><p className="text-xl font-semibold tabular-nums">{summary ? money(summary.invoices?.outstandingMinor || 0) : '—'}</p><p className="mt-1 text-xs text-slate-500">{summary?.invoices?.count || 0} active invoices</p></CardContent></Card>
          <Card><CardHeader className="pb-2"><CardTitle className="text-xs font-medium text-slate-500">Available units</CardTitle></CardHeader><CardContent><p className="text-xl font-semibold tabular-nums">{summary?.inventory?.available ?? '—'}</p><p className="mt-1 text-xs text-slate-500">of {summary?.inventory?.units ?? '—'} listed</p></CardContent></Card>
          <Card><CardHeader className="pb-2"><CardTitle className="text-xs font-medium text-slate-500">Development budgets</CardTitle></CardHeader><CardContent><p className="text-xl font-semibold tabular-nums">{summary ? money(summary.development?.budgetMinor || 0) : '—'}</p><p className="mt-1 text-xs text-slate-500">{summary?.development?.count || 0} projects</p></CardContent></Card>
          <Card><CardHeader className="pb-2"><CardTitle className="text-xs font-medium text-slate-500">Commission pending</CardTitle></CardHeader><CardContent><p className="text-xl font-semibold tabular-nums">{summary ? money(summary.commissions?.pendingMinor || 0) : '—'}</p><p className="mt-1 text-xs text-slate-500">{summary?.commissions?.count || 0} payouts in review</p></CardContent></Card>
        </section>}
        <nav aria-label="Enterprise modules" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {visibleModules.map((item) => {
            const Icon = item.icon;
            const selected = item.kind === activeKind;
            return <button key={item.kind} type="button" onClick={() => { setActiveKind(item.kind); setShowForm(false); }} aria-current={selected ? 'page' : undefined} className={`flex min-h-24 flex-col items-start justify-between rounded-xl border p-3 text-left transition-colors ${selected ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white hover:border-slate-400'}`}><Icon className="size-5" /><span><span className="block text-sm font-semibold">{item.label}</span><span className={`block text-xs ${selected ? 'text-slate-300' : 'text-slate-500'}`}>{item.eyebrow}</span></span></button>;
          })}
        </nav>
        <section className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
          <Card className="overflow-hidden">
            <CardHeader className="flex flex-row items-start justify-between gap-3 border-b bg-white">
              <div><p className="text-xs font-medium uppercase tracking-[0.14em] text-slate-500">{module.eyebrow}</p><CardTitle className="mt-1 text-xl">{module.label}</CardTitle><p className="mt-1 text-sm text-slate-600">{module.description}</p></div>
              <Badge variant="outline">{records.length} records</Badge>
            </CardHeader>
            <CardContent className="p-0">
              {(statusMessage || recordError) && <div role="alert" className="m-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">{statusMessage || recordError?.message}</div>}
              {loading ? <p className="px-5 py-10 text-sm text-slate-500">Loading records…</p> : records.length === 0 ? <div className="px-5 py-12 text-center"><p className="font-medium">No {module.label.toLowerCase()} yet</p><p className="mt-1 text-sm text-slate-500">Create a record to begin building this workspace.</p></div> : <div className="divide-y divide-slate-100">{records.map((record) => <article key={record.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="truncate font-semibold">{record.title}</h3><Badge variant={(record.details?.availability || record.status) === 'paid' || (record.details?.availability || record.status) === 'available' || (record.details?.availability || record.status) === 'verified' ? 'secondary' : 'outline'}>{(record.details?.availability || record.status).replaceAll('_', ' ')}</Badge></div><p className="mt-1 text-xs text-slate-500">{new Date(record.createdAt).toLocaleDateString('en-NG')} {record.details?.customerName ? `· ${record.details.customerName}` : ''} {record.details?.unitNumber ? `· ${record.details.unitNumber}` : ''} {record.status === 'reserved' && record.details?.reservation?.expiresAt ? `· Reserved until ${new Date(record.details.reservation.expiresAt).toLocaleDateString('en-NG')}` : ''}</p></div><div className="flex items-center gap-3">{record.amountMinor > 0 && <div className="text-right"><p className="font-semibold tabular-nums">{money(record.amountMinor)}</p>{record.kind === 'invoice' && <><p className="text-xs text-slate-500">Paid {money(record.paidMinor)} · Due {money(record.amountMinor - record.paidMinor)}</p><p className="text-xs text-slate-500">{record.details?.schedule?.length || 1} scheduled payment{(record.details?.schedule?.length || 1) === 1 ? '' : 's'} · FIFO allocation</p><p className="text-xs text-slate-500">VAT {money(record.details?.vatMinor || 0)} · WHT {money(record.details?.withholdingTaxMinor || 0)}</p></>}</div>}{record.kind === 'contract' && <a className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-3 text-sm font-medium hover:bg-accent hover:text-accent-foreground" href={`/backend/v1/enterprise/${record.id}/document.pdf`}>Download PDF</a>}{record.kind === 'invoice' && record.status === 'draft' && <Button size="sm" variant="outline" onClick={() => void issueInvoice(record)}>Issue</Button>}{record.kind === 'invoice' && ['issued', 'partially_paid'].includes(record.status) && <Button size="sm" variant="outline" onClick={() => void recordPayment(record)}>Record payment</Button>}{record.kind === 'invoice' && record.paidMinor > 0 && role !== 'rep' && <Button size="sm" variant="outline" onClick={() => void refundInvoice(record)}>Record refund</Button>}{record.kind === 'property_unit' && ['reserved', 'allocated', 'sold'].includes(record.details?.availability || record.status) && role !== 'rep' && <Button size="sm" variant="outline" onClick={() => void cancelSale(record)}>Cancel sale</Button>}{record.kind === 'property_unit' && ['allocated', 'sold'].includes(record.details?.availability || record.status) && role !== 'rep' && <Button size="sm" variant="outline" onClick={() => void transferSale(record)}>Transfer</Button>}{record.kind === 'property_unit' && record.details?.availability === 'available' && <Button size="sm" variant="outline" onClick={() => void reserveUnit(record)}>Reserve</Button>}{record.kind === 'property_unit' && record.details?.availability === 'available' && role !== 'rep' && <Button size="sm" variant="outline" onClick={() => void allocateUnit(record)}>Allocate now</Button>}{record.kind === 'property_unit' && record.details?.availability === 'reserved' && ['admin', 'manager'].includes(role) && <Button size="sm" variant="outline" onClick={() => void extendReservation(record)}>Extend reservation</Button>}{getNextAction(record) && <Button size="sm" variant="outline" onClick={() => void updateStatus(record, getNextAction(record)!.status)}>{getNextAction(record)!.label}</Button>}{record.kind === 'commission' && ['approved', 'paid'].includes(record.status) && <Button size="sm" variant="outline" onClick={() => void clawbackCommission(record)}>Claw back</Button>}{record.kind === 'legal_document' && record.status === 'pending' && <Button size="sm" variant="outline" onClick={() => void updateStatus(record, 'rejected')}>Reject</Button>}</div></article>)}</div>}
            </CardContent>
          </Card>
          <aside className="flex flex-col gap-4">
            {role !== 'rep' && <EnterpriseOperationsPanel key={activeKind} activeKind={activeKind} role={role} onUpdated={load} />}
            {showForm && <Card><CardHeader><CardTitle className="text-base">New {module.label.slice(0, -1)}</CardTitle></CardHeader><CardContent><form onSubmit={create} className="flex flex-col gap-4"><div className="grid gap-2"><Label htmlFor="record-title">Record title</Label><Input id="record-title" required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Cedar Grove — Block A" /></div><div className="grid gap-3 sm:grid-cols-2">{module.fields.map((field) => <div key={field.name} className={`grid gap-2 ${field.wide ? 'sm:col-span-2' : ''}`}><Label htmlFor={`field-${field.name}`}>{field.label}</Label>{field.options ? <Select value={values[field.name] || ''} onValueChange={(value) => setValues((current) => ({ ...current, [field.name]: value }))}><SelectTrigger id={`field-${field.name}`}><SelectValue placeholder="Choose" /></SelectTrigger><SelectContent>{field.options.map((option) => <SelectItem value={option} key={option}>{option.replaceAll('_', ' ')}</SelectItem>)}</SelectContent></Select> : field.wide && field.name === 'notes' || field.name === 'maintenanceNotes' ? <Textarea id={`field-${field.name}`} required={field.required} maxLength={1000} value={values[field.name] || ''} onChange={(event) => setValues((current) => ({ ...current, [field.name]: event.target.value }))} /> : <Input id={`field-${field.name}`} required={field.required} type={field.type || 'text'} min={field.type === 'number' ? '0' : undefined} step={field.type === 'number' ? 'any' : undefined} value={values[field.name] || ''} onChange={(event) => setValues((current) => ({ ...current, [field.name]: event.target.value }))} />}</div>)}</div><div className="grid gap-2"><Label htmlFor="crm-lead-id">Linked CRM lead ID (optional)</Label><Input id="crm-lead-id" value={values.crmLeadId || ''} onChange={(event) => setValues((current) => ({ ...current, crmLeadId: event.target.value }))} /></div><div className="grid gap-2"><Label htmlFor="crm-opportunity-id">Linked CRM opportunity ID (optional)</Label><Input id="crm-opportunity-id" value={values.crmOpportunityId || ''} onChange={(event) => setValues((current) => ({ ...current, crmOpportunityId: event.target.value }))} /></div><div className="flex gap-2"><Button type="submit" disabled={saving} className="flex-1">{saving ? 'Saving…' : 'Save record'}</Button><Button type="button" variant="outline" onClick={() => setShowForm(false)}>Cancel</Button></div></form></CardContent></Card>}
            <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><ReceiptText className="size-4" />Finance controls</CardTitle></CardHeader><CardContent className="flex flex-col gap-3 text-sm text-slate-600"><p>Invoices are issued from draft and payments are recorded manually against the outstanding balance.</p><p>Refunds reverse recorded payment allocations; sales cannot be cancelled or transferred while invoices remain open or paid.</p><p>Invoice installment reminders run daily, with manager escalation for long-overdue balances. Buyer delivery uses the configured payment notification webhook.</p><p>Commission payouts and legal verification require payment or source-record references.</p><Badge variant="outline" className="w-fit">Payment links deferred</Badge></CardContent></Card>
            {(role === 'admin' || role === 'manager') && <Card><CardHeader><CardTitle className="text-base">Unmatched receipts</CardTitle></CardHeader><CardContent className="flex flex-col gap-3">{(receiptData?.records || []).length === 0 ? <p className="text-sm text-slate-500">No receipts waiting for reconciliation.</p> : (receiptData.records as RecordItem[]).slice(0, 8).map((receipt) => <div key={receipt.id} className="flex items-center justify-between gap-3 border-b pb-3 last:border-0"><div className="min-w-0"><p className="truncate text-sm font-medium">{receipt.details?.reference}</p><p className="text-xs text-slate-500">{money(receipt.amountMinor)}</p></div><Button size="sm" variant="outline" onClick={() => void reconcileReceipt(receipt)}>Match</Button></div>)}</CardContent></Card>}
            <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><Wrench className="size-4" />Workspace notes</CardTitle></CardHeader><CardContent className="flex flex-col gap-3 text-sm leading-relaxed text-slate-600"><p>Legal records store document names and verification references only. No document files are uploaded or stored.</p><p>Employee records are restricted to administrators. Reps can only view property and development inventory.</p><Link href="/sales-pipeline" className="font-medium text-slate-900 underline underline-offset-4">Open sales pipeline</Link><Link href="/enterprise/portal-access" className="font-medium text-slate-900 underline underline-offset-4">Manage buyer invitations</Link><Link href="/portal" className="font-medium text-slate-900 underline underline-offset-4">Open buyer portal</Link></CardContent></Card>
          </aside>
        </section>
      </main>
    </div>
  );
}
