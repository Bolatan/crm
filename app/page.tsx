'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ConversationRecord, Lead, LeadStatus, LEAD_STATUSES, LEAD_SOURCES } from '@/lib/leads';
import { apiFetch, signOut } from '@/lib/api';
import { resolveDashboardAccess, type DashboardAccess } from '@/lib/dashboard-access.mjs';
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
  Menu,
  ChevronDown,
  Wrench,
  X,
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
        <Button aria-label="Add prospect" title="Add prospect" className="min-h-[44px] min-w-[44px] shrink-0 gap-1.5 px-2.5 sm:px-4">
          <Plus className="h-5 w-5 shrink-0" /><span className="hidden sm:inline">Add Prospect</span>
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
  const [access, setAccess] = useState<DashboardAccess | 'loading'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    resolveDashboardAccess().then(result => {
      if (!active) return;
      setAccess(result);
      if (result === 'login') window.location.replace('/login?next=%2F');
      if (result === 'oik') window.location.replace('/oik');
    });
    return () => { active = false; };
  }, [attempt]);

  if (access === 'legacy') return <LegacyDashboard />;

  return (
    <main className="min-h-screen flex items-center justify-center p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{access === 'error' ? 'Unable to verify your session' : 'Opening your CRM workspace'}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4" aria-live="polite">
          {access === 'error' ? (
            <>
              <p className="text-sm text-muted-foreground">Your session or workspace could not be verified. No dashboard data has been requested.</p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => { setAccess('loading'); setAttempt(n => n + 1); }}>Retry</Button>
                <Button variant="outline" asChild><Link href="/login?next=%2F">Sign in</Link></Button>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {access === 'login' ? 'Redirecting to sign in…' : access === 'oik' ? 'Redirecting to the controlled OiK workspace…' : 'Checking your session…'}
            </p>
          )}
        </CardContent>
      </Card>
    </main>
  );
}

