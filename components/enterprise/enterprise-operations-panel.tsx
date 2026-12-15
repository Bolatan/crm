'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { apiFetch } from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

type Props = { activeKind: string; role: string; onUpdated: () => Promise<void> };
type EnterpriseItem = { id: string; title: string; amountMinor: number; status: string; details?: Record<string, any> };
type ProjectTask = { id: string; title: string; status: string; details?: Record<string, any> };
const fetcher = async (url: string) => {
  const response = await apiFetch(url);
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Could not load records.');
  return result;
};
const toMinor = (value: FormDataEntryValue | null) => Math.round(Number(value || 0) * 100);
const dateNow = () => new Date().toISOString().slice(0, 10);

export function EnterpriseOperationsPanel({ activeKind, role, onUpdated }: Props) {
  const relatedKind = ({ development_project: 'development_project', agro_investment: 'agro_investment', agro_site: 'agro_site', procurement: 'procurement', employee: 'employee', rental: 'rental', invoice: 'invoice', receipt: 'receipt', support_ticket: 'support_ticket', contract: 'contract' } as Record<string, string>)[activeKind];
  const [selectedId, setSelectedId] = useState('');
  const [selectedVendorId, setSelectedVendorId] = useState('');
  const { data, mutate } = useSWR(relatedKind ? `/backend/v1/enterprise?kind=${relatedKind}` : null, fetcher);
  const { data: taskData, mutate: mutateTasks } = useSWR(activeKind === 'development_project' && selectedId ? `/backend/v1/enterprise-operations/development-projects/${selectedId}/tasks` : null, fetcher);
  const { data: agroReturnData, mutate: mutateAgroReturns } = useSWR(activeKind === 'agro_investment' ? '/backend/v1/enterprise?kind=agro_return' : null, fetcher);
  const { data: payrollData, mutate: mutatePayroll } = useSWR(activeKind === 'employee' && role === 'admin' ? '/backend/v1/enterprise?kind=payroll_run' : null, fetcher);
  const { data: vendorData, mutate: mutateVendors } = useSWR(activeKind === 'procurement' ? '/backend/v1/enterprise?kind=procurement_vendor' : null, fetcher);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const records: EnterpriseItem[] = data?.records || [];
  const selected = records.find((record) => record.id === selectedId);
  const tasks: ProjectTask[] = Array.isArray(taskData?.records) ? taskData.records : [];
  const agroReturns: EnterpriseItem[] = Array.isArray(agroReturnData?.records) ? agroReturnData.records : [];
  const payrollRuns: EnterpriseItem[] = Array.isArray(payrollData?.records) ? payrollData.records : [];
  const vendors: EnterpriseItem[] = Array.isArray(vendorData?.records) ? vendorData.records : [];
  const selectedVendor = vendors.find((record) => record.id === selectedVendorId);
  const setOptions = (event: React.ChangeEvent<HTMLSelectElement>) => setSelectedId(event.target.value);

  const submit = async (event: React.FormEvent<HTMLFormElement>, endpoint: string, body: (form: FormData) => Record<string, unknown>) => {
    event.preventDefault();
    setSaving(true);
    setMessage('');
    const form = new FormData(event.currentTarget);
    try {
      const response = await apiFetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body(form)) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not complete this workflow.');
      setMessage('Saved successfully.');
      event.currentTarget.reset();
      await Promise.all([mutate(), mutateTasks(), mutateAgroReturns(), mutateVendors(), onUpdated()]);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not complete this workflow.');
    } finally {
      setSaving(false);
    }
  };

  const fields = (items: Array<{ name: string; label: string; type?: string; required?: boolean; defaultValue?: string; wide?: boolean }>, idPrefix = `ops-${items[0]?.name || 'field'}`) => (
    <div className="grid gap-3 sm:grid-cols-2">
      {items.map((item) => <div className={`grid gap-2 ${item.wide ? 'sm:col-span-2' : ''}`} key={item.name}>
        <Label htmlFor={`${idPrefix}-${item.name}`}>{item.label}</Label>
        {item.wide ? <Textarea id={`${idPrefix}-${item.name}`} name={item.name} required={item.required} maxLength={1000} /> : <Input id={`${idPrefix}-${item.name}`} name={item.name} type={item.type || 'text'} required={item.required} defaultValue={item.defaultValue} min={item.type === 'number' ? '0' : undefined} step={item.type === 'number' ? 'any' : undefined} />}
      </div>)}
    </div>
  );

  let selectorIndex = 0;
  const recordSelector = (label: string) => {
    const selectorId = `ops-record-${selectorIndex++}`;
    return <div className="grid gap-2">
    <Label htmlFor={selectorId}>{label}</Label>
    <select id={selectorId} value={selectedId} onChange={setOptions} className="h-10 rounded-md border border-input bg-background px-3 text-sm" required>
      <option value="">Choose a record</option>
      {records.map((record) => <option key={record.id} value={record.id}>{record.title}</option>)}
    </select>
  </div>;
  };

  const vendorSelector = () => <div className="grid gap-2"><Label htmlFor="ops-vendor-select">Vendor</Label><select id="ops-vendor-select" value={selectedVendorId} onChange={(event) => setSelectedVendorId(event.target.value)} className="h-10 rounded-md border border-input bg-background px-3 text-sm" required><option value="">Choose a vendor</option>{vendors.map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.title}</option>)}</select></div>;

  const formCard = (title: string, description: string, endpoint: string, build: (form: FormData) => Record<string, unknown>, formFields: React.ReactNode, selector?: string) => (
    <Card><CardHeader><CardTitle className="text-base">{title}</CardTitle><p className="text-sm text-muted-foreground">{description}</p></CardHeader><CardContent>
      {selector && recordSelector(selector)}
      <form className="mt-4 flex flex-col gap-4" onSubmit={(event) => void submit(event, endpoint, build)}>
        {formFields}
        <Button type="submit" disabled={saving || Boolean(selector && !selectedId)}>{saving ? 'Saving…' : 'Save workflow'}</Button>
      </form>
    </CardContent></Card>
  );

  const updateTaskStatus = async (task: ProjectTask, status: string) => {
    setSaving(true);
    setMessage('');
    try {
      const response = await apiFetch(`/backend/v1/enterprise-operations/development-tasks/${task.id}/status`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not update task.');
      await Promise.all([mutateTasks(), onUpdated()]);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not update task.');
    } finally {
      setSaving(false);
    }
  };

  const prepareAgroReturn = async () => {
    if (!selectedId) return;
    setSaving(true);
    setMessage('');
    try {
      const response = await apiFetch(`/backend/v1/enterprise-operations/agro-investments/${selectedId}/prepare-return`, { method: 'POST' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not prepare the return.');
      setMessage('Maturity return prepared for independent approval.');
      await Promise.all([mutate(), mutateAgroReturns(), onUpdated()]);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not prepare the return.');
    } finally {
      setSaving(false);
    }
  };

  const approveAgroReturn = async (record: EnterpriseItem) => {
    setSaving(true);
    setMessage('');
    try {
      const response = await apiFetch(`/backend/v1/enterprise-operations/agro-returns/${record.id}/approve`, { method: 'POST' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not approve the return.');
      setMessage('Return approved for payout.');
      await Promise.all([mutateAgroReturns(), mutate(), onUpdated()]);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not approve the return.');
    } finally {
      setSaving(false);
    }
  };

  const toggleContractVisibility = async () => {
    if (!selected || selected.status !== 'signed') return;
    setSaving(true);
    setMessage('');
    try {
      const response = await apiFetch(`/backend/v1/enterprise-operations/contracts/${selected.id}/customer-visibility`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ customerVisible: !Boolean(selected.details?.customerVisible) }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not update buyer visibility.');
      setMessage('Buyer document visibility updated.');
      await Promise.all([mutate(), onUpdated()]);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not update buyer visibility.');
    } finally {
      setSaving(false);
    }
  };

  const updatePayroll = async (record: EnterpriseItem, action: 'approve' | 'pay') => {
    const reference = action === 'pay' ? window.prompt('Enter the confirmed bank payment reference:') : null;
    if (action === 'pay' && !reference?.trim()) return;
    setSaving(true);
    setMessage('');
    try {
      const response = await apiFetch(`/backend/v1/enterprise-operations/payroll-runs/${record.id}/${action}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        ...(action === 'pay' ? { body: JSON.stringify({ reference: reference?.trim(), paidAt: dateNow() }) } : {}),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not update payroll run.');
      setMessage(action === 'pay' ? 'Payroll payment recorded.' : 'Payroll run approved by a separate administrator.');
      await Promise.all([mutatePayroll(), mutate(), onUpdated()]);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not update payroll run.');
    } finally {
      setSaving(false);
    }
  };

  const payrollCard = () => <Card><CardHeader><CardTitle className="text-base">Payroll review</CardTitle><p className="text-sm text-muted-foreground">Draft payroll must be approved by a different administrator before payment can be recorded.</p></CardHeader><CardContent className="flex flex-col gap-3">{payrollRuns.filter((record) => ['draft', 'approved'].includes(record.status || '')).length === 0 ? <p className="text-sm text-muted-foreground">No payroll runs awaiting action.</p> : payrollRuns.filter((record) => ['draft', 'approved'].includes(record.status || '')).map((record) => <div key={record.id} className="flex flex-col gap-2 border-b pb-3 last:border-0 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><p className="truncate text-sm font-medium">{record.title}</p><p className="text-xs text-muted-foreground">{record.status} · NGN {(record.amountMinor / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}</p></div><Button size="sm" variant="outline" disabled={saving} onClick={() => void updatePayroll(record, record.status === 'draft' ? 'approve' : 'pay')}>{record.status === 'draft' ? 'Approve' : 'Record payment'}</Button></div>)}</CardContent></Card>;

  const replySupportTicket = async (event: React.FormEvent<HTMLFormElement>, record: EnterpriseItem) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setSaving(true);
    setMessage('');
    try {
      const response = await apiFetch(`/backend/v1/enterprise-operations/support-requests/${record.id}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: String(form.get('message') || ''), visibility: String(form.get('visibility') || 'customer') }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not send support reply.');
      formElement.reset();
      setMessage('Support reply saved.');
      await Promise.all([mutate(), onUpdated()]);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not send support reply.');
    } finally {
      setSaving(false);
    }
  };

  const changeSupportStatus = async (record: EnterpriseItem, status: string) => {
    setSaving(true);
    setMessage('');
    try {
      const response = await apiFetch(`/backend/v1/enterprise-operations/support-requests/${record.id}/status`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not update support status.');
      setMessage('Support request status updated.');
      await Promise.all([mutate(), onUpdated()]);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not update support status.');
    } finally {
      setSaving(false);
    }
  };

  const supportQueueCard = () => <div className="flex flex-col gap-4">{records.length === 0 ? <Card><CardContent className="py-8 text-sm text-muted-foreground">No buyer support requests yet.</CardContent></Card> : records.map((record) => <Card key={record.id}><CardHeader><div className="flex flex-wrap items-center justify-between gap-2"><div><CardTitle className="text-base">{record.title}</CardTitle><p className="mt-1 text-xs text-muted-foreground">{String(record.details?.category || 'other').replaceAll('_', ' ')} · {record.status.replaceAll('_', ' ')}</p></div><Badge variant="outline">{record.details?.messages?.length || 0} messages</Badge></div></CardHeader><CardContent className="flex flex-col gap-4"><ol aria-label={`Messages for ${record.title}`} className="flex flex-col gap-3">{(record.details?.messages || []).map((entry: Record<string, any>, index: number) => <li key={`${record.id}-${index}`} className="rounded-md border border-border bg-muted p-3"><div className="flex items-center justify-between gap-3"><p className="text-sm font-medium">{entry.senderRole === 'buyer' ? 'Buyer' : entry.senderRole === 'manager' ? 'Manager' : 'Administrator'}{entry.visibility === 'internal' ? ' · Internal' : ''}</p><time className="text-xs text-muted-foreground" dateTime={entry.createdAt}>{entry.createdAt ? new Date(entry.createdAt).toLocaleString('en-NG') : ''}</time></div><p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">{entry.body}</p></li>)}</ol><form onSubmit={(event) => void replySupportTicket(event, record)} className="flex flex-col gap-3"><div className="grid gap-2"><Label htmlFor={`staff-reply-${record.id}`}>Reply or internal note</Label><Textarea id={`staff-reply-${record.id}`} name="message" minLength={2} maxLength={2000} required /></div><div className="grid gap-2"><Label htmlFor={`staff-visibility-${record.id}`}>Visibility</Label><select id={`staff-visibility-${record.id}`} name="visibility" className="h-10 rounded-md border border-input bg-background px-3 text-sm"><option value="customer">Send to buyer</option><option value="internal">Internal note</option></select></div><Button type="submit" variant="outline" disabled={saving}>Save reply</Button></form><div className="flex flex-wrap gap-2">{record.status === 'open' && <Button size="sm" variant="outline" disabled={saving} onClick={() => void changeSupportStatus(record, 'in_progress')}>Start work</Button>}{['open', 'in_progress'].includes(record.status) && <Button size="sm" variant="outline" disabled={saving} onClick={() => void changeSupportStatus(record, 'awaiting_customer')}>Awaiting buyer</Button>}{['open', 'in_progress', 'awaiting_customer'].includes(record.status) && <Button size="sm" variant="outline" disabled={saving} onClick={() => void changeSupportStatus(record, 'resolved')}>Resolve</Button>}{record.status !== 'closed' && <Button size="sm" variant="outline" disabled={saving} onClick={() => void changeSupportStatus(record, 'closed')}>Close</Button>}</div></CardContent></Card>)}</div>;

  const submitVendorBankChange = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedVendorId) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setSaving(true);
    setMessage('');
    try {
      const response = await apiFetch(`/backend/v1/enterprise-operations/procurement-vendors/${selectedVendorId}/bank-changes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bankName: String(form.get('bankName') || ''), bankAccountName: String(form.get('bankAccountName') || ''), bankAccountNumber: String(form.get('bankAccountNumber') || ''), reason: String(form.get('reason') || '') }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not request bank detail change.');
      setMessage('Bank detail change sent for independent approval.');
      formElement.reset();
      await mutateVendors();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not request bank detail change.');
    } finally {
      setSaving(false);
    }
  };

  const approveVendorBankChange = async (vendor: EnterpriseItem) => {
    setSaving(true);
    setMessage('');
    try {
      const response = await apiFetch(`/backend/v1/enterprise-operations/procurement-vendors/${vendor.id}/bank-changes/approve`, { method: 'POST' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not approve vendor bank change.');
      setMessage('Vendor bank details updated after approval.');
      await mutateVendors();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not approve vendor bank change.');
    } finally {
      setSaving(false);
    }
  };

  const ledgerCard = (kind: 'invoice' | 'receipt') => <Card><CardHeader><CardTitle className="text-base">Post to ledger</CardTitle><p className="text-sm text-muted-foreground">Creates a balanced, append-only journal entry. Reposting is blocked.</p></CardHeader><CardContent className="flex flex-col gap-3">{recordSelector(kind === 'invoice' ? 'Issued invoice' : 'Receipt')}{selected && <p className="text-sm text-muted-foreground">{selected.title} · NGN {(selected.amountMinor / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}</p>}<Button disabled={!selectedId || saving} onClick={async () => {
    if (!selectedId) return;
    setSaving(true); setMessage('');
    try {
      const response = await apiFetch(`/backend/v1/enterprise-operations/ledger/post-${kind}/${selectedId}`, { method: 'POST' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Ledger posting failed.');
      setMessage('Posted to the append-only ledger.');
      await Promise.all([mutate(), onUpdated()]);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Ledger posting failed.'); }
    finally { setSaving(false); }
  }}>Post journal</Button></CardContent></Card>;

  let content: React.ReactNode = null;
  if (activeKind === 'contract') content = <Card><CardHeader><CardTitle className="text-base">Buyer document access</CardTitle><p className="text-sm text-muted-foreground">Only signed contracts can be shared with the buyer portal. Every visibility change is audited.</p></CardHeader><CardContent className="flex flex-col gap-3">{recordSelector('Contract')}<p className="text-sm text-muted-foreground">{selected ? selected.status === 'signed' ? selected.details?.customerVisible ? 'Currently visible to the linked buyer.' : 'Currently hidden from the linked buyer.' : 'Sign the contract before enabling buyer access.' : 'Choose a contract to review its portal visibility.'}</p><Button variant="outline" disabled={!selected || selected.status !== 'signed' || saving} onClick={() => void toggleContractVisibility()}>{selected?.details?.customerVisible ? 'Hide from buyer' : 'Share with buyer'}</Button></CardContent></Card>;
  if (activeKind === 'support_ticket') content = supportQueueCard();
  if (activeKind === 'development_project') content = <>
    {selected && <Card><CardHeader><CardTitle className="text-base">Project control</CardTitle></CardHeader><CardContent className="flex flex-col gap-2 text-sm"><p>Budget: NGN {(selected.amountMinor / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}</p><p>Spent: NGN {((selected.details?.spentMinor || 0) / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}</p><p>Progress: {selected.details?.progressPercent ?? 0}%</p></CardContent></Card>}
    {selected && <Card><CardHeader><CardTitle className="text-base">Project tasks</CardTitle></CardHeader><CardContent className="flex flex-col gap-3">{tasks.length === 0 ? <p className="text-sm text-muted-foreground">No tasks planned yet.</p> : tasks.map((task) => { const nextStatus = task.status === 'pending' ? 'in_progress' : task.status === 'in_progress' ? 'completed' : task.status === 'blocked' ? 'pending' : null; return <div key={task.id} className="flex items-center justify-between gap-3 border-b pb-3 last:border-0"><div className="min-w-0"><p className="truncate text-sm font-medium">{task.title}</p><p className="text-xs text-muted-foreground">{task.status.replaceAll('_', ' ')}{task.details?.dueAt ? ` · due ${new Date(task.details.dueAt).toLocaleDateString('en-NG')}` : ''}</p></div>{nextStatus && <Button size="sm" variant="outline" disabled={saving} onClick={() => void updateTaskStatus(task, nextStatus)}>{nextStatus === 'completed' ? 'Complete' : nextStatus === 'in_progress' ? 'Start' : 'Reopen'}</Button>}</div>; })}</CardContent></Card>}
    {formCard('Plan a task', 'Assign an owner, due date and optional task dependencies to this project.', `/backend/v1/enterprise-operations/development-projects/${selectedId}/tasks`, (form) => ({ title: String(form.get('title') || ''), description: String(form.get('description') || '') || undefined, ownerId: String(form.get('ownerId') || '') || undefined, dueAt: String(form.get('dueAt') || '') || undefined }), fields([{ name: 'title', label: 'Task title', required: true }, { name: 'ownerId', label: 'Owner user ID' }, { name: 'dueAt', label: 'Due date', type: 'date' }, { name: 'description', label: 'Description', wide: true }]), 'Development project')}
    {formCard('Log progress', 'Keep a dated progress note; project completion can also be derived from completed tasks.', `/backend/v1/enterprise-operations/development-projects/${selectedId}/progress`, (form) => ({ note: String(form.get('note') || ''), reportedAt: String(form.get('reportedAt') || '') || undefined, progressPercent: form.get('progressPercent') === '' || form.get('progressPercent') === null ? undefined : Number(form.get('progressPercent')) }), fields([{ name: 'note', label: 'Progress update', required: true, wide: true }, { name: 'reportedAt', label: 'Report date', type: 'date' }, { name: 'progressPercent', label: 'Completion (%)', type: 'number' }]), 'Development project')}
    {formCard('Record project cost', 'Costs are recorded against the approved project budget; entries that exceed it are rejected.', `/backend/v1/enterprise-operations/development-projects/${selectedId}/costs`, (form) => ({ description: String(form.get('description') || ''), amountMinor: toMinor(form.get('amount')), reference: String(form.get('reference') || ''), incurredAt: String(form.get('incurredAt') || ''), contractor: String(form.get('contractor') || '') || undefined }), fields([{ name: 'description', label: 'Cost description', required: true }, { name: 'amount', label: 'Amount (₦)', type: 'number', required: true }, { name: 'reference', label: 'Invoice / voucher reference', required: true }, { name: 'incurredAt', label: 'Cost date', type: 'date', required: true }, { name: 'contractor', label: 'Contractor (optional)' }]), 'Development project')}
  </>;
  if (activeKind === 'agro_investment') content = <>
    <Card><CardHeader><CardTitle className="text-base">Prepare maturity return</CardTitle><p className="text-sm text-muted-foreground">Returns are calculated from the saved investment terms on or after maturity, then require a different administrator to approve payout.</p></CardHeader><CardContent className="flex flex-col gap-3">{recordSelector('Investment')}<Button disabled={!selected || selected.status !== 'active' || saving} onClick={() => void prepareAgroReturn()}>Prepare return for approval</Button></CardContent></Card>
    {role === 'admin' && agroReturns.filter((record) => record.status === 'pending').map((record) => <Card key={record.id}><CardHeader><CardTitle className="text-base">Approve investor return</CardTitle><p className="text-sm text-muted-foreground">{record.title}</p></CardHeader><CardContent className="flex flex-col gap-3"><p className="text-sm">Gross payout: NGN {(record.amountMinor / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}</p><Button disabled={saving} onClick={() => void approveAgroReturn(record)}>Approve return</Button></CardContent></Card>)}
    {formCard('Record approved payout', 'Payments are limited to the approved principal-plus-return balance and require a bank reference.', `/backend/v1/enterprise-operations/agro-investments/${selectedId}/payouts`, (form) => ({ amountMinor: toMinor(form.get('amount')), reference: String(form.get('reference') || ''), paidAt: String(form.get('paidAt') || ''), notes: String(form.get('notes') || '') || undefined }), fields([{ name: 'amount', label: 'Payout (₦)', type: 'number', required: true }, { name: 'reference', label: 'Bank reference', required: true }, { name: 'paidAt', label: 'Payout date', type: 'date', required: true, defaultValue: dateNow() }, { name: 'notes', label: 'Notes', wide: true }]), 'Matured investment')}
  </>;
  if (activeKind === 'agro_site') content = <>
    {selected && <Card><CardHeader><CardTitle className="text-base">Plantation summary</CardTitle></CardHeader><CardContent className="flex flex-col gap-2 text-sm"><p>{selected.details?.location} · {selected.details?.areaHectares} hectares</p><p>Operating cost: NGN {((selected.details?.totalCostMinor || 0) / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}</p><p>Harvest: {selected.details?.harvestQuantity || 0} units · proceeds NGN {((selected.details?.harvestProceedsMinor || 0) / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}</p></CardContent></Card>}
    {formCard('Log plantation activity', 'Record planting, maintenance or harvest quantities, costs and proceeds for the selected active site.', `/backend/v1/enterprise-operations/agro-sites/${selectedId}/activities`, (form) => ({ eventType: String(form.get('eventType') || 'planting'), description: String(form.get('description') || ''), eventDate: String(form.get('eventDate') || ''), quantity: Number(form.get('quantity') || 0), costMinor: toMinor(form.get('cost')), saleProceedsMinor: toMinor(form.get('saleProceeds')), notes: String(form.get('notes') || '') || undefined }), <>{fields([{ name: 'description', label: 'Activity description', required: true }, { name: 'eventDate', label: 'Activity date', type: 'date', required: true, defaultValue: dateNow() }, { name: 'quantity', label: 'Quantity / hectares', type: 'number' }])}<div className="grid gap-2"><Label htmlFor="ops-agro-event-type">Activity type</Label><select id="ops-agro-event-type" name="eventType" className="h-10 rounded-md border border-input bg-background px-3 text-sm"><option value="planting">Planting</option><option value="maintenance">Maintenance</option><option value="harvest">Harvest</option></select></div>{fields([{ name: 'cost', label: 'Cost (₦)', type: 'number' }, { name: 'saleProceeds', label: 'Harvest proceeds (₦)', type: 'number' }, { name: 'notes', label: 'Notes', wide: true }])}</>, 'Plantation site')}
  </>;
  if (activeKind === 'procurement') content = <>
    {formCard('Register vendor', 'Store supplier contacts and bank details. Duplicate names or tax IDs are rejected for review.', '/backend/v1/enterprise-operations/procurement-vendors', (form) => ({ vendorName: String(form.get('vendorName') || ''), contactName: String(form.get('contactName') || ''), email: String(form.get('email') || ''), phone: String(form.get('phone') || '') || undefined, taxId: String(form.get('taxId') || '') || undefined, bankName: String(form.get('bankName') || ''), bankAccountName: String(form.get('bankAccountName') || ''), bankAccountNumber: String(form.get('bankAccountNumber') || '') }), fields([{ name: 'vendorName', label: 'Vendor name', required: true }, { name: 'contactName', label: 'Contact name', required: true }, { name: 'email', label: 'Contact email', type: 'email', required: true }, { name: 'phone', label: 'Phone' }, { name: 'taxId', label: 'Tax ID' }, { name: 'bankName', label: 'Bank name', required: true }, { name: 'bankAccountName', label: 'Account name', required: true }, { name: 'bankAccountNumber', label: 'Account number', required: true }]))}
    <Card><CardHeader><CardTitle className="text-base">Vendor bank-change approval</CardTitle><p className="text-sm text-muted-foreground">Bank changes do not take effect until a different user approves them.</p></CardHeader><CardContent className="flex flex-col gap-4">{vendorSelector()}{selectedVendor && <p className="text-sm text-muted-foreground">Current bank: {selectedVendor.details?.bankName} · Account ending {String(selectedVendor.details?.bankAccountNumber || '').slice(-4)}</p>}{selectedVendor?.details?.pendingBankChange?.status === 'pending' && <div className="rounded-md border border-border bg-muted p-3 text-sm"><p>Pending change: {selectedVendor.details.pendingBankChange.bankName} · ending {String(selectedVendor.details.pendingBankChange.bankAccountNumber || '').slice(-4)}</p><p className="mt-1">Reason: {selectedVendor.details.pendingBankChange.reason}</p><Button className="mt-3" size="sm" variant="outline" disabled={saving} onClick={() => void approveVendorBankChange(selectedVendor)}>Approve bank change</Button></div>}{selectedVendor && <form onSubmit={(event) => void submitVendorBankChange(event)} className="flex flex-col gap-4"><div className="grid gap-3 sm:grid-cols-2">{fields([{ name: 'bankName', label: 'New bank name', required: true }, { name: 'bankAccountName', label: 'New account name', required: true }, { name: 'bankAccountNumber', label: 'New account number', required: true }, { name: 'reason', label: 'Reason for change', required: true, wide: true }], 'vendor-bank')}</div><Button type="submit" disabled={saving}>Request bank change</Button></form>}</CardContent></Card>
    {formCard('Receive goods or services', 'Record deliveries against the approved order. An order must be fully received before invoice matching.', `/backend/v1/enterprise-operations/procurements/${selectedId}/receive`, (form) => ({ quantity: Number(form.get('quantity')), reference: String(form.get('reference') || ''), receivedAt: String(form.get('receivedAt') || '') }), fields([{ name: 'quantity', label: 'Quantity received', type: 'number', required: true }, { name: 'reference', label: 'Delivery note reference', required: true }, { name: 'receivedAt', label: 'Received date', type: 'date', required: true, defaultValue: dateNow() }]), 'Purchase order')}
    {formCard('Match vendor invoice', 'Invoice quantity must match the order and the total must fall within the approved tolerance.', `/backend/v1/enterprise-operations/procurements/${selectedId}/match-invoice`, (form) => ({ reference: String(form.get('invoiceReference') || ''), quantity: Number(form.get('invoiceQuantity')), amountMinor: toMinor(form.get('invoiceAmount')), toleranceBasisPoints: Math.round(Number(form.get('tolerance') || 1) * 100) }), fields([{ name: 'invoiceReference', label: 'Vendor invoice reference', required: true }, { name: 'invoiceQuantity', label: 'Invoice quantity', type: 'number', required: true }, { name: 'invoiceAmount', label: 'Invoice total (₦)', type: 'number', required: true }, { name: 'tolerance', label: 'Allowed difference (%)', type: 'number', defaultValue: '1' }]), 'Received purchase')}
    {formCard('Record vendor payment', 'Payment is allowed only after full receipt and a matched invoice.', `/backend/v1/enterprise-operations/procurements/${selectedId}/payments`, (form) => ({ amountMinor: toMinor(form.get('amount')), reference: String(form.get('reference') || ''), paidAt: String(form.get('paidAt') || ''), method: String(form.get('method') || 'bank_transfer') }), <>{fields([{ name: 'amount', label: 'Payment (₦)', type: 'number', required: true }, { name: 'reference', label: 'Payment reference', required: true }, { name: 'paidAt', label: 'Payment date', type: 'date', required: true, defaultValue: dateNow() }])}<div className="grid gap-2"><Label htmlFor="ops-method">Payment method</Label><select id="ops-method" name="method" className="h-10 rounded-md border border-input bg-background px-3 text-sm"><option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option><option value="pos">POS</option><option value="cheque">Cheque</option></select></div></>, 'Matched purchase')}
  </>;
  if (activeKind === 'employee' && role === 'admin') content = <><Card><CardHeader><CardTitle className="text-base">Record attendance</CardTitle><p className="text-sm text-muted-foreground">Attendance is restricted to administrators and duplicate employee/date entries are rejected.</p></CardHeader><CardContent>{recordSelector('Employee')}<form className="mt-4 flex flex-col gap-4" onSubmit={(event) => void submit(event, `/backend/v1/enterprise-operations/employees/${selectedId}/attendance`, (form) => ({ workDate: String(form.get('workDate') || ''), status: String(form.get('status') || 'present'), hours: Number(form.get('hours') || 8), notes: String(form.get('notes') || '') || undefined }))}>{fields([{ name: 'workDate', label: 'Work date', type: 'date', required: true, defaultValue: dateNow() }, { name: 'hours', label: 'Hours worked', type: 'number', defaultValue: '8' }, { name: 'notes', label: 'Notes' }])}<div className="grid gap-2"><Label htmlFor="ops-attendance-status">Attendance status</Label><select id="ops-attendance-status" name="status" className="h-10 rounded-md border border-input bg-background px-3 text-sm"><option value="present">Present</option><option value="absent">Absent</option><option value="leave">Leave</option><option value="holiday">Holiday</option></select></div><Button disabled={saving || !selectedId}>Record attendance</Button></form></CardContent></Card><Card><CardHeader><CardTitle className="text-base">Prepare payroll run</CardTitle><p className="text-sm text-muted-foreground">Pension is calculated from the employee profile. Tax and other deductions are entered by an authorized payroll administrator.</p></CardHeader><CardContent>{recordSelector('Employee')}<form className="mt-4 flex flex-col gap-4" onSubmit={(event) => void submit(event, '/backend/v1/enterprise-operations/payroll-runs', (form) => ({ employeeId: selectedId, period: String(form.get('period') || ''), taxMinor: toMinor(form.get('tax')), otherDeductionsMinor: toMinor(form.get('other')), allowancesMinor: toMinor(form.get('allowances')), notes: String(form.get('notes') || '') || undefined }))}>{fields([{ name: 'period', label: 'Pay period (YYYY-MM)', required: true, defaultValue: dateNow().slice(0, 7) }, { name: 'tax', label: 'Tax deduction (₦)', type: 'number' }, { name: 'other', label: 'Other deductions (₦)', type: 'number' }, { name: 'allowances', label: 'Allowances (₦)', type: 'number' }, { name: 'notes', label: 'Payroll notes', wide: true }])}<Button disabled={saving || !selectedId}>Create draft payroll</Button></form></CardContent></Card></>;
  if (activeKind === 'employee' && role === 'admin' && content) content = <>{content}{payrollCard()}</>;
  if (activeKind === 'rental') content = <><Card><CardHeader><CardTitle className="text-base">Collect rent</CardTitle><p className="text-sm text-muted-foreground">Partial payments are tracked against each lease month and cannot exceed its monthly rent.</p></CardHeader><CardContent>{recordSelector('Active lease')}<form className="mt-4 flex flex-col gap-4" onSubmit={(event) => void submit(event, `/backend/v1/enterprise-operations/rentals/${selectedId}/payments`, (form) => ({ period: String(form.get('period') || ''), amountMinor: toMinor(form.get('amount')), reference: String(form.get('reference') || ''), method: String(form.get('method') || 'bank_transfer'), receivedAt: String(form.get('receivedAt') || '') }))}>{fields([{ name: 'period', label: 'Rent period (YYYY-MM)', required: true, defaultValue: dateNow().slice(0, 7) }, { name: 'amount', label: 'Amount (₦)', type: 'number', required: true }, { name: 'reference', label: 'Receipt / bank reference', required: true }, { name: 'receivedAt', label: 'Received date', type: 'date', required: true, defaultValue: dateNow() }])}<div className="grid gap-2"><Label htmlFor="ops-rent-method">Payment method</Label><select id="ops-rent-method" name="method" className="h-10 rounded-md border border-input bg-background px-3 text-sm"><option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option><option value="pos">POS</option><option value="cheque">Cheque</option></select></div><Button disabled={saving || !selectedId}>Record rent</Button></form></CardContent></Card><Card><CardHeader><CardTitle className="text-base">Open maintenance request</CardTitle><p className="text-sm text-muted-foreground">Requests move through open, assigned, in progress, resolved and closed states.</p></CardHeader><CardContent>{recordSelector('Lease')}<form className="mt-4 flex flex-col gap-4" onSubmit={(event) => void submit(event, `/backend/v1/enterprise-operations/rentals/${selectedId}/maintenance`, (form) => ({ title: String(form.get('title') || ''), description: String(form.get('description') || ''), priority: String(form.get('priority') || 'normal'), requestedAt: new Date().toISOString() }))}>{fields([{ name: 'title', label: 'Request title', required: true }, { name: 'description', label: 'Issue details', required: true, wide: true }])}<div className="grid gap-2"><Label htmlFor="ops-priority">Priority</Label><select id="ops-priority" name="priority" className="h-10 rounded-md border border-input bg-background px-3 text-sm"><option value="normal">Normal</option><option value="low">Low</option><option value="high">High</option><option value="urgent">Urgent</option></select></div><Button disabled={saving || !selectedId}>Create request</Button></form></CardContent></Card></>;
  if (activeKind === 'invoice' || activeKind === 'receipt') content = ledgerCard(activeKind);

  if (!content) return null;
  return <section aria-label="Operational actions" className="flex flex-col gap-4">{message && <p role="status" className="rounded-md border border-border bg-muted px-3 py-2 text-sm">{message}</p>}<div className="flex items-center gap-2"><Badge variant="outline">Workflow controls</Badge>{data?.error && <span role="alert" className="text-xs text-destructive">{data.error.message}</span>}</div>{content}</section>;
}
