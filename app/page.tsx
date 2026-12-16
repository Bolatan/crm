'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ConversationRecord, Lead, LeadStatus, LEAD_STATUSES, LEAD_SOURCES } from '@/lib/leads';
import { apiFetch, signOut } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Facebook,
  Instagram,
  Music2,
  Globe,
  Search,
  Plus,
  Users,
  BarChart3,
  TrendingUp,
  Workflow,
  DollarSign,
  UserPlus,
  Trash2,
  RefreshCw,
  LogOut,
  Plug,
  MessageCircle,
  Linkedin,
  Eye,
  Megaphone,
} from 'lucide-react';

const STATUS_STYLES: Record<LeadStatus, string> = {
  new: 'bg-sky-100 text-sky-800 border-sky-200',
  contacted: 'bg-amber-100 text-amber-800 border-amber-200',
  qualified: 'bg-violet-100 text-violet-800 border-violet-200',
  nurturing: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  disqualified: 'bg-rose-100 text-rose-800 border-rose-200',
  converted: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  won: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  lost: 'bg-slate-200 text-slate-600 border-slate-300',
};

function SourceIcon({ source }: { source: Lead['source'] }) {
  const cls = 'h-3.5 w-3.5';
  switch (source) {
    case 'facebook':
    case 'messenger':
      return <Facebook className={`${cls} text-[#1877F2]`} />;
    case 'instagram':
      return <Instagram className={`${cls} text-pink-600`} />;
    case 'linkedin':
      return <Linkedin className={`${cls} text-[#0A66C2]`} />;
    case 'whatsapp':
      return <MessageCircle className={`${cls} text-emerald-600`} />;
    case 'tiktok':
      return <Music2 className={cls} />;
    case 'google':
      return <Globe className={`${cls} text-blue-600`} />;
    case 'website':
      return <Globe className={cls} />;
    default:
      return <UserPlus className={cls} />;
  }
}

function sourceLabel(source: Lead['source']) {
  return LEAD_SOURCES.find((s) => s.value === source)?.label ?? source;
}

