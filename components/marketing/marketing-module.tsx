'use client';

import { useMemo, useState } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowLeft, BarChart3, CircleDollarSign, RefreshCw, ShieldAlert, Users } from 'lucide-react';

type CampaignRow = {
  key: string;
  leads: number;
  qualified: number;
  won: number;
  wonRevenue: number;
  spend?: number;
  currency?: string | null;
  costPerLead?: number | null;
  costPerQualifiedLead?: number | null;
  returnOnAdSpend?: number | null;
};
type Dashboard = {
  role: string;
  metrics: { leads: number; qualified: number; won: number; wonRevenue: number; spend: number | null; spendCurrency: string | null; costPerLead: number | null; returnOnAdSpend: number | null };
  campaigns: CampaignRow[];
  representatives: Array<{ id: string; name: string; leads: number; qualified: number; won: number; wonRevenue: number; winRate: number }>;
};
type SpendRecord = { _id: string; platform: string; campaignName: string; adSetName?: string; adName?: string; date: string; amount: number; currency: string };

const fetchJson = async (url: string) => {
  const response = await apiFetch(url);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
};
const number = (value: number | null | undefined, digits = 0) => value == null ? '—' : new Intl.NumberFormat('en-NG', { maximumFractionDigits: digits }).format(value);
const money = (value: number | null | undefined, currency = 'NGN') => value == null ? 'Unavailable' : new Intl.NumberFormat('en-NG', { style: 'currency', currency: currency === 'mixed' ? 'NGN' : currency, maximumFractionDigits: 0 }).format(value);
const dateNow = () => new Date().toISOString().slice(0, 10);

