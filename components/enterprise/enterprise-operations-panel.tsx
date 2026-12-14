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
type EnterpriseItem = { id: string; title: string; amountMinor: number; details?: Record<string, any> };
const fetcher = async (url: string) => {
  const response = await apiFetch(url);
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Could not load records.');
  return result;
};
const toMinor = (value: FormDataEntryValue | null) => Math.round(Number(value || 0) * 100);
const dateNow = () => new Date().toISOString().slice(0, 10);

export function EnterpriseOperationsPanel({ activeKind, role, onUpdated }: Props) {
  const relatedKind = ({ development_project: 'development_project', agro_investment: 'agro_investment', procurement: 'procurement', employee: 'employee', rental: 'rental', invoice: 'invoice', receipt: 'receipt' } as Record<string, string>)[activeKind];
  const { data, mutate } = useSWR(relatedKind ? `/backend/v1/enterprise?kind=${relatedKind}` : null, fetcher);
  const [selectedId, setSelectedId] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const records: EnterpriseItem[] = data?.records || [];
  const selected = records.find((record) => record.id === selectedId);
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
      await Promise.all([mutate(), onUpdated()]);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not complete this workflow.');
    } finally {
      setSaving(false);
    }
  };

  const fields = (items: Array<{ name: string; label: string; type?: string; required?: boolean; defaultValue?: string; wide?: boolean }>) => (
    <div className="grid gap-3 sm:grid-cols-2">
      {items.map((item) => <div className={`grid gap-2 ${item.wide ? 'sm:col-span-2' : ''}`} key={item.name}>
        <Label htmlFor={`ops-${item.name}`}>{item.label}</Label>
        {item.wide ? <Textarea id={`ops-${item.name}`} name={item.name} required={item.required} maxLength={1000} /> : <Input id={`ops-${item.name}`} name={item.name} type={item.type || 'text'} required={item.required} defaultValue={item.defaultValue} min={item.type === 'number' ? '0' : undefined} step={item.type === 'number' ? 'any' : undefined} />}
      </div>)}
    </div>
  );

  const recordSelector = (label: string) => <div className="grid gap-2">
    <Label htmlFor="ops-record">{label}</Label>
    <select id="ops-record" value={selectedId} onChange={setOptions} className="h-10 rounded-md border border-input bg-background px-3 text-sm" required>
      <option value="">Choose a record</option>
      {records.map((record) => <option key={record.id} value={record.id}>{record.title}</option>)}
    </select>
  </div>;

  const formCard = (title: string, description: string, endpoint: string, build: (form: FormData) => Record<string, unknown>, formFields: React.ReactNode, selector?: string) => (
    <Card><CardHeader><CardTitle className="text-base">{title}</CardTitle><p className="text-sm text-muted-foreground">{description}</p></CardHeader><CardContent>
      {selector && recordSelector(selector)}
      <form className="mt-4 flex flex-col gap-4" onSubmit={(event) => void submit(event, endpoint, build)}>
        {formFields}
        <Button type="submit" disabled={saving || Boolean(selector && !selectedId)}>{saving ? 'Saving…' : 'Save workflow'}</Button>
      </form>
    </CardContent></Card>
  );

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
  if (activeKind === 'development_project') content = formCard('Record project cost', 'Costs are recorded against the approved project budget; entries that exceed it are rejected.', `/backend/v1/enterprise-operations/development-projects/${selectedId}/costs`, (form) => ({ description: String(form.get('description') || ''), amountMinor: toMinor(form.get('amount')), reference: String(form.get('reference') || ''), incurredAt: String(form.get('incurredAt') || ''), contractor: String(form.get('contractor') || '') || undefined }), fields([{ name: 'description', label: 'Cost description', required: true }, { name: 'amount', label: 'Amount (₦)', type: 'number', required: true }, { name: 'reference', label: 'Invoice / voucher reference', required: true }, { name: 'incurredAt', label: 'Cost date', type: 'date', required: true }, { name: 'contractor', label: 'Contractor (optional)' }]), 'Development project');
  if (activeKind === 'agro_investment') content = formCard('Record investor payout', 'Payouts require a matured investment and cannot exceed principal plus the configured expected return.', `/backend/v1/enterprise-operations/agro-investments/${selectedId}/payouts`, (form) => ({ amountMinor: toMinor(form.get('amount')), reference: String(form.get('reference') || ''), paidAt: String(form.get('paidAt') || ''), notes: String(form.get('notes') || '') || undefined }), fields([{ name: 'amount', label: 'Payout (₦)', type: 'number', required: true }, { name: 'reference', label: 'Bank reference', required: true }, { name: 'paidAt', label: 'Payout date', type: 'date', required: true, defaultValue: dateNow() }, { name: 'notes', label: 'Notes', wide: true }]), 'Matured investment');
  if (activeKind === 'procurement') content = formCard('Record vendor payment', 'Payments are limited to the approved purchase balance and must have a payment reference.', `/backend/v1/enterprise-operations/procurements/${selectedId}/payments`, (form) => ({ amountMinor: toMinor(form.get('amount')), reference: String(form.get('reference') || ''), paidAt: String(form.get('paidAt') || ''), method: String(form.get('method') || 'bank_transfer') }), <>{fields([{ name: 'amount', label: 'Payment (₦)', type: 'number', required: true }, { name: 'reference', label: 'Payment reference', required: true }, { name: 'paidAt', label: 'Payment date', type: 'date', required: true, defaultValue: dateNow() }])}<div className="grid gap-2"><Label htmlFor="ops-method">Payment method</Label><select id="ops-method" name="method" className="h-10 rounded-md border border-input bg-background px-3 text-sm"><option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option><option value="pos">POS</option><option value="cheque">Cheque</option></select></div></>, 'Approved / ordered purchase');
  if (activeKind === 'employee' && role === 'admin') content = <><Card><CardHeader><CardTitle className="text-base">Record attendance</CardTitle><p className="text-sm text-muted-foreground">Attendance is restricted to administrators and duplicate employee/date entries are rejected.</p></CardHeader><CardContent>{recordSelector('Employee')}<form className="mt-4 flex flex-col gap-4" onSubmit={(event) => void submit(event, `/backend/v1/enterprise-operations/employees/${selectedId}/attendance`, (form) => ({ workDate: String(form.get('workDate') || ''), status: String(form.get('status') || 'present'), hours: Number(form.get('hours') || 8), notes: String(form.get('notes') || '') || undefined }))}>{fields([{ name: 'workDate', label: 'Work date', type: 'date', required: true, defaultValue: dateNow() }, { name: 'hours', label: 'Hours worked', type: 'number', defaultValue: '8' }, { name: 'notes', label: 'Notes' }])}<div className="grid gap-2"><Label htmlFor="ops-attendance-status">Attendance status</Label><select id="ops-attendance-status" name="status" className="h-10 rounded-md border border-input bg-background px-3 text-sm"><option value="present">Present</option><option value="absent">Absent</option><option value="leave">Leave</option><option value="holiday">Holiday</option></select></div><Button disabled={saving || !selectedId}>Record attendance</Button></form></CardContent></Card><Card><CardHeader><CardTitle className="text-base">Prepare payroll run</CardTitle><p className="text-sm text-muted-foreground">Pension is calculated from the employee profile. Tax and other deductions are entered by an authorized payroll administrator.</p></CardHeader><CardContent>{recordSelector('Employee')}<form className="mt-4 flex flex-col gap-4" onSubmit={(event) => void submit(event, '/backend/v1/enterprise-operations/payroll-runs', (form) => ({ employeeId: selectedId, period: String(form.get('period') || ''), taxMinor: toMinor(form.get('tax')), otherDeductionsMinor: toMinor(form.get('other')), allowancesMinor: toMinor(form.get('allowances')), notes: String(form.get('notes') || '') || undefined }))}>{fields([{ name: 'period', label: 'Pay period (YYYY-MM)', required: true, defaultValue: dateNow().slice(0, 7) }, { name: 'tax', label: 'Tax deduction (₦)', type: 'number' }, { name: 'other', label: 'Other deductions (₦)', type: 'number' }, { name: 'allowances', label: 'Allowances (₦)', type: 'number' }, { name: 'notes', label: 'Payroll notes', wide: true }])}<Button disabled={saving || !selectedId}>Create draft payroll</Button></form></CardContent></Card></>;
  if (activeKind === 'rental') content = <><Card><CardHeader><CardTitle className="text-base">Collect rent</CardTitle><p className="text-sm text-muted-foreground">Partial payments are tracked against each lease month and cannot exceed its monthly rent.</p></CardHeader><CardContent>{recordSelector('Active lease')}<form className="mt-4 flex flex-col gap-4" onSubmit={(event) => void submit(event, `/backend/v1/enterprise-operations/rentals/${selectedId}/payments`, (form) => ({ period: String(form.get('period') || ''), amountMinor: toMinor(form.get('amount')), reference: String(form.get('reference') || ''), method: String(form.get('method') || 'bank_transfer'), receivedAt: String(form.get('receivedAt') || '') }))}>{fields([{ name: 'period', label: 'Rent period (YYYY-MM)', required: true, defaultValue: dateNow().slice(0, 7) }, { name: 'amount', label: 'Amount (₦)', type: 'number', required: true }, { name: 'reference', label: 'Receipt / bank reference', required: true }, { name: 'receivedAt', label: 'Received date', type: 'date', required: true, defaultValue: dateNow() }])}<div className="grid gap-2"><Label htmlFor="ops-rent-method">Payment method</Label><select id="ops-rent-method" name="method" className="h-10 rounded-md border border-input bg-background px-3 text-sm"><option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option><option value="pos">POS</option><option value="cheque">Cheque</option></select></div><Button disabled={saving || !selectedId}>Record rent</Button></form></CardContent></Card><Card><CardHeader><CardTitle className="text-base">Open maintenance request</CardTitle><p className="text-sm text-muted-foreground">Requests move through open, assigned, in progress, resolved and closed states.</p></CardHeader><CardContent>{recordSelector('Lease')}<form className="mt-4 flex flex-col gap-4" onSubmit={(event) => void submit(event, `/backend/v1/enterprise-operations/rentals/${selectedId}/maintenance`, (form) => ({ title: String(form.get('title') || ''), description: String(form.get('description') || ''), priority: String(form.get('priority') || 'normal'), requestedAt: new Date().toISOString() }))}>{fields([{ name: 'title', label: 'Request title', required: true }, { name: 'description', label: 'Issue details', required: true, wide: true }])}<div className="grid gap-2"><Label htmlFor="ops-priority">Priority</Label><select id="ops-priority" name="priority" className="h-10 rounded-md border border-input bg-background px-3 text-sm"><option value="normal">Normal</option><option value="low">Low</option><option value="high">High</option><option value="urgent">Urgent</option></select></div><Button disabled={saving || !selectedId}>Create request</Button></form></CardContent></Card></>;
  if (activeKind === 'invoice' || activeKind === 'receipt') content = ledgerCard(activeKind);

  if (!content) return null;
  return <section aria-label="Operational actions" className="flex flex-col gap-4">{message && <p role="status" className="rounded-md border border-border bg-muted px-3 py-2 text-sm">{message}</p>}<div className="flex items-center gap-2"><Badge variant="outline">Workflow controls</Badge>{data?.error && <span role="alert" className="text-xs text-destructive">{data.error.message}</span>}</div>{content}</section>;
}
