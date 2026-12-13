'use client';

import { FormEvent, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import useSWR from 'swr';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type PortalRecord = { id: string; kind: string; title: string; status: string; amountMinor: number; paidMinor: number; dueAt?: string | null; createdAt: string; details: Record<string, string | number | null> };
const money = (minor: number) => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 2 }).format((minor || 0) / 100);
const fetcher = async (url: string) => {
  const response = await fetch(url, { credentials: 'same-origin' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Could not load your account.');
  return data;
};

export function PortalClient() {
  const params = useSearchParams();
  const inviteToken = params.get('invite') || '';
  const [mode, setMode] = useState<'login' | 'accept'>(inviteToken ? 'accept' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const { data: session, error: sessionError, mutate: refreshSession } = useSWR('/backend/v1/portal/me', fetcher, { shouldRetryOnError: false, revalidateOnFocus: false });
  const { data: recordData, isLoading: recordsLoading } = useSWR(session ? '/backend/v1/portal/records' : null, fetcher);
  const records: PortalRecord[] = Array.isArray(recordData?.records) ? recordData.records : [];

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setErrorMessage('');
    if (mode === 'accept' && password !== confirmPassword) {
      setErrorMessage('Passwords do not match.');
      setSaving(false);
      return;
    }
    try {
      const response = await fetch(`/backend/v1/portal/${mode === 'accept' ? 'accept' : 'login'}`, {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mode === 'accept' ? { token: inviteToken, password } : { email, password }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not sign in.');
      setPassword(''); setConfirmPassword('');
      await refreshSession();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Could not sign in.');
    } finally {
      setSaving(false);
    }
  };

  const signOut = async () => {
    await fetch('/backend/v1/portal/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => undefined);
    await refreshSession(undefined, { revalidate: true });
  };

  if (!session) {
    const invalidInvite = mode === 'accept' && !inviteToken;
    return <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
      <Card className="w-full max-w-md">
        <CardHeader><p className="text-xs font-medium uppercase tracking-[0.16em] text-slate-500">OIK Investments</p><CardTitle>{mode === 'accept' ? 'Set up your buyer access' : 'Buyer account'}</CardTitle><CardDescription>{mode === 'accept' ? 'Create a password to view your property and account records.' : 'Sign in to see your linked properties, invoices, receipts and legal record references.'}</CardDescription></CardHeader>
        <CardContent>
          {invalidInvite ? <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">This invitation link is missing its token. Ask your OIK contact for a new invitation.</div> : <form onSubmit={submit} className="flex flex-col gap-4">
            {mode === 'login' && <div className="grid gap-2"><Label htmlFor="portal-email">Email</Label><Input id="portal-email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></div>}
            <div className="grid gap-2"><Label htmlFor="portal-password">{mode === 'accept' ? 'Create password' : 'Password'}</Label><Input id="portal-password" type="password" minLength={mode === 'accept' ? 12 : 1} maxLength={200} autoComplete={mode === 'accept' ? 'new-password' : 'current-password'} required value={password} onChange={(event) => setPassword(event.target.value)} /></div>
            {mode === 'accept' && <div className="grid gap-2"><Label htmlFor="portal-password-confirm">Confirm password</Label><Input id="portal-password-confirm" type="password" minLength={12} maxLength={200} autoComplete="new-password" required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /></div>}
            {(errorMessage || (sessionError && mode === 'accept')) && <p role="alert" className="text-sm text-red-700">{errorMessage || sessionError?.message}</p>}
            <Button type="submit" disabled={saving}>{saving ? 'Please wait…' : mode === 'accept' ? 'Create buyer access' : 'Sign in'}</Button>
          </form>}
          {mode === 'login' && <p className="mt-5 text-center text-sm text-slate-600">Have an invitation? <button type="button" className="font-medium text-slate-900 underline underline-offset-4" onClick={() => setMode('accept')}>Set up access</button></p>}
          <Link href="/" className="mt-5 block text-center text-sm text-slate-500 underline underline-offset-4">Return to OIK CRM</Link>
        </CardContent>
      </Card>
    </main>;
  }

  return <main className="min-h-screen bg-slate-50 px-4 py-8 sm:px-6">
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-xs font-medium uppercase tracking-[0.16em] text-slate-500">OIK Investments · Buyer portal</p><h1 className="mt-1 text-2xl font-semibold">Welcome, {session.user?.name || session.user?.email}</h1><p className="mt-1 text-sm text-slate-600">Your account records are linked to your customer profile.</p></div><Button variant="outline" onClick={() => void signOut()}>Sign out</Button></header>
      {recordsLoading ? <Card><CardContent className="py-8 text-sm text-slate-500">Loading your records…</CardContent></Card> : records.length === 0 ? <Card><CardContent className="py-10 text-center"><p className="font-medium">No linked records yet</p><p className="mt-1 text-sm text-slate-500">Contact your OIK representative if you expected to see a property or invoice here.</p></CardContent></Card> : <section aria-label="Your account records" className="grid gap-3">{records.map((record) => <Card key={record.id}><CardContent className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-xs uppercase tracking-wide text-slate-500">{record.kind.replaceAll('_', ' ')}</p><h2 className="mt-1 font-semibold">{record.title}</h2><p className="mt-1 text-sm text-slate-600">{record.details?.estateName || record.details?.documentType || record.details?.contractType || record.details?.invoiceNumber || ''} {record.details?.unitNumber ? `· ${record.details.unitNumber}` : ''}</p></div><div className="sm:text-right"><p className="font-semibold">{record.amountMinor > 0 ? money(record.amountMinor) : record.details?.verificationStatus || record.status}</p>{record.kind === 'invoice' && <p className="mt-1 text-xs text-slate-500">Paid {money(record.paidMinor)} · Balance {money(record.amountMinor - record.paidMinor)}</p>}{record.dueAt && <p className="mt-1 text-xs text-slate-500">Due {new Date(record.dueAt).toLocaleDateString('en-NG')}</p>}</div></CardContent></Card>)}</section>}
      <p className="text-xs leading-relaxed text-slate-500">This portal displays linked account details and document references only. It does not host or transmit legal document files.</p>
    </div>
  </main>;
}