export function MarketingModule() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [model, setModel] = useState<'first' | 'last'>('last');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [spendForm, setSpendForm] = useState({ platform: 'facebook', campaignName: '', adSetName: '', adName: '', date: dateNow(), amount: '', currency: 'NGN' });
  const { data: me } = useSWR('/backend/v1/auth/me', fetchJson);
  const isManager = ['admin', 'manager'].includes(me?.user?.role || '');
  const query = useMemo(() => {
    const params = new URLSearchParams({ model });
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    return params.toString();
  }, [from, to, model]);
  const { data, error, isLoading, mutate } = useSWR<Dashboard>(`/backend/v1/reports/dashboard?${query}`, fetchJson, { revalidateOnFocus: true });
  const { data: spendData, error: spendError, mutate: mutateSpend } = useSWR(isManager ? `/backend/v1/reports/spend?${query}` : null, fetchJson);
  const spendRows: SpendRecord[] = spendData?.spend || [];

  const addSpend = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setFeedback('');
    try {
      const response = await apiFetch('/backend/v1/reports/spend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...spendForm, amount: Number(spendForm.amount) }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || `Could not save spend (${response.status})`);
      setSpendForm((current) => ({ ...current, amount: '' }));
      setFeedback('Spend recorded. Campaign performance has been refreshed.');
      await Promise.all([mutate(), mutateSpend()]);
    } catch (cause) {
      setFeedback(cause instanceof Error ? cause.message : 'Unable to save the spend record.');
    } finally {
      setSaving(false);
    }
  };

  if (error || spendError) {
    const cause = error || spendError;
    return <main className="mx-auto flex min-h-screen max-w-4xl flex-col gap-5 px-4 py-8 sm:px-6"><Link href="/" className="inline-flex items-center gap-2 text-sm text-muted-foreground"><ArrowLeft aria-hidden="true" className="size-4" />Back to CRM</Link><Alert variant="destructive"><ShieldAlert aria-hidden="true" className="size-4" /><AlertTitle>Unable to load marketing</AlertTitle><AlertDescription>{cause.message}</AlertDescription></Alert></main>;
  }

  const metrics = data?.metrics;
  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6 lg:py-8">
        <header className="flex flex-col justify-between gap-4 border-b pb-5 sm:flex-row sm:items-end">
          <div className="flex flex-col gap-3"><Link href="/" className="inline-flex w-fit items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft aria-hidden="true" className="size-4" />Back to CRM</Link><div><p className="text-xs font-medium uppercase tracking-[0.16em] text-primary">OIK Investments / Growth</p><h1 className="mt-1 text-3xl font-semibold tracking-tight text-balance">Marketing</h1><p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">Connect campaign spend to lead quality, won deals, and attributed revenue.</p></div></div>
          <div className="flex flex-wrap gap-2"><Button variant="outline" asChild><Link href="/reports">Full reports & UTM builder</Link></Button><Button variant="outline" onClick={() => void Promise.all([mutate(), mutateSpend()])}><RefreshCw data-icon="inline-start" />Refresh</Button></div>
        </header>

        <section aria-label="Marketing filters" className="flex flex-col gap-3 rounded-lg border bg-card p-4 md:flex-row md:items-end md:justify-between">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="grid gap-1.5 text-sm">From<Input aria-label="From date" type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
            <label className="grid gap-1.5 text-sm">To<Input aria-label="To date" type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
            <div className="grid gap-1.5 text-sm"><Label htmlFor="marketing-model">Attribution</Label><Select value={model} onValueChange={(value: 'first' | 'last') => setModel(value)}><SelectTrigger id="marketing-model"><SelectValue /></SelectTrigger><SelectContent><SelectGroup><SelectItem value="first">First touch</SelectItem><SelectItem value="last">Last touch</SelectItem></SelectGroup></SelectContent></Select></div>
            <div className="flex items-end"><p className="text-xs text-muted-foreground">{from || to ? 'Custom range (UTC)' : 'Last 30 days'}</p></div>
          </div>
          <Badge variant="outline" className="w-fit">{data?.role === 'rep' ? 'My attributed leads' : 'Team campaigns'}</Badge>
        </section>

        {feedback && <Alert role="status"><AlertTitle>Marketing update</AlertTitle><AlertDescription>{feedback}</AlertDescription></Alert>}
        <section aria-label="Marketing summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Card><CardContent className="flex items-start justify-between gap-3 p-5"><div><p className="text-sm text-muted-foreground">Attributed leads</p><p className="mt-2 text-2xl font-semibold tabular-nums">{isLoading ? '—' : number(metrics?.leads)}</p><p className="mt-1 text-xs text-muted-foreground">{number(metrics?.qualified)} qualified</p></div><Users aria-hidden="true" className="size-5 text-primary" /></CardContent></Card>
          <Card><CardContent className="flex items-start justify-between gap-3 p-5"><div><p className="text-sm text-muted-foreground">Won revenue</p><p className="mt-2 text-2xl font-semibold tabular-nums">{money(metrics?.wonRevenue)}</p><p className="mt-1 text-xs text-muted-foreground">{number(metrics?.won)} won deals</p></div><CircleDollarSign aria-hidden="true" className="size-5 text-primary" /></CardContent></Card>
          <Card><CardContent className="flex items-start justify-between gap-3 p-5"><div><p className="text-sm text-muted-foreground">Ad spend</p><p className="mt-2 text-2xl font-semibold tabular-nums">{money(metrics?.spend, metrics?.spendCurrency || 'NGN')}</p><p className="mt-1 text-xs text-muted-foreground">{metrics?.costPerLead == null ? 'Spend or attribution unavailable' : `${money(metrics.costPerLead, metrics.spendCurrency || 'NGN')} per lead`}</p></div><CircleDollarSign aria-hidden="true" className="size-5 text-primary" /></CardContent></Card>
          <Card><CardContent className="flex items-start justify-between gap-3 p-5"><div><p className="text-sm text-muted-foreground">Return on ad spend</p><p className="mt-2 text-2xl font-semibold tabular-nums">{metrics?.returnOnAdSpend == null ? 'Unavailable' : `${number(metrics.returnOnAdSpend, 2)}×`}</p><p className="mt-1 text-xs text-muted-foreground">Won revenue divided by recorded spend</p></div><BarChart3 aria-hidden="true" className="size-5 text-primary" /></CardContent></Card>
        </section>

        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(320px,0.8fr)]">
          <Card className="overflow-hidden"><CardHeader><CardTitle>Campaign performance</CardTitle><CardDescription>Lead quality and sales outcomes grouped by the selected attribution model.</CardDescription></CardHeader><CardContent className="overflow-x-auto"><table className="w-full min-w-[700px] text-left text-sm"><thead><tr className="border-b text-xs text-muted-foreground"><th className="py-3 pr-4">Campaign</th><th className="px-3 py-3">Leads</th><th className="px-3 py-3">Qualified</th><th className="px-3 py-3">Won</th><th className="px-3 py-3">Revenue</th><th className="px-3 py-3">Spend</th><th className="px-3 py-3">ROAS</th></tr></thead><tbody>{(data?.campaigns || []).length ? data!.campaigns.map((row) => <tr key={row.key} className="border-b last:border-0"><th scope="row" className="max-w-64 truncate py-3 pr-4 font-medium">{row.key}</th><td className="px-3 py-3 tabular-nums">{number(row.leads)}</td><td className="px-3 py-3 tabular-nums">{number(row.qualified)}</td><td className="px-3 py-3 tabular-nums">{number(row.won)}</td><td className="px-3 py-3 tabular-nums">{money(row.wonRevenue)}</td><td className="px-3 py-3 tabular-nums">{row.currency === 'mixed' ? 'Mixed currencies' : money(row.spend, row.currency || 'NGN')}</td><td className="px-3 py-3 tabular-nums">{row.returnOnAdSpend == null ? '—' : `${number(row.returnOnAdSpend, 2)}×`}</td></tr>) : <tr><td colSpan={7} className="py-8 text-center text-muted-foreground">No campaign attribution in this period.</td></tr>}</tbody></table></CardContent></Card>

          {isManager ? <Card><CardHeader><CardTitle>Record campaign spend</CardTitle><CardDescription>Manual spend records feed the campaign ROI and cost metrics.</CardDescription></CardHeader><CardContent><form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void addSpend(event)}>
            <label className="grid gap-1.5 text-sm">Platform<select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={spendForm.platform} onChange={(event) => setSpendForm({ ...spendForm, platform: event.target.value })}><option value="facebook">Meta / Facebook</option><option value="instagram">Instagram</option><option value="google">Google</option><option value="tiktok">TikTok</option><option value="linkedin">LinkedIn</option><option value="other">Other</option></select></label>
            <label className="grid gap-1.5 text-sm">Currency<select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={spendForm.currency} onChange={(event) => setSpendForm({ ...spendForm, currency: event.target.value })}><option value="NGN">NGN</option><option value="USD">USD</option><option value="GBP">GBP</option><option value="EUR">EUR</option></select></label>
            <label className="grid gap-1.5 text-sm sm:col-span-2">Campaign name<Input value={spendForm.campaignName} onChange={(event) => setSpendForm({ ...spendForm, campaignName: event.target.value })} required maxLength={200} /></label>
            <label className="grid gap-1.5 text-sm">Ad set name<Input value={spendForm.adSetName} onChange={(event) => setSpendForm({ ...spendForm, adSetName: event.target.value })} maxLength={200} /></label>
            <label className="grid gap-1.5 text-sm">Ad name<Input value={spendForm.adName} onChange={(event) => setSpendForm({ ...spendForm, adName: event.target.value })} maxLength={200} /></label>
            <label className="grid gap-1.5 text-sm">Spend date<Input type="date" value={spendForm.date} onChange={(event) => setSpendForm({ ...spendForm, date: event.target.value })} required /></label>
            <label className="grid gap-1.5 text-sm">Amount<Input type="number" min="0" max="1000000000" step="0.01" value={spendForm.amount} onChange={(event) => setSpendForm({ ...spendForm, amount: event.target.value })} required /></label>
            <Button className="sm:col-span-2" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save spend record'}</Button>
          </form></CardContent></Card> : <Card><CardHeader><CardTitle>Campaign workspace</CardTitle><CardDescription>Attribution is limited to the signed-in representative.</CardDescription></CardHeader><CardContent className="flex flex-col gap-3 text-sm text-muted-foreground"><p>Campaign spend and team-wide attribution are available to managers.</p><Button variant="outline" asChild><Link href="/reports">Open marketing reports</Link></Button></CardContent></Card>}
        </div>

        <Card className="overflow-hidden"><CardHeader><CardTitle>Marketer performance</CardTitle><CardDescription>Lead ownership and closed revenue for the selected period.</CardDescription></CardHeader><CardContent className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm"><thead><tr className="border-b text-xs text-muted-foreground"><th className="py-3 pr-4">Marketer / representative</th><th className="px-3 py-3">Leads</th><th className="px-3 py-3">Qualified</th><th className="px-3 py-3">Won</th><th className="px-3 py-3">Win rate</th><th className="px-3 py-3">Won revenue</th></tr></thead><tbody>{(data?.representatives || []).length ? data!.representatives.map((rep) => <tr key={rep.id} className="border-b last:border-0"><th scope="row" className="py-3 pr-4 font-medium">{rep.name}</th><td className="px-3 py-3 tabular-nums">{number(rep.leads)}</td><td className="px-3 py-3 tabular-nums">{number(rep.qualified)}</td><td className="px-3 py-3 tabular-nums">{number(rep.won)}</td><td className="px-3 py-3 tabular-nums">{number(rep.winRate, 1)}%</td><td className="px-3 py-3 tabular-nums">{money(rep.wonRevenue)}</td></tr>) : <tr><td colSpan={6} className="py-8 text-center text-muted-foreground">No assigned marketer activity in this period.</td></tr>}</tbody></table></CardContent></Card>

        {isManager && <Card className="overflow-hidden"><CardHeader><CardTitle>Recorded spend</CardTitle><CardDescription>Latest manual ad spend in the selected date range.</CardDescription></CardHeader><CardContent className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm"><thead><tr className="border-b text-xs text-muted-foreground"><th className="py-3 pr-4">Date</th><th className="px-3 py-3">Platform</th><th className="px-3 py-3">Campaign</th><th className="px-3 py-3">Ad set / ad</th><th className="px-3 py-3">Amount</th></tr></thead><tbody>{spendRows.length ? spendRows.map((row) => <tr key={row._id} className="border-b last:border-0"><td className="py-3 pr-4">{new Date(row.date).toLocaleDateString('en-NG')}</td><td className="px-3 py-3 capitalize">{row.platform}</td><td className="px-3 py-3">{row.campaignName}</td><td className="px-3 py-3">{[row.adSetName, row.adName].filter(Boolean).join(' / ') || '—'}</td><td className="px-3 py-3 tabular-nums">{money(row.amount, row.currency)}</td></tr>) : <tr><td colSpan={5} className="py-8 text-center text-muted-foreground">No spend recorded in this period.</td></tr>}</tbody></table></CardContent></Card>}
      </div>
    </main>
  );
}