function LegacyDashboard() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [deleting, setDeleting] = useState<Lead | null>(null);
  const [inspecting, setInspecting] = useState<Lead | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openAlertsCount, setOpenAlertsCount] = useState(0);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsButton = useRef<HTMLButtonElement>(null);
  const toolsGroup = useRef<HTMLDivElement>(null);
  const mobileMenuButton = useRef<HTMLButtonElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const navigation = [
    { href: '/lead-management', label: 'Lead management', Icon: UserPlus },
    { href: '/sales-pipeline', label: 'Sales pipeline', Icon: TrendingUp },
    { href: '/enterprise', label: 'Operations & finance', Icon: DollarSign },
    { href: '/accounting', label: 'Accounting', Icon: DollarSign },
    { href: '/marketing', label: 'Marketing', Icon: Megaphone },
    { href: '/connectors', label: 'Connectors', Icon: Plug },
    { href: '/conversations', label: 'Conversations', Icon: MessageCircle },
  ];
  const toolsNavigation = [
    { href: '/user-management', label: 'Team access', Icon: Users },
    { href: '/automation', label: 'Automation', Icon: Workflow },
    { href: '/reports', label: 'Reports', Icon: BarChart3 },
  ];
  const closeMobileNav = () => {
    setMobileNavOpen(false);
    setToolsOpen(false);
    mobileMenuButton.current?.focus();
  };

  useEffect(() => {
    if (!mobileNavOpen && !toolsOpen) return;
    const closeOnOutsidePress = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (!headerRef.current?.contains(event.target)) {
        setMobileNavOpen(false);
        setToolsOpen(false);
      } else if (!toolsGroup.current?.contains(event.target)) {
        setToolsOpen(false);
      }
    };
    const desktop = window.matchMedia('(min-width: 1024px)');
    const closeOnLayoutChange = () => { setMobileNavOpen(false); setToolsOpen(false); };
    document.addEventListener('pointerdown', closeOnOutsidePress);
    desktop.addEventListener('change', closeOnLayoutChange);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePress);
      desktop.removeEventListener('change', closeOnLayoutChange);
    };
  }, [mobileNavOpen, toolsOpen]);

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
      <header
        ref={headerRef}
        className="sticky top-0 z-30 border-b bg-white shadow-sm"
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          if (toolsOpen) {
            event.preventDefault();
            setToolsOpen(false);
            toolsButton.current?.focus();
          } else if (mobileNavOpen) {
            event.preventDefault();
            closeMobileNav();
          }
        }}
      >
        <div className="mx-auto flex min-h-[64px] max-w-7xl items-center justify-between gap-2 px-3 py-2 sm:gap-4 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-900">
              <Users className="h-5 w-5 text-white" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold leading-tight sm:text-lg" title="OIK Investments">OIK Investments</h1>
              <p className="truncate text-xs leading-tight text-slate-500">Real Estate Sales CRM</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="outline" size="sm" onClick={load} disabled={loading} aria-label="Refresh records" title="Refresh records" className="hidden min-h-[44px] min-w-[44px] lg:inline-flex">
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            </Button>
            <NewLeadDialog onCreated={load} />
            <Button variant="outline" size="sm" onClick={signOut} aria-label="Sign out" title="Sign out" className="hidden min-h-[44px] min-w-[44px] lg:inline-flex">
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </Button>
            <button
              ref={mobileMenuButton}
              type="button"
              aria-label={mobileNavOpen ? 'Close navigation' : 'Open navigation'}
              aria-expanded={mobileNavOpen}
              aria-controls="crm-primary-navigation"
              onClick={() => { setToolsOpen(false); setMobileNavOpen((open) => !open); }}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 lg:hidden"
            >
              {mobileNavOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
            </button>
          </div>
        </div>
        <nav
          id="crm-primary-navigation"
          aria-label="Main navigation"
          className={`${mobileNavOpen ? 'flex' : 'hidden'} absolute inset-x-0 top-full max-h-[calc(100dvh-4rem)] flex-col gap-1 overflow-y-auto overscroll-contain border-t border-slate-200 bg-white px-3 py-3 shadow-lg lg:static lg:mx-auto lg:flex lg:max-h-none lg:max-w-7xl lg:flex-row lg:flex-wrap lg:items-center lg:overflow-visible lg:border-t-0 lg:px-6 lg:pb-3 lg:pt-0 lg:shadow-none`}
        >
          {navigation.map(({ href, label, Icon }) => (
            <Link
              key={href}
              href={href}
              onClick={() => { setMobileNavOpen(false); setToolsOpen(false); }}
              className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 lg:min-h-[36px] lg:px-2.5"
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{label}</span>
              {href === '/connectors' && openAlertsCount > 0 && (
                <Badge className="ml-auto bg-red-600 px-1.5 py-0 text-[10px] text-white" aria-label={`${openAlertsCount} unacknowledged alerts`}>{openAlertsCount}</Badge>
              )}
            </Link>
          ))}
          <div ref={toolsGroup} className="relative shrink-0">
            <button
              ref={toolsButton}
              type="button"
              aria-expanded={toolsOpen}
              aria-controls="crm-tools-navigation"
              onClick={() => setToolsOpen((open) => !open)}
              className={`flex min-h-[44px] w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 lg:min-h-[36px] lg:px-2.5 ${toolsOpen ? 'bg-slate-100 text-slate-950' : ''}`}
            >
              <Wrench className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Tools</span>
              <ChevronDown aria-hidden="true" className={`ml-auto h-4 w-4 shrink-0 transition-transform ${toolsOpen ? 'rotate-180' : ''}`} />
            </button>
            <ul
              id="crm-tools-navigation"
              aria-label="Tools"
              className={`${toolsOpen ? 'grid' : 'hidden'} ml-5 mt-1 gap-0.5 border-l border-slate-200 pl-2 lg:absolute lg:right-0 lg:top-full lg:z-40 lg:ml-0 lg:mt-1 lg:min-w-[208px] lg:rounded-lg lg:border lg:bg-white lg:p-1.5 lg:shadow-lg`}
            >
              {toolsNavigation.map(({ href, label, Icon }) => (
                <li key={href}>
                  <Link
                    href={href}
                    onClick={() => { setToolsOpen(false); setMobileNavOpen(false); }}
                    className="flex min-h-[44px] items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <div className="mt-2 grid gap-1 border-t border-slate-200 pt-2 lg:hidden">
            <button type="button" onClick={() => { closeMobileNav(); void load(); }} disabled={loading} className="flex min-h-[44px] items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50">
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh records
            </button>
            <button type="button" onClick={() => { setMobileNavOpen(false); setToolsOpen(false); void signOut(); }} className="flex min-h-[44px] items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-100">
              <LogOut className="h-4 w-4" aria-hidden="true" /> Sign out
            </button>
          </div>
        </nav>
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
