'use client';

import { useCallback, useState } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ArrowLeft, BookOpenCheck, FilePlus2, RefreshCw, ShieldAlert } from 'lucide-react';

type FinanceRecord = {
  id: string;
  title: string;
  status: string;
  amountMinor: number;
  paidMinor: number;
  createdAt: string;
  dueAt?: string | null;
  details: Record<string, any>;
};
type LedgerEntry = {
  _id: string;
  account: string;
  debitMinor: number;
  creditMinor: number;
  reference: string;
  description: string;
  effectiveAt: string;
  actor?: { name?: string };
};

const fetchJson = async (url: string) => {
  const response = await apiFetch(url);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
};
const money = (minor: number | null | undefined) => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 2 }).format((minor || 0) / 100);
const toMinor = (value: FormDataEntryValue | null) => Math.round(Number(value || 0) * 100);
const toBasisPoints = (value: FormDataEntryValue | null) => Math.round(Number(value || 0) * 100);
const today = () => new Date().toISOString().slice(0, 10);
const asDate = (value?: string | null) => value ? new Date(value).toLocaleDateString('en-NG') : '—';

export function AccountingModule() {
  const [feedback, setFeedback] = useState('');
  const [saving, setSaving] = useState(false);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState('');
  const [selectedReceiptId, setSelectedReceiptId] = useState('');
  const [journalError, setJournalError] = useState('');
  const { data: me, error: authError } = useSWR('/backend/v1/auth/me', fetchJson);
  const canManage = ['admin', 'manager'].includes(me?.user?.role || '');
  const isAdmin = me?.user?.role === 'admin';
  const { data: summary, error: summaryError, mutate: mutateSummary } = useSWR(canManage ? '/backend/v1/enterprise/summary' : null, fetchJson);
  const { data: invoiceData, error: invoiceError, mutate: mutateInvoices } = useSWR(canManage ? '/backend/v1/enterprise?kind=invoice' : null, fetchJson);
  const { data: receiptData, error: receiptError, mutate: mutateReceipts } = useSWR(canManage ? '/backend/v1/enterprise?kind=receipt' : null, fetchJson);
  const { data: ledgerData, error: ledgerError, mutate: mutateLedger } = useSWR(canManage ? '/backend/v1/enterprise-operations/ledger' : null, fetchJson);
  const invoices: FinanceRecord[] = invoiceData?.records || [];
  const receipts: FinanceRecord[] = receiptData?.records || [];
  const ledger: LedgerEntry[] = ledgerData?.entries || [];
  const selectedReceipt = receipts.find((receipt) => receipt.id === selectedReceiptId);

  const refresh = useCallback(async () => {
    await Promise.all([mutateSummary(), mutateInvoices(), mutateReceipts(), mutateLedger()]);
  }, [mutateSummary, mutateInvoices, mutateReceipts, mutateLedger]);

  const request = async (url: string, init: RequestInit, success: string) => {
    setSaving(true);
    setFeedback('');
    try {
      const response = await apiFetch(url, init);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
      setFeedback(success);
      await refresh();
      return true;
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Unable to complete the accounting action.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const createInvoice = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const invoiceNumber = String(form.get('invoiceNumber') || '').trim();
    const dueDate = String(form.get('dueDate') || '');
    const requestResult = await request('/backend/v1/enterprise', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'invoice',
        title: invoiceNumber,
        details: {
          invoiceNumber,
          customerName: String(form.get('customerName') || '').trim(),
          customerEmail: String(form.get('customerEmail') || '').trim() || undefined,
          issueDate: String(form.get('issueDate') || ''),
          dueDate,
          lines: [{ description: String(form.get('description') || '').trim(), quantity: Number(form.get('quantity')), unitPriceMinor: toMinor(form.get('unitPriceNaira')) }],
          vatBasisPoints: toBasisPoints(form.get('vatPercent')),
          withholdingTaxBasisPoints: toBasisPoints(form.get('withholdingPercent')),
          discountMinor: toMinor(form.get('discountNaira')),
          initialDepositMinor: 0,
          installmentCount: 1,
          firstInstallmentDate: dueDate,
          intervalDays: 30,
        },
      }),
    }, 'Draft invoice created.');
    if (await requestResult) formElement.reset();
  };

  const recordReceipt = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedInvoiceId) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const requestResult = await request(`/backend/v1/enterprise/${selectedInvoiceId}/receipts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amountMinor: toMinor(form.get('amountNaira')),
        method: String(form.get('method') || 'bank_transfer'),
        reference: String(form.get('reference') || '').trim(),
        receivedAt: String(form.get('receivedAt') || today()),
      }),
    }, 'Manual receipt recorded against the invoice.');
    if (requestResult) formElement.reset();
  };

  const reconcileReceipt = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedReceipt) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const requestResult = await request(`/backend/v1/enterprise/${selectedReceipt.id}/reconcile-receipt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        receiptReference: String(form.get('receiptReference') || '').trim(),
        bankStatementReference: String(form.get('statementReference') || '').trim(),
        amountMinor: toMinor(form.get('amountNaira')),
        valueDate: String(form.get('valueDate') || today()),
      }),
    }, 'Receipt reconciled to the bank statement.');
    if (requestResult) setSelectedReceiptId('');
  };

  const postLedger = async (record: FinanceRecord, kind: 'invoice' | 'receipt') => {
    await request(`/backend/v1/enterprise-operations/ledger/post-${kind}/${record.id}`, { method: 'POST' }, `${kind === 'invoice' ? 'Invoice' : 'Receipt'} posted to the ledger.`);
  };

  const createJournal = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const debitMinor = toMinor(form.get('debitNaira'));
    const creditMinor = toMinor(form.get('creditNaira'));
    if (debitMinor <= 0 || debitMinor !== creditMinor) {
      setJournalError('Enter equal, positive debit and credit amounts.');
      return;
    }
    setJournalError('');
    const requestResult = await request('/backend/v1/enterprise-operations/ledger/journals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reference: String(form.get('reference') || '').trim(),
        description: String(form.get('description') || '').trim(),
        effectiveAt: String(form.get('effectiveAt') || today()),
        lines: [
          { account: String(form.get('debitAccount') || '').trim(), debitMinor, creditMinor: 0 },
          { account: String(form.get('creditAccount') || '').trim(), debitMinor: 0, creditMinor },
        ],
      }),
    }, 'Balanced journal posted.');
    if (requestResult) formElement.reset();
  };

  if (!me && !authError) return <main className="mx-auto flex min-h-screen max-w-4xl items-center px-4 py-8 sm:px-6"><Card className="w-full"><CardContent className="py-8 text-sm text-muted-foreground">Checking your accounting access…</CardContent></Card></main>;
  if (me && !canManage) return <main className="mx-auto flex min-h-screen max-w-4xl flex-col gap-5 px-4 py-8 sm:px-6"><Link href="/" className="inline-flex items-center gap-2 text-sm text-muted-foreground"><ArrowLeft aria-hidden="true" className="size-4" />Back to CRM</Link><Alert variant="destructive"><ShieldAlert aria-hidden="true" className="size-4" /><AlertTitle>Accounting access restricted</AlertTitle><AlertDescription>Only administrators and managers can access invoices, receipts, and the ledger.</AlertDescription></Alert></main>;

  const loadError = authError || summaryError || invoiceError || receiptError || ledgerError;
  if (loadError) return <main className="mx-auto flex min-h-screen max-w-4xl flex-col gap-5 px-4 py-8 sm:px-6"><Link href="/" className="inline-flex items-center gap-2 text-sm text-muted-foreground"><ArrowLeft aria-hidden="true" className="size-4" />Back to CRM</Link><Alert variant="destructive"><ShieldAlert aria-hidden="true" className="size-4" /><AlertTitle>Unable to load accounting</AlertTitle><AlertDescription>{loadError.message}</AlertDescription></Alert></main>;

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6 lg:py-8">
        <header className="flex flex-col justify-between gap-4 border-b pb-5 sm:flex-row sm:items-end">
          <div className="flex flex-col gap-3">
            <Link href="/" className="inline-flex w-fit items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft aria-hidden="true" className="size-4" />Back to CRM</Link>
            <div><p className="text-xs font-medium uppercase tracking-[0.16em] text-primary">OIK Investments / Finance</p><h1 className="mt-1 text-3xl font-semibold tracking-tight text-balance">Accounting</h1><p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">Issue NGN invoices, record and reconcile receipts, and keep balanced ledger entries.</p></div>
          </div>
          <div className="flex flex-wrap gap-2"><Button variant="outline" asChild><Link href="/enterprise">Operations workspace</Link></Button><Button variant="outline" onClick={() => void refresh()}><RefreshCw data-icon="inline-start" />Refresh</Button></div>
        </header>

        {feedback && <Alert role="status"><AlertTitle>Accounting update</AlertTitle><AlertDescription>{feedback}</AlertDescription></Alert>}
        <section aria-label="Accounting summary" className="grid gap-3 sm:grid-cols-3">
          <Card><CardHeader><CardTitle className="text-sm">Invoiced</CardTitle></CardHeader><CardContent><p className="text-2xl font-semibold tabular-nums">{money(summary?.invoices?.invoicedMinor)}</p><p className="mt-1 text-xs text-muted-foreground">{summary?.invoices?.count || 0} active invoices</p></CardContent></Card>
          <Card><CardHeader><CardTitle className="text-sm">Collected</CardTitle></CardHeader><CardContent><p className="text-2xl font-semibold tabular-nums">{money(summary?.invoices?.collectedMinor)}</p><p className="mt-1 text-xs text-muted-foreground">Recorded receipts across invoices</p></CardContent></Card>
          <Card><CardHeader><CardTitle className="text-sm">Outstanding</CardTitle></CardHeader><CardContent><p className="text-2xl font-semibold tabular-nums">{money(summary?.invoices?.outstandingMinor)}</p><p className="mt-1 text-xs text-muted-foreground">Balance due from customers</p></CardContent></Card>
        </section>

        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(320px,0.8fr)]">
          <Card className="overflow-hidden">
            <CardHeader><CardTitle>Invoices</CardTitle><CardDescription>Server-calculated totals, tax, installment schedule, and payment balance.</CardDescription></CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm"><thead><tr className="border-b text-xs text-muted-foreground"><th className="py-3 pr-4">Invoice</th><th className="px-3 py-3">Customer</th><th className="px-3 py-3">Status</th><th className="px-3 py-3">Total</th><th className="px-3 py-3">Outstanding</th><th className="px-3 py-3">Due</th><th className="px-3 py-3">Actions</th></tr></thead><tbody>{invoices.length ? invoices.map((invoice) => <tr key={invoice.id} className="border-b last:border-0"><th scope="row" className="py-3 pr-4 font-medium">{invoice.details?.invoiceNumber || invoice.title}</th><td className="px-3 py-3">{invoice.details?.customerName || '—'}</td><td className="px-3 py-3"><Badge variant={invoice.status === 'paid' ? 'secondary' : 'outline'}>{invoice.status.replaceAll('_', ' ')}</Badge></td><td className="px-3 py-3 tabular-nums">{money(invoice.amountMinor)}</td><td className="px-3 py-3 tabular-nums">{money(invoice.amountMinor - invoice.paidMinor)}</td><td className="px-3 py-3">{asDate(invoice.details?.dueDate || invoice.dueAt)}</td><td className="px-3 py-3"><div className="flex flex-wrap gap-2">{invoice.status === 'draft' && <Button size="sm" variant="outline" disabled={saving} onClick={() => void request(`/backend/v1/enterprise/${invoice.id}/status`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'issued' }) }, 'Invoice issued.')}>Issue</Button>}{['issued', 'partially_paid', 'paid'].includes(invoice.status) && !invoice.details?.ledgerPostedAt && <Button size="sm" variant="outline" disabled={saving} onClick={() => void postLedger(invoice, 'invoice')}>Post ledger</Button>}</div></td></tr>) : <tr><td colSpan={7} className="py-8 text-center text-muted-foreground">No invoices yet.</td></tr>}</tbody></table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2"><FilePlus2 aria-hidden="true" className="size-4" />Create invoice</CardTitle><CardDescription>Draft a single-line NGN invoice. The API calculates tax and total in integer kobo.</CardDescription></CardHeader>
            <CardContent><form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void createInvoice(event)}>
              <label className="grid gap-1.5 text-sm">Invoice number<Input name="invoiceNumber" required maxLength={80} /></label>
              <label className="grid gap-1.5 text-sm">Customer name<Input name="customerName" required maxLength={160} /></label>
              <label className="grid gap-1.5 text-sm sm:col-span-2">Customer email<Input name="customerEmail" type="email" maxLength={254} /></label>
              <label className="grid gap-1.5 text-sm">Issue date<Input name="issueDate" type="date" defaultValue={today()} required /></label>
              <label className="grid gap-1.5 text-sm">Due date<Input name="dueDate" type="date" defaultValue={today()} required /></label>
              <label className="grid gap-1.5 text-sm sm:col-span-2">Line description<Input name="description" required maxLength={240} /></label>
              <label className="grid gap-1.5 text-sm">Quantity<Input name="quantity" type="number" min="1" max="10000" step="1" defaultValue="1" required /></label>
              <label className="grid gap-1.5 text-sm">Unit price (₦)<Input name="unitPriceNaira" type="number" min="0.01" step="0.01" required /></label>
              <label className="grid gap-1.5 text-sm">VAT (%)<Input name="vatPercent" type="number" min="0" max="100" step="0.01" defaultValue="0" /></label>
              <label className="grid gap-1.5 text-sm">Withholding tax (%)<Input name="withholdingPercent" type="number" min="0" max="100" step="0.01" defaultValue="0" /></label>
              <label className="grid gap-1.5 text-sm sm:col-span-2">Discount (₦)<Input name="discountNaira" type="number" min="0" step="0.01" defaultValue="0" /></label>
              <Button className="sm:col-span-2" type="submit" disabled={saving}>Save draft invoice</Button>
            </form></CardContent>
          </Card>
        </div>

        <div className="grid gap-5 xl:grid-cols-2">
          <Card className="overflow-hidden">
            <CardHeader><CardTitle>Receipts & reconciliation</CardTitle><CardDescription>Payments are checked against the outstanding balance and bank statement reference.</CardDescription></CardHeader>
            <CardContent className="flex flex-col gap-5">
              <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void recordReceipt(event)}>
                <label className="grid gap-1.5 text-sm sm:col-span-2">Invoice<select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={selectedInvoiceId} onChange={(event) => setSelectedInvoiceId(event.target.value)} required><option value="">Choose an issued invoice</option>{invoices.filter((invoice) => ['issued', 'partially_paid'].includes(invoice.status)).map((invoice) => <option key={invoice.id} value={invoice.id}>{invoice.details?.invoiceNumber || invoice.title} · {money(invoice.amountMinor - invoice.paidMinor)}</option>)}</select></label>
                <label className="grid gap-1.5 text-sm">Amount (₦)<Input name="amountNaira" type="number" min="0.01" step="0.01" required /></label>
                <label className="grid gap-1.5 text-sm">Method<select name="method" className="h-10 rounded-md border border-input bg-background px-3 text-sm"><option value="bank_transfer">Bank transfer</option><option value="pos">POS</option><option value="cash">Cash</option><option value="cheque">Cheque</option></select></label>
                <label className="grid gap-1.5 text-sm">Payment reference<Input name="reference" required minLength={1} maxLength={120} /></label>
                <label className="grid gap-1.5 text-sm">Received date<Input name="receivedAt" type="date" defaultValue={today()} required /></label>
                <Button className="sm:col-span-2" type="submit" disabled={saving || !selectedInvoiceId}>Record receipt</Button>
              </form>
              <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-left text-sm"><thead><tr className="border-b text-xs text-muted-foreground"><th className="py-3 pr-3">Receipt</th><th className="px-3 py-3">Date</th><th className="px-3 py-3">Amount</th><th className="px-3 py-3">Bank match</th><th className="px-3 py-3">Actions</th></tr></thead><tbody>{receipts.length ? receipts.map((receipt) => <tr key={receipt.id} className="border-b last:border-0"><th scope="row" className="py-3 pr-3 font-medium">{receipt.details?.reference || receipt.title}</th><td className="px-3 py-3">{asDate(receipt.details?.receivedAt || receipt.createdAt)}</td><td className="px-3 py-3 tabular-nums">{money(receipt.amountMinor)}</td><td className="px-3 py-3"><Badge variant={receipt.details?.reconciliationStatus === 'reconciled' ? 'secondary' : 'outline'}>{receipt.details?.reconciliationStatus || 'pending'}</Badge></td><td className="px-3 py-3"><div className="flex flex-wrap gap-2">{receipt.details?.reconciliationStatus !== 'reconciled' && <Button size="sm" variant="outline" onClick={() => setSelectedReceiptId(receipt.id)}>Reconcile</Button>}{!receipt.details?.ledgerPostedAt && <Button size="sm" variant="outline" disabled={saving} onClick={() => void postLedger(receipt, 'receipt')}>Post ledger</Button>}</div></td></tr>) : <tr><td colSpan={5} className="py-6 text-center text-muted-foreground">No receipts recorded yet.</td></tr>}</tbody></table></div>
              {selectedReceipt && <form className="grid gap-3 rounded-lg border bg-muted/30 p-4 sm:grid-cols-2" onSubmit={(event) => void reconcileReceipt(event)}><div className="sm:col-span-2"><p className="font-medium">Match {selectedReceipt.details?.reference || selectedReceipt.title}</p><p className="text-xs text-muted-foreground">Enter the exact receipt reference and amount shown on the bank statement.</p></div><label className="grid gap-1.5 text-sm">Receipt reference<Input name="receiptReference" defaultValue={selectedReceipt.details?.reference || ''} required /></label><label className="grid gap-1.5 text-sm">Statement reference<Input name="statementReference" required /></label><label className="grid gap-1.5 text-sm">Statement amount (₦)<Input name="amountNaira" type="number" min="0.01" step="0.01" defaultValue={(selectedReceipt.amountMinor / 100).toFixed(2)} required /></label><label className="grid gap-1.5 text-sm">Value date<Input name="valueDate" type="date" defaultValue={today()} required /></label><div className="flex gap-2 sm:col-span-2"><Button type="submit" disabled={saving}>Confirm reconciliation</Button><Button type="button" variant="outline" onClick={() => setSelectedReceiptId('')}>Cancel</Button></div></form>}
            </CardContent>
          </Card>

          <div className="flex flex-col gap-5">
            {isAdmin && <Card><CardHeader><CardTitle className="flex items-center gap-2"><BookOpenCheck aria-hidden="true" className="size-4" />Manual journal</CardTitle><CardDescription>Post a balanced, append-only two-line journal. Corrections require a new journal.</CardDescription></CardHeader><CardContent><form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void createJournal(event)}>
              <label className="grid gap-1.5 text-sm">Reference<Input name="reference" minLength={3} maxLength={120} required /></label>
              <label className="grid gap-1.5 text-sm">Effective date<Input name="effectiveAt" type="date" defaultValue={today()} required /></label>
              <label className="grid gap-1.5 text-sm sm:col-span-2">Description<Input name="description" minLength={3} maxLength={500} required /></label>
              <label className="grid gap-1.5 text-sm">Debit account<Input name="debitAccount" minLength={2} maxLength={100} required /></label>
              <label className="grid gap-1.5 text-sm">Credit account<Input name="creditAccount" minLength={2} maxLength={100} required /></label>
              <label className="grid gap-1.5 text-sm">Debit amount (₦)<Input name="debitNaira" type="number" min="0.01" step="0.01" required /></label>
              <label className="grid gap-1.5 text-sm">Credit amount (₦)<Input name="creditNaira" type="number" min="0.01" step="0.01" required /></label>
              {journalError && <p className="text-sm text-destructive sm:col-span-2" role="alert">{journalError}</p>}
              <Button className="sm:col-span-2" type="submit" disabled={saving}>Post journal</Button>
            </form></CardContent></Card>}
            <Card className="overflow-hidden"><CardHeader><CardTitle>General ledger</CardTitle><CardDescription>Immutable entries from issued invoices, receipts, and journals.</CardDescription></CardHeader><CardContent className="overflow-x-auto"><table className="w-full min-w-[580px] text-left text-sm"><thead><tr className="border-b text-xs text-muted-foreground"><th className="py-3 pr-3">Effective</th><th className="px-3 py-3">Account</th><th className="px-3 py-3">Reference</th><th className="px-3 py-3">Debit</th><th className="px-3 py-3">Credit</th></tr></thead><tbody>{ledger.length ? ledger.map((entry) => <tr key={entry._id} className="border-b last:border-0"><td className="py-3 pr-3">{asDate(entry.effectiveAt)}</td><td className="px-3 py-3">{entry.account}</td><td className="px-3 py-3"><span className="font-medium">{entry.reference}</span><span className="block max-w-44 truncate text-xs text-muted-foreground">{entry.description}</span></td><td className="px-3 py-3 tabular-nums">{entry.debitMinor ? money(entry.debitMinor) : '—'}</td><td className="px-3 py-3 tabular-nums">{entry.creditMinor ? money(entry.creditMinor) : '—'}</td></tr>) : <tr><td colSpan={5} className="py-6 text-center text-muted-foreground">No ledger entries posted yet.</td></tr>}</tbody></table></CardContent></Card>
          </div>
        </div>
      </div>
    </main>
  );
}
