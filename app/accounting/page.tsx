'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowLeft, RefreshCw, PlusCircle, BookOpen, Scale } from 'lucide-react';

type Account = { _id: string; code: string; name: string; type: string; active: boolean };
type TrialRow = { code: string; name: string; type: string; debitMinor: number; creditMinor: number; balanceMinor: number };
const naira = (minor: number) => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 2 }).format((minor || 0) / 100);

export default function AccountingPage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [rows, setRows] = useState<TrialRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [form, setForm] = useState({ code: '', name: '', type: 'asset', description: '', isCashAccount: false, cashFlowCategory: 'operating' });
  const [journal, setJournal] = useState({ date: new Date().toISOString().slice(0,10), memo: '', debitAccount: '', creditAccount: '', amount: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [a, t] = await Promise.all([
        apiFetch('/backend/v1/accounting/accounts'),
        apiFetch('/backend/v1/accounting/reports/trial-balance'),
      ]);
      if (!a.ok || !t.ok) throw new Error('Unable to load accounting data. Check your finance permissions.');
      const [aj, tj] = await Promise.all([a.json(), t.json()]);
      setAccounts(aj.accounts || []);
      setRows(tj.rows || []);
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Unable to load accounting data'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const createAccount = async () => {
    setMessage('');
    const response = await apiFetch('/backend/v1/accounting/accounts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return setMessage(data.error || 'Could not create account');
    setForm({ code: '', name: '', type: 'asset', description: '', isCashAccount: false, cashFlowCategory: 'operating' });
    setMessage('Account created.');
    await load();
  };
  const postJournal = async () => {
    const amountMinor = Math.round(Number(journal.amount) * 100);
    if (!journal.memo.trim() || !journal.debitAccount || !journal.creditAccount || !Number.isSafeInteger(amountMinor) || amountMinor <= 0 || journal.debitAccount === journal.creditAccount) {
      setMessage('Enter a memo, two different accounts and an amount greater than zero.');
      return;
    }
    const response = await apiFetch('/backend/v1/accounting/journals', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      date: journal.date, memo: journal.memo, sourceType: 'manual',
      lines: [{ accountId: journal.debitAccount, debitMinor: amountMinor, creditMinor: 0 }, { accountId: journal.creditAccount, debitMinor: 0, creditMinor: amountMinor }],
    }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return setMessage(data.error || 'Journal could not be posted');
    setJournal({ ...journal, memo: '', amount: '' });
    setMessage('Balanced journal posted.');
    await load();
  };

  return <main className="min-h-screen bg-slate-50 p-4 md:p-8">
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div><Link href="/enterprise" className="mb-2 inline-flex items-center gap-2 text-sm text-slate-500 hover:text-slate-900"><ArrowLeft className="h-4 w-4"/> Operations & finance</Link><h1 className="text-2xl font-semibold text-slate-900">Accounting</h1><p className="text-sm text-slate-500">Chart of accounts, double-entry journals and trial balance. Amounts are stored in kobo.</p></div>
        <div className="flex flex-wrap gap-2"><Link href="/accounting/bank-reconciliation"><Button variant="outline">Bank reconciliation</Button></Link><a className="inline-flex h-10 items-center rounded-md border bg-white px-3 text-sm" href="/backend/v1/accounting/reports/trial-balance/export?format=xls">Trial balance Excel</a><a className="inline-flex h-10 items-center rounded-md border bg-white px-3 text-sm" href="/backend/v1/accounting/reports/trial-balance/export?format=pdf">Trial balance PDF</a><a className="inline-flex h-10 items-center rounded-md border bg-white px-3 text-sm" href="/backend/v1/accounting/reports/income-statement/export?format=xls">Income statement Excel</a><a className="inline-flex h-10 items-center rounded-md border bg-white px-3 text-sm" href="/backend/v1/accounting/reports/income-statement/export?format=pdf">Income statement PDF</a><a className="inline-flex h-10 items-center rounded-md border bg-white px-3 text-sm" href="/backend/v1/accounting/reports/tax/export?format=xls">Tax Excel</a><a className="inline-flex h-10 items-center rounded-md border bg-white px-3 text-sm" href="/backend/v1/accounting/reports/tax/export?format=pdf">Tax PDF</a><Button variant="outline" onClick={load} disabled={loading}><RefreshCw className="mr-2 h-4 w-4"/>Refresh</Button></div>
      </div>
      {message && <div role="status" className="rounded-lg border bg-white p-3 text-sm text-slate-700">{message}</div>}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card><CardHeader><CardTitle className="flex items-center gap-2"><BookOpen className="h-5 w-5"/>Chart of accounts</CardTitle></CardHeader><CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-3"><div><Label>Account code</Label><Input value={form.code} onChange={e=>setForm({...form,code:e.target.value})} placeholder="1000"/></div><div><Label>Account name</Label><Input value={form.name} onChange={e=>setForm({...form,name:e.target.value})} placeholder="Cash at bank"/></div></div>
          <div><Label>Account type</Label><Select value={form.type} onValueChange={type=>setForm({...form,type})}><SelectTrigger><SelectValue/></SelectTrigger><SelectContent>{['asset','liability','equity','income','expense'].map(type=><SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectContent></Select></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isCashAccount} onChange={e=>setForm({...form,isCashAccount:e.target.checked})}/> Cash or bank account (include in cash-flow statement)</label>
          <div><Label>Cash-flow classification</Label><Select value={form.cashFlowCategory} onValueChange={cashFlowCategory=>setForm({...form,cashFlowCategory})}><SelectTrigger><SelectValue/></SelectTrigger><SelectContent>{['operating','investing','financing'].map(value=><SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent></Select></div>
          <Button onClick={createAccount} disabled={!form.code.trim()||!form.name.trim()}><PlusCircle className="mr-2 h-4 w-4"/>Add account</Button>
          <div className="max-h-72 overflow-auto rounded-md border"><table className="w-full text-sm"><thead className="sticky top-0 bg-slate-100"><tr><th className="p-2 text-left">Code</th><th className="p-2 text-left">Account</th><th className="p-2 text-left">Type</th></tr></thead><tbody>{accounts.map(a=><tr key={a._id} className="border-t"><td className="p-2 font-mono">{a.code}</td><td className="p-2">{a.name}</td><td className="p-2 capitalize">{a.type}</td></tr>)}</tbody></table>{!accounts.length&&!loading&&<p className="p-4 text-sm text-slate-500">No accounts yet. Add your chart of accounts to begin.</p>}</div>
        </CardContent></Card>
        <Card><CardHeader><CardTitle className="flex items-center gap-2"><Scale className="h-5 w-5"/>Post a journal entry</CardTitle></CardHeader><CardContent className="space-y-3">
          <div><Label>Date</Label><Input type="date" value={journal.date} onChange={e=>setJournal({...journal,date:e.target.value})}/></div>
          <div><Label>Description / memo</Label><Input value={journal.memo} onChange={e=>setJournal({...journal,memo:e.target.value})} placeholder="Record cash received"/></div>
          <div><Label>Debit account</Label><Select value={journal.debitAccount} onValueChange= {debitAccount=>setJournal({...journal,debitAccount})}><SelectTrigger><SelectValue placeholder="Choose debit account"/></SelectTrigger><SelectContent>{accounts.filter(a=>a.active).map(a=><SelectItem key={a._id} value={a._id}>{a.code} — {a.name}</SelectItem>)}</SelectContent></Select></div>
          <div><Label>Credit account</Label><Select value={journal.creditAccount} onValueChange={creditAccount=>setJournal({...journal,creditAccount})}><SelectTrigger><SelectValue placeholder="Choose credit account"/></SelectTrigger><SelectContent>{accounts.filter(a=>a.active).map(a=><SelectItem key={a._id} value={a._id}>{a.code} — {a.name}</SelectItem>)}</SelectContent></Select></div>
          <div><Label>Amount (NGN)</Label><Input type="number" min="0.01" step="0.01" value={journal.amount} onChange={e=>setJournal({...journal,amount:e.target.value})} placeholder="0.00"/></div>
          <Button onClick={postJournal} disabled={accounts.length<2}><PlusCircle className="mr-2 h-4 w-4"/>Post balanced journal</Button>
          <p className="text-xs text-slate-500">The API rejects unbalanced entries and postings into closed accounting periods.</p>
        </CardContent></Card>
      </div>
      <div className="flex flex-wrap gap-2"><Link href="/accounting/reports/balance-sheet"><Button variant="outline">Balance sheet</Button></Link><Link href="/accounting/reports/cash-flow"><Button variant="outline">Cash flow</Button></Link></div>
      <Card><CardHeader><CardTitle>Trial balance</CardTitle></CardHeader><CardContent><div className="overflow-x-auto"><table className="w-full text-sm"><thead className="bg-slate-100"><tr><th className="p-2 text-left">Code</th><th className="p-2 text-left">Account</th><th className="p-2 text-left">Type</th><th className="p-2 text-right">Debits</th><th className="p-2 text-right">Credits</th></tr></thead><tbody>{rows.map((r,i)=><tr key={String(r.code)+i} className="border-b"><td className="p-2 font-mono">{r.code}</td><td className="p-2">{r.name}</td><td className="p-2 capitalize">{r.type}</td><td className="p-2 text-right tabular-nums">{naira(r.debitMinor)}</td><td className="p-2 text-right tabular-nums">{naira(r.creditMinor)}</td></tr>)}</tbody></table>{!rows.length&&!loading&&<p className="p-4 text-sm text-slate-500">No posted journals. The trial balance will populate after the first journal entry.</p>}</div></CardContent></Card>
    </div>
  </main>;
}
