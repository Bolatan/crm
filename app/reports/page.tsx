'use client';

import { useMemo, useState } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { ArrowDownToLine, ArrowLeft, BarChart3, CircleDollarSign, Download, FileSpreadsheet, Printer, RefreshCw, ShieldAlert, Users } from 'lucide-react';

type MetricSet = {
  leads: number;
  qualified: number;
  won: number;
  pipelineValue: number;
  wonRevenue: number;
  winRate: number;
  averageResponseMinutes: number | null;
  medianResponseMinutes: number | null;
  spend: number | null;
  spendCurrency: string | null;
  costPerLead: number | null;
  costPerQualifiedLead: number | null;
  costPerWonDeal: number | null;
  returnOnAdSpend: number | null;
};
type ReportRow = {
  key: string;
  leads: number;
  qualified: number;
  won: number;
  wonRevenue: number;
  pipelineValue?: number;
  winRate?: number;
  averageResponseMinutes: number | null;
  medianResponseMinutes?: number | null;
  spend?: number;
  currency?: string | null;
  costPerLead?: number | null;
  costPerQualifiedLead?: number | null;
  costPerWonDeal?: number | null;
  returnOnAdSpend?: number | null;
};
type Dashboard = {
  role: string;
  model: 'first' | 'last';
  metrics: MetricSet;
  sources: ReportRow[];
  campaigns: ReportRow[];
  adSets: ReportRow[];
  ads: ReportRow[];
  stages: ReportRow[];
  representatives: Array<{ id: string; name: string; leads: number; qualified: number; won: number; wonRevenue: number; pipelineValue: number; medianResponseMinutes: number | null; winRate: number }>;
  ingestion: Array<{ provider: string; received: number; processed: number; failed: number; leadsCreated: number; unmatched: number }>;
  limits: { leadRows: boolean; ingestionRows: boolean };
};
type SpendRecord = { id?: string; platform: string; campaignName: string; adSetName?: string; adName?: string; date: string; amount: number; currency: string };

const fetchJson = async (url: string) => {
  const response = await apiFetch(url);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
};
const money = (value: number | null | undefined, currency = 'NGN') => value == null
  ? 'Unavailable'
  : new Intl.NumberFormat('en-NG', { style: 'currency', currency: currency === 'mixed' ? 'NGN' : currency, maximumFractionDigits: 0 }).format(value);
const number = (value: number | null | undefined, digits = 0) => value == null ? '—' : new Intl.NumberFormat('en', { maximumFractionDigits: digits }).format(value);
const chartConfig = {
  leads: { label: 'Leads', color: 'var(--chart-1)' },
  wonRevenue: { label: 'Won revenue', color: 'var(--chart-2)' },
} satisfies ChartConfig;

function MetricCard({ label, value, note, icon: Icon }: { label: string; value: string; note: string; icon: typeof Users }) {
  return (
    <Card className="border-border/70 shadow-none">
      <CardContent className="flex items-start justify-between gap-3 p-5">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="mt-2 truncate text-2xl font-semibold tracking-tight">{value}</p>
          <p className="mt-1 text-xs text-muted-foreground">{note}</p>
        </div>
        <span className="rounded-md bg-muted p-2 text-primary"><Icon aria-hidden="true" className="size-4" /></span>
      </CardContent>
    </Card>
  );
}

