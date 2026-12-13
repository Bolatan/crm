'use client';

import { useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Invite = { leadName: string; email: string; token: string; expiresAt: string };

export function PortalAccess() {
  const [leadId, setLeadId] = useState('');
  const [invite, setInvite] = useState<Invite | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const createInvite = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError(''); setInvite(null);
    try {
      const response = await apiFetch('/backend/v1/portal-access', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ leadId: leadId.trim(), expiresInDays: 3 }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not create invitation.');
      setInvite(data.invite);
      setLeadId('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create invitation.');
    } finally { setSaving(false); }
  };

  const inviteUrl = invite ? `${window.location.origin}/portal?invite=${invite.token}` : '';

  return <main className="min-h-screen bg-slate-50 px-4 py-8 sm:px-6"><div className="mx-auto flex max-w-3xl flex-col gap-5">
    <header><Link href="/enterprise" className="text-sm font-medium text-slate-600 underline underline-offset-4">Back to operations</Link><p className="mt-5 text-xs font-medium uppercase tracking-[0.16em] text-slate-500">OIK Investments</p><h1 className="mt-1 text-2xl font-semibold">Buyer portal access</h1><p className="mt-2 max-w-xl text-sm leading-relaxed text-slate-600">Create a one-time invitation for a CRM lead. Share the returned link securely with that customer; the raw invitation token is shown only once.</p></header>
    <Card><CardHeader><CardTitle>Invite a buyer</CardTitle><CardDescription>Use the lead&apos;s MongoDB record ID. The invitation will be bound to the email address on that lead and expire in three days.</CardDescription></CardHeader><CardContent><form onSubmit={createInvite} className="flex flex-col gap-4"><div className="grid gap-2"><Label htmlFor="lead-id">CRM lead ID</Label><Input id="lead-id" required minLength={24} maxLength={24} value={leadId} onChange={(event) => setLeadId(event.target.value)} placeholder="24-character record ID" /></div>{error && <p role="alert" className="text-sm text-red-700">{error}</p>}<Button type="submit" disabled={saving}>{saving ? 'Creating…' : 'Create invitation'}</Button></form></CardContent></Card>
    {invite && <Card><CardHeader><CardTitle>Invitation ready</CardTitle><CardDescription>Send this link only to {invite.leadName} ({invite.email}). It expires {new Date(invite.expiresAt).toLocaleString()}.</CardDescription></CardHeader><CardContent className="flex flex-col gap-3"><Input aria-label="One-time buyer invitation link" readOnly value={inviteUrl} onFocus={(event) => event.currentTarget.select()} /><Button type="button" variant="outline" onClick={() => navigator.clipboard.writeText(inviteUrl)}>Copy invitation link</Button><p className="text-xs leading-relaxed text-slate-500">The token is not emailed automatically. Do not share it in a public channel. It can be used once to set a buyer password.</p></CardContent></Card>}
  </div></main>;
}