function NewLeadDialog({ onCreated }: { onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    source: 'manual',
    campaign: '',
    value: '',
    notes: '',
  });

  const submit = async () => {
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      const res = await apiFetch('/backend/v1/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, value: form.value ? Number(form.value) : null }),
      });
      if (res.ok) {
        setForm({ name: '', email: '', phone: '', source: 'manual', campaign: '', value: '', notes: '' });
        setOpen(false);
        onCreated();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <Plus className="h-4 w-4 mr-1.5" /> Add Prospect
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New prospect</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3 py-2">
          <div className="grid gap-1.5">
            <Label>Name *</Label>
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Jane Cooper"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>Email</Label>
              <Input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="jane@acme.com"
              />
            </div>
            <div className="grid gap-1.5">
              <Label>Phone</Label>
              <Input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="+1 555 000 1234"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>Source</Label>
              <Select value={form.source} onValueChange={(v) => setForm({ ...form, source: v })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LEAD_SOURCES.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>Estimated property value (₦)</Label>
              <Input
                type="number"
                min="0"
                value={form.value}
                onChange={(e) => setForm({ ...form, value: e.target.value })}
                placeholder="50000000"
              />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label>Campaign</Label>
            <Input
              value={form.campaign}
              onChange={(e) => setForm({ ...form, campaign: e.target.value })}
              placeholder="Spring Sale – FB Ads"
            />
          </div>
          <div className="grid gap-1.5">
            <Label>Notes</Label>
            <Textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Internal notes…"
              rows={2}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={saving || !form.name.trim()}>
            {saving ? 'Saving…' : 'Add prospect'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LeadDetailDialog({ lead, onClose }: { lead: Lead | null; onClose: () => void }) {
  const [conversations, setConversations] = useState<ConversationRecord[]>([]);
  const [loadingConv, setLoadingConv] = useState(false);

  useEffect(() => {
    if (!lead) return;
    setLoadingConv(true);
    apiFetch(`/backend/v1/leads/${lead.id}/conversations`)
      .then((r) => (r.ok ? r.json() : { conversations: [] }))
      .then((d) => setConversations(Array.isArray(d.conversations) ? d.conversations : []))
      .catch(() => setConversations([]))
      .finally(() => setLoadingConv(false));
  }, [lead]);

  if (!lead) return null;

  const attributionRows: [string, string | null | undefined][] = [
    ['Platform', lead.platform],
    ['Page', lead.page_name || lead.page_id],
    ['Form', lead.form_name || lead.form_id],
    ['Campaign', lead.campaign || lead.campaign_id],
    ['Ad Set', lead.ad_set || lead.adset_id],
    ['Ad', lead.ad_name || lead.ad_id],
    ['Platform Lead ID', lead.platform_lead_id],
    ['Submission Time', lead.submission_time ? new Date(lead.submission_time).toLocaleString() : null],
    ['UTM Source / Medium', [lead.utm_source, lead.utm_medium].filter(Boolean).join(' / ') || null],
    ['UTM Campaign', lead.utm_campaign],
    ['UTM Content / Term', [lead.utm_content, lead.utm_term].filter(Boolean).join(' / ') || null],
    ['Click IDs', [lead.fbclid && `fbclid:${lead.fbclid}`, lead.gclid && `gclid:${lead.gclid}`, lead.ttclid && `ttclid:${lead.ttclid}`, lead.li_fat_id && `li_fat_id:${lead.li_fat_id}`, lead.click_id && `click:${lead.click_id}`].filter(Boolean).join(', ') || null],
  ];

  const answersEntries = Object.entries({ ...(lead.answers ?? {}), ...(lead.custom_fields ?? {}) });

  return (
    <Dialog open={!!lead} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span>{lead.name}</span>
            <Badge variant="outline" className="gap-1 text-xs">
              <SourceIcon source={lead.source} />
              {sourceLabel(lead.source)}
            </Badge>
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-5 text-sm">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
              Source & Ad Attribution
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-lg border bg-slate-50 p-3">
              {attributionRows.map(([label, val]) => (
                <div key={label} className="min-w-0">
                  <span className="text-xs text-slate-400 block">{label}</span>
                  <span className="font-medium text-slate-800 break-all">{val || '—'}</span>
                </div>
              ))}
            </div>
          </div>

          {answersEntries.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
                Form Responses & Custom Fields
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-lg border p-3">
                {answersEntries.map(([k, v]) => (
                  <div key={k}>
                    <span className="text-xs text-slate-400 block">{k}</span>
                    <span className="text-slate-800 break-words">{String(v)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
              Linked Conversations (Messenger / Instagram DM / WhatsApp)
            </h3>
            {loadingConv ? (
              <p className="text-xs text-slate-400">Loading conversations…</p>
            ) : conversations.length === 0 ? (
              <p className="text-xs text-slate-400">No linked social messaging threads.</p>
            ) : (
              <div className="space-y-3">
                {conversations.map((conv) => (
                  <div key={conv.id} className="rounded-lg border p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <Badge variant="outline" className="capitalize">
                        {conv.channel.replace('_', ' ')}
                      </Badge>
                      {conv.adId && (
                        <span className="text-xs text-slate-500">Click-to-Message Ad: {conv.adId}</span>
                      )}
                    </div>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto">
                      {conv.messages.map((m) => (
                        <div key={m.externalMessageId} className="rounded bg-slate-50 px-2.5 py-1.5 text-xs">
                          <div className="flex justify-between text-slate-400 mb-0.5">
                            <span className="capitalize">{m.direction}</span>
                            <span>{new Date(m.timestamp).toLocaleString()}</span>
                          </div>
                          <p className="text-slate-800">{m.text}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function Dashboard() {
  useEffect(()=>{fetch('/backend/v1/auth/me',{credentials:'same-origin'}).then(r=>r.ok?r.json():null).then(d=>{if(d?.oikMode)window.location.replace('/oik');}).catch(()=>{});},[]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [deleting, setDeleting] = useState<Lead | null>(null);
  const [inspecting, setInspecting] = useState<Lead | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openAlertsCount, setOpenAlertsCount] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, alertRes] = await Promise.all([
        apiFetch('/backend/v1/leads?limit=1000'),
        apiFetch('/backend/v1/ingestion/alerts?acknowledged=false'),
      ]);
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      const json = await res.json();
      if (!Array.isArray(json.leads)) throw new Error('Unexpected response');
      setLeads(json.leads);
      if (alertRes.ok) {
        const alertJson = await alertRes.json().catch(() => ({ alerts: [] }));
        setOpenAlertsCount(Array.isArray(alertJson.alerts) ? alertJson.alerts.length : 0);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load leads');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return leads;
    return leads.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        (l.email ?? '').toLowerCase().includes(q) ||
        (l.phone ?? '').toLowerCase().includes(q) ||
        (l.campaign ?? '').toLowerCase().includes(q),
    );
  }, [leads, search]);

  const stats = useMemo(() => {
    const total = leads.length;
    const won = leads.filter((l) => ['won', 'converted'].includes(l.status));
    const pipeline = leads.filter((l) => !['won', 'lost', 'converted', 'disqualified'].includes(l.status));
    const value = pipeline.reduce((sum, l) => sum + (Number(l.value) || 0), 0);
    const convRate = total ? Math.round((won.length / total) * 100) : 0;
    return { total, won: won.length, pipeline: pipeline.length, value, convRate };
  }, [leads]);

  const changeStatus = async (lead: Lead, status: LeadStatus) => {
    const disqualifiedReason = status === 'disqualified'
      ? window.prompt('Enter the reason for disqualifying this lead:')
      : undefined;
    if (status === 'disqualified' && !disqualifiedReason?.trim()) return;
    setBusyId(lead.id);
    const prev = leads;
    setLeads((ls) => ls.map((l) => (l.id === lead.id ? { ...l, status } : l)));
    try {
      const res = await apiFetch(`/backend/v1/leads/${lead.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, ...(disqualifiedReason ? { disqualified_reason: disqualifiedReason } : {}) }),
      });
      if (!res.ok) setLeads(prev);
    } catch {
      setLeads(prev);
    } finally {
      setBusyId(null);
    }
  };

  const removeLead = async (lead: Lead) => {
    setDeleting(null);
    const prev = leads;
    setLeads((ls) => ls.filter((l) => l.id !== lead.id));
    const res = await apiFetch(`/backend/v1/leads/${lead.id}`, { method: 'DELETE' });
    if (!res.ok) {
      setLeads(prev);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b bg-white sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-lg bg-slate-900 flex items-center justify-center shrink-0">
              <Users className="h-5 w-5 text-white" />
            </div>
            <div className="min-w-0">
              <h1 className="font-semibold text-lg leading-tight">OIK Investments</h1>
              <p className="text-xs text-slate-500 leading-tight">Real Estate Sales CRM</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/lead-management">
              <Button variant="outline" size="sm" className="gap-1.5">
                <UserPlus className="h-4 w-4" />
                <span className="hidden sm:inline">Lead management</span>
              </Button>
            </Link>
            <Link href="/user-management">
              <Button variant="outline" size="sm" className="gap-1.5">
                <Users className="h-4 w-4" />
                <span className="hidden sm:inline">Team access</span>
              </Button>
            </Link>
            <Link href="/sales-pipeline">
              <Button variant="outline" size="sm" className="gap-1.5">
                <TrendingUp className="h-4 w-4" />
                <span className="hidden sm:inline">Sales pipeline</span>
              </Button>
            </Link>
            <Link href="/enterprise">
              <Button variant="outline" size="sm" className="gap-1.5">
                <DollarSign className="h-4 w-4" />
                <span className="hidden sm:inline">Operations &amp; finance</span>
              </Button>
            </Link>
            <Link href="/accounting">
              <Button variant="outline" size="sm" className="gap-1.5">
                <DollarSign className="h-4 w-4" />
                <span className="hidden sm:inline">Accounting</span>
              </Button>
            </Link>
            <Link href="/reports">
              <Button variant="outline" size="sm" className="gap-1.5">
                <BarChart3 className="h-4 w-4" />
                <span className="hidden sm:inline">Reports</span>
              </Button>
            </Link>
            <Link href="/automation">
              <Button variant="outline" size="sm" className="gap-1.5">
                <Workflow className="h-4 w-4" />
                <span className="hidden sm:inline">Automation</span>
              </Button>
            </Link>
            <Link href="/marketing">
              <Button variant="outline" size="sm" className="gap-1.5">
                <Megaphone className="h-4 w-4" />
                <span className="hidden sm:inline">Marketing</span>
              </Button>
            </Link>
            <Link href="/connectors">
              <Button variant="outline" size="sm" className="gap-1.5">
                <Plug className="h-4 w-4" />
                <span className="hidden sm:inline">Connectors</span>
                {openAlertsCount > 0 && (
                  <Badge className="bg-red-600 text-white text-[10px] px-1.5 py-0">
                    {openAlertsCount}
                  </Badge>
                )}
              </Button>
            </Link>
            <Button variant="outline" size="sm" onClick={load} disabled={loading}>
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </Button>
            <NewLeadDialog onCreated={load} />
            <Button variant="outline" size="sm" onClick={signOut} title="Sign out">
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card>
            <CardHeader className="pb-1 pt-4 px-4">
              <CardTitle className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5" /> Total prospects
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4 pt-0">
              <p className="text-2xl font-semibold">{stats.total}</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-1 pt-4 px-4">
              <CardTitle className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
                <TrendingUp className="h-3.5 w-3.5" /> Active opportunities
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4 pt-0">
              <p className="text-2xl font-semibold">{stats.pipeline}</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-1 pt-4 px-4">
              <CardTitle className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
                <DollarSign className="h-3.5 w-3.5" /> Pipeline value (NGN)
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4 pt-0">
              <p className="text-2xl font-semibold">
                ₦{stats.value.toLocaleString('en-NG')}
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-1 pt-4 px-4">
              <CardTitle className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
                <TrendingUp className="h-3.5 w-3.5" /> Conversion rate
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4 pt-0">
              <p className="text-2xl font-semibold">{stats.convRate}%</p>
            </CardContent>
          </Card>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search prospect, email, phone or campaign…"
              className="pl-8 bg-white"
            />
          </div>
        </div>

        {error && (
          <Card className="border-red-200 bg-red-50">
            <CardContent className="px-4 py-3 text-sm text-red-700 flex items-center justify-between">
              {error}
              <Button variant="outline" size="sm" onClick={load}>
                Retry
              </Button>
            </CardContent>
          </Card>
        )}

        {loading && !error ? (
          <div className="space-y-2">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="h-16 rounded-lg bg-slate-200/60 animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 && !error ? (
          <Card className="border-dashed">
            <CardContent className="py-12 text-center text-slate-500">
              <UserPlus className="h-8 w-8 mx-auto mb-3 text-slate-300" />
              <p className="font-medium text-slate-700">No prospects yet</p>
              <p className="text-sm mt-1">
                Leads captured from your social connectors, capture forms, or CSV imports will appear here.
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-2">
            {filtered.map((lead) => (
              <Card key={lead.id} className="hover:shadow-md transition-shadow">
                <CardContent className="px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setInspecting(lead)}
                        className="font-medium hover:underline text-left"
                      >
                        {lead.name}
                      </button>
                      <Badge variant="outline" className="gap-1 text-[11px]">
                        <SourceIcon source={lead.source} />
                        {sourceLabel(lead.source)}
                      </Badge>
                      {lead.campaign && (
                        <span className="text-xs text-slate-400 truncate max-w-[200px]">
                          {lead.campaign}
                        </span>
                      )}
                      {typeof lead.score === 'number' && lead.score > 0 && (
                        <Badge variant="outline" className="text-[11px]">Score {lead.score}</Badge>
                      )}
                      {lead.owner && (
                        <span className="text-xs text-slate-500">
                          Owner: {typeof lead.owner === 'string' ? 'Assigned' : lead.owner.name}
                        </span>
                      )}
                      {Boolean(lead.conversation_ids?.length) && (
                        <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[11px] gap-1">
                          <MessageCircle className="h-3 w-3" /> Conversation
                        </Badge>
                      )}
                      {lead.is_duplicate && (
                        <Badge className="bg-orange-100 text-orange-800 border-orange-200 text-[11px]">
                          Possible duplicate
                        </Badge>
                      )}
                      {!lead.consent_marketing && (
                        <Badge className="bg-red-100 text-red-700 border-red-200 text-[11px]">
                          No consent
                        </Badge>
                      )}
                      {lead.sla_breached && (
                          <Badge className="bg-red-100 text-red-700 border-red-200 text-[11px]">
                            SLA breached
                          </Badge>
                        )}
                    </div>
                    <div className="text-sm text-slate-500 mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                      {lead.email && <span>{lead.email}</span>}
                      {lead.phone && <span>{lead.phone}</span>}
                      {lead.value != null && Number(lead.value) > 0 && (
                        <span className="text-emerald-600 font-medium">
                          ₦{Number(lead.value).toLocaleString('en-NG')}
                        </span>
                      )}
                      {lead.form_name && (
                        <span className="text-slate-400">Form: {lead.form_name}</span>
                      )}
                    </div>
                    {lead.message && (
                      <p className="text-xs text-slate-400 mt-1 line-clamp-1">
                        “{lead.message}”
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-slate-400 hover:text-slate-800"
                      onClick={() => setInspecting(lead)}
                      aria-label={`View attribution for ${lead.name}`}
                    >
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Select
                      value={lead.status}
                      onValueChange={(v) => changeStatus(lead, v as LeadStatus)}
                      disabled={busyId === lead.id}
                    >
                      <SelectTrigger className={`w-[130px] h-8 text-xs border ${STATUS_STYLES[lead.status]}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {LEAD_STATUSES.map((s) => (
                          <SelectItem key={s.value} value={s.value}>
                            {s.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-slate-400 hover:text-red-600"
                      onClick={() => setDeleting(lead)}
                      aria-label={`Delete ${lead.name}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </main>

      <LeadDetailDialog lead={inspecting} onClose={() => setInspecting(null)} />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this prospect?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting?.name} will be permanently removed from your prospect pipeline.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={() => deleting && removeLead(deleting)}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