function PerformanceChart({ title, description, rows, valueKey = 'leads' }: { title: string; description: string; rows: ReportRow[]; valueKey?: 'leads' | 'wonRevenue' }) {
  const data = rows.slice(0, 8).map((row) => ({ name: row.key.length > 18 ? `${row.key.slice(0, 16)}…` : row.key, [valueKey]: row[valueKey] }));
  return (
    <Card className="border-border/70 shadow-none">
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        {data.length ? (
          <ChartContainer config={chartConfig} className="h-64 w-full aspect-auto">
            <BarChart data={data} margin={{ left: 4, right: 8, top: 8, bottom: 8 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="name" tickLine={false} axisLine={false} tickMargin={8} interval={0} />
              <YAxis tickLine={false} axisLine={false} width={36} />
              <ChartTooltip cursor={false} content={<ChartTooltipContent />} />
              <Bar dataKey={valueKey} fill={`var(--color-${valueKey})`} radius={[3, 3, 0, 0]} />
            </BarChart>
          </ChartContainer>
        ) : <p className="flex h-64 items-center justify-center text-sm text-muted-foreground">No activity in this period.</p>}
      </CardContent>
    </Card>
  );
}

function PerformanceTable({ title, rows, campaignMode = false }: { title: string; rows: ReportRow[]; campaignMode?: boolean }) {
  return (
    <Card className="border-border/70 shadow-none">
      <CardHeader><CardTitle className="text-base">{title}</CardTitle><CardDescription>Calculated from the selected attribution model and date range.</CardDescription></CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead><tr className="border-b text-xs text-muted-foreground">
            <th className="py-3 pr-4 font-medium">{campaignMode ? 'Campaign' : 'Group'}</th><th className="px-3 py-3 font-medium">Leads</th><th className="px-3 py-3 font-medium">Qualified</th><th className="px-3 py-3 font-medium">Won</th><th className="px-3 py-3 font-medium">Revenue</th><th className="px-3 py-3 font-medium">Pipeline</th><th className="px-3 py-3 font-medium">Median response</th><th className="px-3 py-3 font-medium">Win rate</th><th className="px-3 py-3 font-medium">Spend</th><th className="px-3 py-3 font-medium">Cost / lead</th><th className="px-3 py-3 font-medium">Cost / qualified</th><th className="px-3 py-3 font-medium">ROAS</th>
          </tr></thead>
          <tbody>{rows.length ? rows.map((row) => (
            <tr key={row.key} className="border-b last:border-0">
              <th scope="row" className="max-w-56 truncate py-3 pr-4 font-medium">{row.key}</th>
              <td className="px-3 py-3 tabular-nums">{number(row.leads)}</td><td className="px-3 py-3 tabular-nums">{number(row.qualified)}</td><td className="px-3 py-3 tabular-nums">{number(row.won)}</td>
              <td className="px-3 py-3 tabular-nums">{money(row.wonRevenue)}</td>
              <td className="px-3 py-3 tabular-nums">{money(row.pipelineValue)}</td>
              <td className="px-3 py-3 tabular-nums">{row.medianResponseMinutes == null ? '—' : `${number(row.medianResponseMinutes, 1)} min`}</td>
              <td className="px-3 py-3 tabular-nums">{row.winRate == null ? '—' : `${number(row.winRate, 1)}%`}</td>
              <td className="px-3 py-3 tabular-nums">{row.spend == null ? <span className="text-muted-foreground">Unavailable</span> : money(row.spend, row.currency || 'NGN')}</td>
              <td className="px-3 py-3 tabular-nums">{money(row.costPerLead, row.currency || 'NGN')}</td><td className="px-3 py-3 tabular-nums">{money(row.costPerQualifiedLead, row.currency || 'NGN')}</td>
              <td className="px-3 py-3 tabular-nums">{row.returnOnAdSpend == null ? 'Unavailable' : `${number(row.returnOnAdSpend, 2)}×`}</td>
            </tr>
          )) : <tr><td colSpan={12} className="py-8 text-center text-muted-foreground">No matching records.</td></tr>}</tbody>
        </table>
      </CardContent>
    </Card>
  );
}

export default function ReportsPage() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [model, setModel] = useState<'first' | 'last'>('last');
  const [group, setGroup] = useState('campaign');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterSource, setFilterSource] = useState('');
  const [filterPlatform, setFilterPlatform] = useState('');
  const [campaignFilter, setCampaignFilter] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [emailTo, setEmailTo] = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);
  const [spendForm, setSpendForm] = useState({ platform: '', campaignName: '', adSetName: '', adName: '', date: new Date().toISOString().slice(0, 10), amount: '', currency: 'NGN' });
  const [savingSpend, setSavingSpend] = useState(false);
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [utm, setUtm] = useState({ url: '', source: '', medium: '', campaign: '', content: '', term: '' });

  const query = useMemo(() => {
    const params = new URLSearchParams({ model });
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    if (campaignFilter) params.set('campaign', campaignFilter);
    if (ownerFilter) params.set('owner', ownerFilter);
    return params.toString();
  }, [from, to, model, campaignFilter, ownerFilter]);
  const dashboardKey = `/backend/v1/reports/dashboard?${query}`;
  const { data, error, isLoading, mutate } = useSWR<Dashboard>(dashboardKey, fetchJson, { revalidateOnFocus: true });
  const { data: me } = useSWR('/backend/v1/auth/me', fetchJson);
  const isManager = ['admin', 'manager'].includes(me?.user?.role);
  const { data: spendData, mutate: mutateSpend } = useSWR(isManager ? `/backend/v1/reports/spend?${query}` : null, fetchJson);
  const reportQuery = useMemo(() => {
    const params = new URLSearchParams({ group, model });
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    if (filterStatus) params.set('status', filterStatus);
    if (filterSource) params.set('source', filterSource);
    if (filterPlatform) params.set('platform', filterPlatform);
    return params.toString();
  }, [from, to, model, group, filterStatus, filterSource, filterPlatform]);
  const { data: builderData, isLoading: builderLoading } = useSWR(`/backend/v1/reports/builder?${reportQuery}`, fetchJson);
  const exportUrl = `/backend/v1/reports/export.csv?${query}&group=${encodeURIComponent(group)}&source=${encodeURIComponent(filterSource)}&platform=${encodeURIComponent(filterPlatform)}&status=${encodeURIComponent(filterStatus)}`;
  const utmUrl = useMemo(() => {
    try {
      const url = new URL(utm.url);
      if (!['http:', 'https:'].includes(url.protocol)) return '';
      for (const [key, value] of Object.entries({ utm_source: utm.source, utm_medium: utm.medium, utm_campaign: utm.campaign, utm_content: utm.content, utm_term: utm.term })) {
        if (value.trim()) url.searchParams.set(key, value.trim());
      }
      return url.toString();
    } catch { return ''; }
  }, [utm]);
  const utmNamingValid = Object.values(utm).slice(1).every((value) => !value || /^[a-z0-9]+(?:_[a-z0-9]+)*$/.test(value));

  const emailReport = async () => {
    setSendingEmail(true);
    setFormError('');
    setNotice('');
    try {
      const response = await apiFetch('/backend/v1/reports/email-export', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: emailTo, from: from || undefined, to: to || undefined, model, group, campaign: campaignFilter || undefined, owner: ownerFilter || undefined }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || `Unable to email report (${response.status})`);
      setNotice(`Report emailed to ${emailTo}.`);
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Unable to email report.');
    } finally {
      setSendingEmail(false);
    }
  };

  const addSpend = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSavingSpend(true);
    setFormError('');
    setNotice('');
    try {
      const response = await apiFetch('/backend/v1/reports/spend', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...spendForm, amount: Number(spendForm.amount) }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || `Unable to save (${response.status})`);
      setSpendForm((current) => ({ ...current, amount: '' }));
      setNotice('Spend record added. Campaign ROI has been refreshed.');
      await Promise.all([mutate(), mutateSpend()]);
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Unable to save spend record.');
    } finally {
      setSavingSpend(false);
    }
  };

  if (error) return <main className="mx-auto flex min-h-screen max-w-5xl flex-col gap-5 p-6"><Link href="/" className="inline-flex items-center gap-2 text-sm text-muted-foreground"><ArrowLeft aria-hidden="true" className="size-4" />Back to CRM</Link><Alert variant="destructive"><ShieldAlert aria-hidden="true" className="size-4" /><AlertTitle>Unable to load reports</AlertTitle><AlertDescription>{error.message}</AlertDescription></Alert></main>;

  const metrics = data?.metrics;
  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6 lg:py-8">
        <header className="flex flex-col justify-between gap-4 border-b pb-5 sm:flex-row sm:items-end">
          <div className="flex flex-col gap-3">
            <Link href="/" className="inline-flex w-fit items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft aria-hidden="true" className="size-4" />Back to CRM</Link>
            <div><p className="text-xs font-medium uppercase tracking-[0.16em] text-primary">OIK Investments / Analytics</p><h1 className="mt-1 text-3xl font-semibold tracking-tight text-balance">Marketing performance</h1><p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">Trace lead quality and revenue back to the campaigns that created them.</p></div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" asChild><a href={exportUrl}><Download data-icon="inline-start" />Export CSV</a></Button>
            {isManager && <div className="flex items-center gap-2"><Label htmlFor="report-email" className="sr-only">Email report to</Label><Input id="report-email" type="email" autoComplete="email" placeholder="Email report to" className="w-48" value={emailTo} onChange={(event) => setEmailTo(event.target.value)} /><Button variant="outline" disabled={!emailTo || sendingEmail} onClick={emailReport}>{sendingEmail ? 'Sending…' : 'Email CSV'}</Button></div>}
            <Button variant="outline" onClick={() => window.print()}><Printer data-icon="inline-start" />Print / PDF</Button>
            <Button variant="outline" onClick={() => mutate()} aria-label="Refresh reports"><RefreshCw aria-hidden="true" className="size-4" /></Button>
          </div>
        </header>

        <section aria-label="Report filters" className="flex flex-col gap-3 rounded-lg border bg-card p-4 md:flex-row md:items-end md:justify-between">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            <div className="flex flex-col gap-1.5"><Label htmlFor="report-from">From</Label><Input id="report-from" type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></div>
            <div className="flex flex-col gap-1.5"><Label htmlFor="report-to">To</Label><Input id="report-to" type="date" value={to} onChange={(event) => setTo(event.target.value)} /></div>
            <div className="flex flex-col gap-1.5"><Label htmlFor="attribution-model">Attribution model</Label><Select value={model} onValueChange={(value: 'first' | 'last') => setModel(value)}><SelectTrigger id="attribution-model"><SelectValue /></SelectTrigger><SelectContent><SelectGroup><SelectItem value="first">First touch</SelectItem><SelectItem value="last">Last touch</SelectItem></SelectGroup></SelectContent></Select></div>
            <div className="flex flex-col gap-1.5"><Label htmlFor="dashboard-campaign">Campaign</Label><Select value={campaignFilter || 'all'} onValueChange={(value) => setCampaignFilter(value === 'all' ? '' : value)}><SelectTrigger id="dashboard-campaign"><SelectValue placeholder="All campaigns" /></SelectTrigger><SelectContent><SelectGroup><SelectItem value="all">All campaigns</SelectItem>{(data?.campaigns || []).map((row) => <SelectItem key={row.key} value={row.key}>{row.key}</SelectItem>)}</SelectGroup></SelectContent></Select></div>
            <div className="flex flex-col gap-1.5"><Label htmlFor="dashboard-owner">Representative</Label><Select value={ownerFilter || 'all'} onValueChange={(value) => setOwnerFilter(value === 'all' ? '' : value)}><SelectTrigger id="dashboard-owner"><SelectValue placeholder="All representatives" /></SelectTrigger><SelectContent><SelectGroup><SelectItem value="all">All representatives</SelectItem>{(data?.representatives || []).filter((row) => row.id !== 'unassigned').map((row) => <SelectItem key={row.id} value={row.id}>{row.name}</SelectItem>)}</SelectGroup></SelectContent></Select></div>
            <div className="flex flex-col justify-end"><p className="text-xs text-muted-foreground">{from || to ? 'Custom range (UTC)' : 'Default range: last 30 days'}</p></div>
          </div>
          <Badge variant="outline" className="w-fit">{data?.role === 'rep' ? 'My records' : data?.role === 'manager' ? 'Assigned team' : 'All-team reporting'}</Badge>
        </section>

        {notice && <Alert><AlertTitle>Update complete</AlertTitle><AlertDescription>{notice}</AlertDescription></Alert>}
        {data?.limits?.leadRows && <Alert><AlertTitle>Large report</AlertTitle><AlertDescription>Metrics are capped to the latest 20,000 lead records in this date range. Narrow the dates to see a complete slice.</AlertDescription></Alert>}

        <section aria-label="Performance summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {isLoading || !metrics ? Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-32 rounded-lg" />) : <>
            <MetricCard label="Lead volume" value={number(metrics.leads)} note={`${number(metrics.qualified)} qualified`} icon={Users} />
            <MetricCard label="Median first response" value={metrics.medianResponseMinutes == null ? '—' : `${number(metrics.medianResponseMinutes, 1)} min`} note="Among leads with a recorded response" icon={RefreshCw} />
            <MetricCard label="Funnel conversion" value={`${number(metrics.leads ? (metrics.qualified / metrics.leads) * 100 : 0, 1)}%`} note={`${number(metrics.qualified)} qualified of ${number(metrics.leads)} leads`} icon={BarChart3} />
            <MetricCard label="Open pipeline" value={money(metrics.pipelineValue)} note="Value in active lead stages" icon={CircleDollarSign} />
            <MetricCard label="Win rate" value={`${number(metrics.winRate, 1)}%`} note={`${number(metrics.won)} won deals`} icon={FileSpreadsheet} />
            <MetricCard label="Won revenue" value={money(metrics.wonRevenue)} note="For selected date range" icon={CircleDollarSign} />
          </>}
        </section>

        {metrics && metrics.spend == null && <Alert><CircleDollarSign aria-hidden="true" className="size-4" /><AlertTitle>{data?.role === 'rep' ? 'Spend metrics unavailable in rep view' : 'No spend records for this period'}</AlertTitle><AlertDescription>{data?.role === 'rep' ? 'Lead and revenue reporting remains available; spend values are limited to managers and admins.' : 'Lead and revenue reporting remains available. Add manual spend records below to calculate cost and return metrics.'}</AlertDescription></Alert>}

        <section className="grid gap-4 lg:grid-cols-2" aria-label="Lead and revenue charts">
          <PerformanceChart title="Leads by source" description="Lead volume by captured source." rows={data?.sources || []} />
          <PerformanceChart title="Won revenue by campaign" description="Revenue credited to the selected touchpoint." rows={data?.campaigns || []} valueKey="wonRevenue" />
        </section>

        <PerformanceTable title="Source performance" rows={data?.sources || []} />

        <PerformanceTable title="Campaign ROI" rows={data?.campaigns || []} campaignMode />

        <section className="grid gap-4 lg:grid-cols-2" aria-label="Ad set and ad return breakdown">
          <PerformanceTable title="Ad set performance" rows={data?.adSets || []} />
          <PerformanceTable title="Ad performance" rows={data?.ads || []} />
        </section>

        <Card className="border-border/70 shadow-none">
          <CardHeader><CardTitle className="text-base">Report builder</CardTitle><CardDescription>Filter a working view and export the matching lead records as CSV.</CardDescription></CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="flex flex-col gap-1.5"><Label htmlFor="builder-group">Group by</Label><Select value={group} onValueChange={setGroup}><SelectTrigger id="builder-group"><SelectValue /></SelectTrigger><SelectContent><SelectGroup><SelectItem value="campaign">Campaign</SelectItem><SelectItem value="source">Source</SelectItem><SelectItem value="platform">Platform</SelectItem><SelectItem value="status">Status</SelectItem><SelectItem value="owner">Owner</SelectItem><SelectItem value="utm_source">UTM source</SelectItem><SelectItem value="utm_campaign">UTM campaign</SelectItem></SelectGroup></SelectContent></Select></div>
              <div className="flex flex-col gap-1.5"><Label htmlFor="builder-source">Source filter</Label><Input id="builder-source" value={filterSource} onChange={(event) => setFilterSource(event.target.value)} placeholder="Any source" /></div>
              <div className="flex flex-col gap-1.5"><Label htmlFor="builder-platform">Platform filter</Label><Input id="builder-platform" value={filterPlatform} onChange={(event) => setFilterPlatform(event.target.value)} placeholder="Any platform" /></div>
              <div className="flex flex-col gap-1.5"><Label htmlFor="builder-status">Status filter</Label><Input id="builder-status" value={filterStatus} onChange={(event) => setFilterStatus(event.target.value)} placeholder="Any status" /></div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[540px] text-left text-sm"><thead><tr className="border-b text-xs text-muted-foreground"><th className="py-3 pr-4 font-medium">{group}</th><th className="px-3 py-3 font-medium">Leads</th><th className="px-3 py-3 font-medium">Qualified</th><th className="px-3 py-3 font-medium">Won</th><th className="px-3 py-3 font-medium">Revenue</th><th className="px-3 py-3 font-medium">Avg. response</th></tr></thead>
                <tbody>{builderLoading ? <tr><td colSpan={6} className="py-6"><Skeleton className="h-8 w-full" /></td></tr> : (builderData?.rows || []).map((row: ReportRow) => <tr key={row.key} className="border-b last:border-0"><th scope="row" className="py-3 pr-4 font-medium">{row.key}</th><td className="px-3 py-3">{number(row.leads)}</td><td className="px-3 py-3">{number(row.qualified)}</td><td className="px-3 py-3">{number(row.won)}</td><td className="px-3 py-3">{money(row.wonRevenue)}</td><td className="px-3 py-3">{row.averageResponseMinutes == null ? '—' : `${number(row.averageResponseMinutes, 1)} min`}</td></tr>)}</tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">{number(builderData?.count)} matching records · filters apply to the report table. CSV export uses the selected date range and attribution model.</p>
          </CardContent>
        </Card>

        <Card className="border-border/70 shadow-none print:hidden">
          <CardHeader><CardTitle className="text-base">UTM link builder</CardTitle><CardDescription>Create tracked campaign URLs with consistent lowercase snake_case values.</CardDescription></CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="flex flex-col gap-1.5 sm:col-span-2 lg:col-span-3"><Label htmlFor="utm-url">Landing page URL</Label><Input id="utm-url" type="url" placeholder="https://example.com/landing" value={utm.url} onChange={(event) => setUtm({ ...utm, url: event.target.value })} /></div>
              {(['source', 'medium', 'campaign', 'content', 'term'] as const).map((field) => <div key={field} className="flex flex-col gap-1.5"><Label htmlFor={`utm-${field}`}>utm_{field}{field === 'source' || field === 'medium' || field === 'campaign' ? ' *' : ''}</Label><Input id={`utm-${field}`} required={field === 'source' || field === 'medium' || field === 'campaign'} value={utm[field]} onChange={(event) => setUtm({ ...utm, [field]: event.target.value.toLowerCase().replaceAll(' ', '_') })} placeholder={field === 'source' ? 'meta' : field === 'medium' ? 'paid_social' : field === 'campaign' ? 'spring_launch' : 'variant_a'} /></div>)}
            </div>
            <p className="text-xs text-muted-foreground">Use lowercase letters, numbers and underscores. Example: paid_social, spring_launch.</p>
            <div className="flex flex-col gap-3 rounded-md bg-muted p-3 sm:flex-row sm:items-center sm:justify-between"><p className="min-w-0 break-all font-mono text-xs" aria-live="polite">{utmUrl && utmNamingValid ? utmUrl : 'Enter an http(s) URL and valid UTM values to preview your link.'}</p><Button type="button" variant="outline" disabled={!utmUrl || !utmNamingValid} onClick={async () => { await navigator.clipboard.writeText(utmUrl); setNotice('UTM link copied to clipboard.'); }}><Download data-icon="inline-start" />Copy link</Button></div>
          </CardContent>
        </Card>

        <section className="grid gap-4 lg:grid-cols-2">
          <Card className="border-border/70 shadow-none"><CardHeader><CardTitle className="text-base">Lead ingestion health</CardTitle><CardDescription>Webhook events received during this report period.</CardDescription></CardHeader><CardContent className="overflow-x-auto"><table className="w-full min-w-[420px] text-left text-sm"><thead><tr className="border-b text-xs text-muted-foreground"><th className="py-3 pr-4 font-medium">Provider</th><th className="px-3 py-3 font-medium">Received</th><th className="px-3 py-3 font-medium">Processed</th><th className="px-3 py-3 font-medium">Failed</th><th className="px-3 py-3 font-medium">Unmatched</th></tr></thead><tbody>{(data?.ingestion || []).length ? data?.ingestion.map((row) => <tr key={row.provider} className="border-b last:border-0"><th scope="row" className="py-3 pr-4 font-medium capitalize">{row.provider}</th><td className="px-3 py-3">{number(row.received)}</td><td className="px-3 py-3">{number(row.processed)}</td><td className="px-3 py-3">{row.failed ? <Badge variant="destructive">{number(row.failed)}</Badge> : '0'}</td><td className="px-3 py-3">{number(row.unmatched)}</td></tr>) : <tr><td colSpan={5} className="py-7 text-center text-muted-foreground">No webhook events in this period.</td></tr>}</tbody></table></CardContent></Card>
          <Card className="border-border/70 shadow-none"><CardHeader><CardTitle className="text-base">Team performance by representative</CardTitle><CardDescription>Response time, conversion and pipeline for coaching.</CardDescription></CardHeader><CardContent className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm"><thead><tr className="border-b text-xs text-muted-foreground"><th className="py-3 pr-4 font-medium">Representative</th><th className="px-3 py-3 font-medium">Leads</th><th className="px-3 py-3 font-medium">Median response</th><th className="px-3 py-3 font-medium">Pipeline</th><th className="px-3 py-3 font-medium">Win rate</th><th className="px-3 py-3 font-medium">Won revenue</th></tr></thead><tbody>{(data?.representatives || []).length ? data?.representatives.map((row) => <tr key={row.id} className="border-b last:border-0"><th scope="row" className="py-3 pr-4 font-medium">{row.name}</th><td className="px-3 py-3">{number(row.leads)}</td><td className="px-3 py-3">{row.medianResponseMinutes == null ? '—' : `${number(row.medianResponseMinutes, 1)} min`}</td><td className="px-3 py-3">{money(row.pipelineValue)}</td><td className="px-3 py-3">{number(row.winRate, 1)}%</td><td className="px-3 py-3">{money(row.wonRevenue)}</td></tr>) : <tr><td colSpan={6} className="py-7 text-center text-muted-foreground">No owner activity in this period.</td></tr>}</tbody></table></CardContent></Card>
        </section>

        {isManager && <Card className="border-border/70 shadow-none print:hidden"><CardHeader><CardTitle className="text-base">Record campaign spend</CardTitle><CardDescription>Manual spend data stays in this CRM. No ad account connection or external data sync is configured.</CardDescription></CardHeader><CardContent className="flex flex-col gap-5">
          {formError && <Alert variant="destructive"><AlertTitle>Could not save spend</AlertTitle><AlertDescription>{formError}</AlertDescription></Alert>}
          <form onSubmit={addSpend} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="flex flex-col gap-1.5"><Label htmlFor="spend-platform">Platform</Label><Input id="spend-platform" required maxLength={40} value={spendForm.platform} onChange={(event) => setSpendForm({ ...spendForm, platform: event.target.value })} placeholder="Meta, Google…" /></div>
            <div className="flex flex-col gap-1.5"><Label htmlFor="spend-campaign">Campaign</Label><Input id="spend-campaign" required maxLength={200} value={spendForm.campaignName} onChange={(event) => setSpendForm({ ...spendForm, campaignName: event.target.value })} /></div>
            <div className="flex flex-col gap-1.5"><Label htmlFor="spend-adset">Ad set (optional)</Label><Input id="spend-adset" maxLength={200} value={spendForm.adSetName} onChange={(event) => setSpendForm({ ...spendForm, adSetName: event.target.value })} /></div>
            <div className="flex flex-col gap-1.5"><Label htmlFor="spend-ad">Ad (optional)</Label><Input id="spend-ad" maxLength={200} value={spendForm.adName} onChange={(event) => setSpendForm({ ...spendForm, adName: event.target.value })} /></div>
            <div className="flex flex-col gap-1.5"><Label htmlFor="spend-date">Spend date</Label><Input id="spend-date" type="date" required value={spendForm.date} onChange={(event) => setSpendForm({ ...spendForm, date: event.target.value })} /></div>
            <div className="flex flex-col gap-1.5"><Label htmlFor="spend-amount">Spend amount</Label><Input id="spend-amount" type="number" min="0" max="1000000000" step="0.01" required value={spendForm.amount} onChange={(event) => setSpendForm({ ...spendForm, amount: event.target.value })} /></div>
            <div className="flex flex-col gap-1.5"><Label htmlFor="spend-currency">Currency</Label><Input id="spend-currency" minLength={3} maxLength={3} required value={spendForm.currency} onChange={(event) => setSpendForm({ ...spendForm, currency: event.target.value.toUpperCase() })} /></div>
            <div className="flex items-end"><Button type="submit" disabled={savingSpend} className="w-full sm:w-auto"><ArrowDownToLine data-icon="inline-start" />{savingSpend ? 'Saving…' : 'Add spend'}</Button></div>
          </form>
          {Array.isArray(spendData?.spend) && spendData.spend.length > 0 && <div className="overflow-x-auto"><p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Recent manual entries</p><table className="w-full min-w-[540px] text-left text-sm"><thead><tr className="border-b text-xs text-muted-foreground"><th className="py-3 pr-4 font-medium">Date</th><th className="px-3 py-3 font-medium">Platform</th><th className="px-3 py-3 font-medium">Campaign / ad</th><th className="px-3 py-3 font-medium">Amount</th></tr></thead><tbody>{spendData.spend.slice(0, 8).map((row: SpendRecord) => <tr key={row.id || `${row.date}-${row.campaignName}`} className="border-b last:border-0"><td className="py-3 pr-4">{new Date(row.date).toLocaleDateString()}</td><td className="px-3 py-3 capitalize">{row.platform}</td><td className="px-3 py-3">{[row.campaignName, row.adSetName, row.adName].filter(Boolean).join(' / ')}</td><td className="px-3 py-3">{money(row.amount, row.currency)}</td></tr>)}</tbody></table></div>}
        </CardContent></Card>}

        <footer className="border-t pt-4 text-xs leading-relaxed text-muted-foreground">Attribution is based on recorded first-touch or last-touch data. Ad-platform conversion feedback is not enabled without a connected provider and verified consent. Reports are limited to the current user&apos;s records for sales representatives.</footer>
      </div>
    </main>
  );
}
