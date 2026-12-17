'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity, AlertTriangle, ArrowLeft, Bell, Check, ChevronDown, CircleDollarSign,
  Download, Filter, GitMerge, Loader2, Maximize2, Minimize2, RefreshCw, Search, Settings2, Sparkles,
  Tag, Target, UserCheck, Users, X, Zap,
} from 'lucide-react';
import { apiFetch, signOut } from '@/lib/api';
import { Lead, LeadStatus, LEAD_STATUSES, LEAD_SOURCES } from '@/lib/leads';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';

type Assignee = { _id?: string; id?: string; name: string; email: string; role: string; available?: boolean; territories?: string[]; languages?: string[]; campaigns?: string[]; forms?: string[]; maxOpenLeads?: number; workingHours?: { timezone?: string; days?: string[]; start?: string; end?: string } | null };
type ActivityItem = { id?: string; _id?: string; type: string; details?: Record<string, unknown>; created_at: string; actor?: { name?: string; email?: string } };
type LeadTask = { id?: string; _id?: string; title: string; description?: string; status: 'open' | 'in_progress' | 'completed' | 'cancelled'; dueAt?: string | null; assignedTo?: { name?: string; email?: string } | string | null };
type SavedView = { name: string; filters: Record<string, string>; createdAt?: string };
type AlertItem = { id?: string; _id?: string; title: string; message: string; type: string; severity: string; acknowledged?: boolean; createdAt?: string; actionUrl?: string };
type Filters = { search: string; status: string; source: string; campaign: string; owner: string; minScore: string; maxScore: string; from: string; to: string };

const initialFilters: Filters = { search: '', status: 'all', source: 'all', campaign: '', owner: 'all', minScore: '', maxScore: '', from: '', to: '' };
const statuses: LeadStatus[] = LEAD_STATUSES.map((status) => status.value);
const label = (value: string) => value.replaceAll('_', ' ').replace(/\b\w/g, (m) => m.toUpperCase());
const idOf = (item: { id?: string; _id?: string }) => item.id || item._id || '';
const dateLabel = (value?: string | null) => value ? new Date(value).toLocaleString() : '—';
const money = (value?: number | null) => value == null ? '—' : new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(value);
const statusTone: Record<string, string> = {
  new: 'bg-sky-50 text-sky-700 border-sky-200',
  contacted: 'bg-amber-50 text-amber-700 border-amber-200',
  qualified: 'bg-violet-50 text-violet-700 border-violet-200',
  nurturing: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  disqualified: 'bg-rose-50 text-rose-700 border-rose-200',
  converted: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  won: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  lost: 'bg-slate-100 text-slate-600 border-slate-200',
};

function StatusPill({ status }: { status: string }) {
  return <Badge variant="outline" className={statusTone[status] || ''}>{label(status)}</Badge>;
}

export default function LeadManagementPage() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [assignees, setAssignees] = useState<Assignee[]>([]);
  const [views, setViews] = useState<SavedView[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [breaches, setBreaches] = useState<Lead[]>([]);
  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [leadTasks, setLeadTasks] = useState<LeadTask[]>([]);
  const [activityType, setActivityType] = useState<'call' | 'email' | 'meeting' | 'note'>('call');
  const [activitySubject, setActivitySubject] = useState('');
  const [activityBody, setActivityBody] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDescription, setTaskDescription] = useState('');
  const [taskDueAt, setTaskDueAt] = useState('');
  const [taskAssignee, setTaskAssignee] = useState('');
  const [filters, setFilters] = useState<Filters>(initialFilters);
  const [tab, setTab] = useState<'leads' | 'duplicates' | 'sla' | 'notifications' | 'routing'>('leads');
  const [selected, setSelected] = useState<string[]>([]);
  const [detail, setDetail] = useState<Lead | null>(null);
  const [detailMaximized, setDetailMaximized] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [bulkAction, setBulkAction] = useState('assign');
  const [bulkOwner, setBulkOwner] = useState('');
  const [bulkStatus, setBulkStatus] = useState('contacted');
  const [bulkTag, setBulkTag] = useState('');
  const [bulkReason, setBulkReason] = useState('');
  const [assignStrategy, setAssignStrategy] = useState('round_robin');
  const [viewName, setViewName] = useState('');
  const [saveViewOpen, setSaveViewOpen] = useState(false);
  const [duplicateTarget, setDuplicateTarget] = useState('');
  const [duplicateAction, setDuplicateAction] = useState('merge');
  const [routingMemberId, setRoutingMemberId] = useState('');
  const [routingForm, setRoutingForm] = useState({ available: true, maxOpenLeads: '100', territories: '', languages: '', campaigns: '', forms: '', timezone: 'Africa/Lagos', days: 'mon,tue,wed,thu,fri', start: '09:00', end: '17:00', useHours: false });

  const request = useCallback(async (path: string, init?: RequestInit) => {
    const res = await apiFetch(path, init);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
    return body;
  }, []);

  const queryString = useMemo(() => {
    const p = new URLSearchParams();
    if (filters.search.trim()) p.set('search', filters.search.trim());
    if (filters.status !== 'all') p.set('status', filters.status);
    if (filters.source !== 'all') p.set('source', filters.source);
    if (filters.campaign.trim()) p.set('campaign', filters.campaign.trim());
    if (filters.owner !== 'all') p.set('owner', filters.owner);
    if (filters.minScore) p.set('minScore', filters.minScore);
    if (filters.maxScore) p.set('maxScore', filters.maxScore);
    if (filters.from) p.set('from', filters.from);
    if (filters.to) p.set('to', filters.to);
    p.set('limit', '1000');
    return p.toString();
  }, [filters]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const me = await request('/backend/v1/auth/me');
      if (!['admin', 'manager'].includes(me.user?.role)) { setAuthorized(false); throw new Error('This workspace is restricted to CRM administrators and managers.'); }
      setAuthorized(true);
      const [leadData, ownerData, viewData, alertData, slaData] = await Promise.all([
        request(`/backend/v1/leads?${queryString}`),
        request('/backend/v1/lead-management/assignees'),
        request('/backend/v1/lead-management/views'),
        request('/backend/v1/lead-management/notifications'),
        request('/backend/v1/lead-management/sla/breaches'),
      ]);
      setLeads(Array.isArray(leadData.leads) ? leadData.leads : []);
      setAssignees(Array.isArray(ownerData.users) ? ownerData.users : []);
      setViews(Array.isArray(viewData.views) ? viewData.views : []);
      setAlerts(Array.isArray(alertData.alerts) ? alertData.alerts : []);
      setBreaches(Array.isArray(slaData.leads) ? slaData.leads : []);
      setSelected([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load lead administration data');
    } finally {
      setLoading(false);
    }
  }, [queryString, request]);

  useEffect(() => { load(); }, [load]);

  const visibleLeads = useMemo(() => tab === 'duplicates' ? leads.filter((lead) => lead.is_duplicate || lead.duplicate_resolution === 'pending') : leads, [leads, tab]);
  const stats = useMemo(() => ({
    total: leads.length,
    unassigned: leads.filter((l) => !l.owner).length,
    qualified: leads.filter((l) => ['qualified', 'converted', 'won'].includes(l.status)).length,
    duplicates: leads.filter((l) => l.is_duplicate || l.duplicate_resolution === 'pending').length,
    breached: breaches.length,
    value: leads.reduce((sum, l) => sum + (Number(l.value) || 0), 0),
  }), [leads, breaches]);

  const mutate = async (path: string, body: unknown, method = 'POST') => {
    setBusy(true); setNotice(''); setError('');
    try {
      await request(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      setNotice('Changes saved successfully.');
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Action failed'); }
    finally { setBusy(false); }
  };

  const openDetail = async (lead: Lead) => {
    setDetailMaximized(false);
    setDetail(lead); setLoadingDetail(true); setActivities([]); setLeadTasks([]);
    setTaskTitle(''); setTaskDescription(''); setTaskDueAt(''); setTaskAssignee('');
    try {
      const [activityData, taskData] = await Promise.all([
        request(`/backend/v1/lead-management/${lead.id}/activities`),
        request(`/backend/v1/lead-management/${lead.id}/tasks`),
      ]);
      setActivities(Array.isArray(activityData.activities) ? activityData.activities : []);
      setLeadTasks(Array.isArray(taskData.tasks) ? taskData.tasks : []);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load lead activity and tasks'); }
    finally { setLoadingDetail(false); }
  };

  const createLeadTask = async (lead: Lead) => {
    if (!taskTitle.trim()) return;
    setBusy(true); setError('');
    try {
      const data = await request(`/backend/v1/lead-management/${lead.id}/tasks`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: taskTitle.trim(), description: taskDescription.trim(),
          dueAt: taskDueAt ? new Date(taskDueAt).toISOString() : null,
          ...(taskAssignee ? { assignedTo: taskAssignee } : {}),
        }),
      });
      setLeadTasks((current) => [data.task, ...current]);
      setTaskTitle(''); setTaskDescription(''); setTaskDueAt(''); setTaskAssignee('');
      setNotice('Task added to the lead timeline.');
      const activityData = await request(`/backend/v1/lead-management/${lead.id}/activities`);
      setActivities(Array.isArray(activityData.activities) ? activityData.activities : []);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not create task'); }
    finally { setBusy(false); }
  };

  const updateLeadTask = async (lead: Lead, task: LeadTask, status: LeadTask['status']) => {
    const taskId = idOf(task);
    if (!taskId) return;
    try {
      const data = await request(`/backend/v1/lead-management/${lead.id}/tasks/${taskId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }),
      });
      setLeadTasks((current) => current.map((item) => idOf(item) === taskId ? data.task : item));
      const activityData = await request(`/backend/v1/lead-management/${lead.id}/activities`);
      setActivities(Array.isArray(activityData.activities) ? activityData.activities : []);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not update task'); }
  };

  const assignOne = async (lead: Lead, ownerId?: string) => {
    await mutate(`/backend/v1/lead-management/${lead.id}/assign`, ownerId ? { ownerId } : { strategy: assignStrategy });
    setDetail(null);
  };

  const bulkSubmit = async () => {
    if (!selected.length) return;
    const body: Record<string, unknown> = { ids: selected, action: bulkAction };
    if (bulkAction === 'assign') body.ownerId = bulkOwner;
    if (bulkAction === 'tag') body.tag = bulkTag;
    if (bulkAction === 'status') { body.status = bulkStatus; if (bulkReason) body.reason = bulkReason; }
    if (bulkAction === 'status' && bulkStatus === 'disqualified' && !bulkReason.trim()) { setError('A reason is required to disqualify leads.'); return; }
    if (bulkAction === 'delete' && !window.confirm(`Delete ${selected.length} selected leads? This cannot be undone.`)) return;
    await mutate('/backend/v1/lead-management/bulk', body);
  };

  const saveView = async () => {
    if (!viewName.trim()) return;
    const savedFilters = Object.fromEntries(Object.entries(filters).filter(([key, value]) => value && value !== 'all' && key !== 'search'));
    await mutate('/backend/v1/lead-management/views', { name: viewName.trim(), filters: savedFilters });
    setSaveViewOpen(false); setViewName('');
  };

  const applyView = (view: SavedView) => setFilters({ ...initialFilters, ...view.filters } as Filters);

  const exportCsv = async () => {
    setBusy(true); setError('');
    try {
      const res = await apiFetch(`/backend/v1/lead-management/export?${queryString}`);
      if (!res.ok) { const b = await res.json().catch(() => ({})); throw new Error(b.error || 'Export failed'); }
      const blob = await res.blob(); const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = 'crm-leads.csv'; a.click(); URL.revokeObjectURL(url);
    } catch (e) { setError(e instanceof Error ? e.message : 'Export failed'); }
    finally { setBusy(false); }
  };

  const duplicateResolve = async (lead: Lead, action: string) => {
    await mutate(`/backend/v1/lead-management/${lead.id}/duplicate-action`, { action, ...(duplicateTarget ? { targetLeadId: duplicateTarget } : {}) });
    setDuplicateTarget('');
  };

  const score = async (lead: Lead) => {
    await mutate(`/backend/v1/lead-management/${lead.id}/score`, {});
    setDetail(null);
  };
  const convert = async (lead: Lead) => {
    if (!window.confirm(`Convert ${lead.name} into a Contact, Account and Opportunity?`)) return;
    await mutate(`/backend/v1/lead-management/${lead.id}/convert`, {});
    setDetail(null);
  };
  const selectRoutingMember = (id: string) => {
    setRoutingMemberId(id);
    const member = assignees.find((a) => idOf(a) === id);
    if (!member) return;
    const hours = member.workingHours;
    setRoutingForm({
      available: member.available !== false,
      maxOpenLeads: String(member.maxOpenLeads ?? 100),
      territories: (member.territories ?? []).join(', '),
      languages: (member.languages ?? []).join(', '),
      campaigns: (member.campaigns ?? []).join(', '),
      forms: (member.forms ?? []).join(', '),
      timezone: hours?.timezone || 'Africa/Lagos',
      days: (hours?.days ?? ['mon', 'tue', 'wed', 'thu', 'fri']).join(','),
      start: hours?.start || '09:00',
      end: hours?.end || '17:00',
      useHours: Boolean(hours),
    });
  };

  const saveRouting = async () => {
    if (!routingMemberId) return;
    const split = (value: string) => value.split(',').map((v) => v.trim()).filter(Boolean);
    await mutate('/backend/v1/lead-management/assignees/' + routingMemberId + '/routing', {
      available: routingForm.available,
      maxOpenLeads: Number(routingForm.maxOpenLeads),
      territories: split(routingForm.territories),
      languages: split(routingForm.languages),
      campaigns: split(routingForm.campaigns),
      forms: split(routingForm.forms),
      workingHours: routingForm.useHours ? {
        timezone: routingForm.timezone,
        days: split(routingForm.days).map((d) => d.toLowerCase()),
        start: routingForm.start,
        end: routingForm.end,
      } : null,
    }, 'PATCH');
  };

  const acknowledge = async (alert: AlertItem) => {
    await mutate(`/backend/v1/lead-management/notifications/${idOf(alert)}/acknowledge`, {}, 'PATCH');
  };

  const toggleSelected = (id: string) => setSelected((items) => items.includes(id) ? items.filter((x) => x !== id) : [...items, id]);
  const allVisibleSelected = visibleLeads.length > 0 && visibleLeads.every((l) => selected.includes(l.id));

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-20 border-b bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1500px] items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/" className="rounded-lg border p-2 text-slate-600 hover:bg-slate-50" aria-label="Back to dashboard"><ArrowLeft className="h-4 w-4" /></Link>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white"><Users className="h-5 w-5" /></div>
            <div><h1 className="font-semibold leading-tight">Lead Management</h1><p className="text-xs text-slate-500">Administration workspace</p></div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={load} disabled={loading}><RefreshCw className={`mr-1.5 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Refresh</Button>
            <Button variant="outline" size="sm" onClick={exportCsv} disabled={busy}><Download className="mr-1.5 h-4 w-4" />Export</Button>
            <Button variant="ghost" size="sm" onClick={signOut}>Sign out</Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1500px] space-y-6 px-4 py-6 sm:px-6">
        {authorized === false && <div className="rounded-lg border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">This administration workspace is available to CRM administrators and managers only.</div>}
        {error && <div role="alert" className="flex items-start justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"><span>{error}</span><button onClick={() => setError('')}><X className="h-4 w-4" /></button></div>}
        {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}

        <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {[
            { label: 'Filtered leads', value: stats.total, icon: Users },
            { label: 'Unassigned', value: stats.unassigned, icon: UserCheck },
            { label: 'Qualified / converted', value: stats.qualified, icon: Target },
            { label: 'Possible duplicates', value: stats.duplicates, icon: GitMerge },
            { label: 'SLA breaches', value: stats.breached, icon: AlertTriangle },
            { label: 'Pipeline value', value: money(stats.value), icon: CircleDollarSign },
          ].map((item) => <Card key={item.label}><CardContent className="flex items-center justify-between p-4"><div><p className="text-xs text-slate-500">{item.label}</p><p className="mt-1 text-xl font-semibold">{item.value}</p></div><item.icon className="h-5 w-5 text-slate-400" /></CardContent></Card>)}
        </section>

        <section className="rounded-xl border bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
            <div className="flex flex-wrap gap-1">
              {([
                ['leads', 'All leads'], ['duplicates', 'Duplicates'], ['sla', 'SLA breaches'], ['notifications', 'Notifications'], ['routing', 'Team routing'],
              ] as const).map(([key, text]) => <button key={key} onClick={() => setTab(key)} className={`rounded-md px-3 py-2 text-sm font-medium ${tab === key ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{text}{key === 'sla' && stats.breached > 0 ? ` · ${stats.breached}` : key === 'duplicates' && stats.duplicates > 0 ? ` · ${stats.duplicates}` : ''}</button>)}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={assignStrategy} onValueChange={setAssignStrategy}><SelectTrigger className="h-9 w-[175px]"><SelectValue /></SelectTrigger><SelectContent>{['round_robin','workload','territory','campaign','form','language'].map((s) => <SelectItem key={s} value={s}>{label(s)} routing</SelectItem>)}</SelectContent></Select>
              <Button variant="outline" size="sm" onClick={() => setSaveViewOpen(true)}><Filter className="mr-1.5 h-4 w-4" />Save view</Button>
            </div>
          </div>

          {tab === 'leads' || tab === 'duplicates' ? <>
            <div className="grid grid-cols-1 gap-2 border-b bg-slate-50/70 p-4 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8">
              <div className="relative sm:col-span-2"><Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" /><Input className="h-9 pl-9" placeholder="Search name, email, phone…" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} /></div>
              <select className="h-9 rounded-md border bg-white px-3 text-sm" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}><option value="all">All statuses</option>{statuses.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select>
              <select className="h-9 rounded-md border bg-white px-3 text-sm" value={filters.source} onChange={(e) => setFilters({ ...filters, source: e.target.value })}><option value="all">All sources</option>{LEAD_SOURCES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select>
              <select className="h-9 rounded-md border bg-white px-3 text-sm" value={filters.owner} onChange={(e) => setFilters({ ...filters, owner: e.target.value })}><option value="all">All owners</option><option value="unassigned">Unassigned</option>{assignees.map((a) => <option key={idOf(a)} value={idOf(a)}>{a.name}</option>)}</select>
              <Input className="h-9" placeholder="Campaign" value={filters.campaign} onChange={(e) => setFilters({ ...filters, campaign: e.target.value })} />
              <Input className="h-9" type="number" placeholder="Min score" value={filters.minScore} onChange={(e) => setFilters({ ...filters, minScore: e.target.value })} />
              <Input className="h-9" type="number" placeholder="Max score" value={filters.maxScore} onChange={(e) => setFilters({ ...filters, maxScore: e.target.value })} />
              <Input className="h-9" type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
              <Input className="h-9" type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
            </div>

            {views.length > 0 && <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2"><span className="text-xs font-medium text-slate-500">Saved views</span>{views.map((v, i) => <button key={`${v.name}-${i}`} onClick={() => applyView(v)} className="rounded-full border px-3 py-1 text-xs hover:bg-slate-50">{v.name}</button>)}</div>}

            {selected.length > 0 && <div className="flex flex-wrap items-center gap-2 border-b bg-indigo-50/60 px-4 py-3">
              <span className="text-sm font-medium">{selected.length} selected</span>
              <select className="h-9 rounded-md border bg-white px-2 text-sm" value={bulkAction} onChange={(e) => setBulkAction(e.target.value)}><option value="assign">Assign owner</option><option value="tag">Add tag</option><option value="status">Change status</option><option value="delete">Delete</option></select>
              {bulkAction === 'assign' && <select className="h-9 rounded-md border bg-white px-2 text-sm" value={bulkOwner} onChange={(e) => setBulkOwner(e.target.value)}><option value="">Choose owner</option>{assignees.filter((a) => ['rep','manager'].includes(a.role)).map((a) => <option key={idOf(a)} value={idOf(a)}>{a.name}</option>)}</select>}
              {bulkAction === 'tag' && <Input className="h-9 w-40" placeholder="Tag" value={bulkTag} onChange={(e) => setBulkTag(e.target.value)} />}
              {bulkAction === 'status' && <><select className="h-9 rounded-md border bg-white px-2 text-sm" value={bulkStatus} onChange={(e) => setBulkStatus(e.target.value)}>{statuses.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select>{bulkStatus === 'disqualified' && <Input className="h-9 w-56" placeholder="Disqualification reason" value={bulkReason} onChange={(e) => setBulkReason(e.target.value)} />}</>}
              <Button size="sm" onClick={bulkSubmit} disabled={busy || (bulkAction === 'assign' && !bulkOwner) || (bulkAction === 'tag' && !bulkTag.trim())}>Apply</Button>
              <Button size="sm" variant="ghost" onClick={() => setSelected([])}>Clear</Button>
            </div>}

            <div className="overflow-x-auto">
              <table className="w-full min-w-[1000px] text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr>
                  <th className="w-10 px-4 py-3"><input type="checkbox" checked={allVisibleSelected} onChange={(e) => setSelected(e.target.checked ? visibleLeads.map((l) => l.id) : [])} aria-label="Select all visible leads" /></th>
                  <th className="px-3 py-3">Lead</th><th className="px-3 py-3">Source / campaign</th><th className="px-3 py-3">Status</th><th className="px-3 py-3">Owner</th><th className="px-3 py-3">Score</th><th className="px-3 py-3">Value</th><th className="px-3 py-3">Created</th><th className="px-3 py-3">Actions</th>
                </tr></thead>
                <tbody className="divide-y">
                  {loading ? <tr><td colSpan={9} className="px-4 py-12 text-center text-slate-500"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Loading leads…</td></tr>
                  : visibleLeads.length === 0 ? <tr><td colSpan={9} className="px-4 py-12 text-center text-slate-500">No leads match these filters.</td></tr>
                  : visibleLeads.map((lead) => <tr key={lead.id} className="hover:bg-slate-50/80">
                    <td className="px-4 py-3"><input type="checkbox" checked={selected.includes(lead.id)} onChange={() => toggleSelected(lead.id)} aria-label={`Select ${lead.name}`} /></td>
                    <td className="px-3 py-3"><button className="text-left font-semibold text-slate-900 hover:text-indigo-700" onClick={() => openDetail(lead)}>{lead.name}</button><p className="mt-0.5 text-xs text-slate-500">{lead.email || lead.phone || lead.company || 'No contact details'}</p>{lead.validation_flags?.length ? <p className="mt-1 text-[11px] text-rose-600">{lead.validation_flags.map(label).join(', ')}</p> : null}</td>
                    <td className="px-3 py-3"><span className="capitalize">{label(lead.source)}</span><p className="text-xs text-slate-500">{lead.campaign || 'No campaign'}</p></td>
                    <td className="px-3 py-3"><StatusPill status={lead.status} /></td>
                    <td className="px-3 py-3">{typeof lead.owner === 'object' && lead.owner ? lead.owner.name : <span className="text-amber-700">Unassigned</span>}</td>
                    <td className="px-3 py-3"><span className="font-medium">{lead.score ?? 0}</span><span className="text-slate-400"> / 100</span></td>
                    <td className="px-3 py-3">{money(lead.value)}</td>
                    <td className="px-3 py-3 text-xs text-slate-500">{dateLabel(lead.created_at)}</td>
                    <td className="px-3 py-3"><div className="flex items-center gap-1">
                      <Button size="sm" variant="outline" onClick={() => openDetail(lead)}>Manage</Button>
                      {lead.is_duplicate && <Button size="sm" variant="outline" onClick={() => duplicateResolve(lead, 'merge')}><GitMerge className="h-3.5 w-3.5" /></Button>}
                    </div></td>
                  </tr>)}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-xs text-slate-500"><span>Showing {visibleLeads.length} leads in the current result set</span><span>Selection: {selected.length}</span></div>
          </> : null}

          {tab === 'sla' && <div className="p-4">
            <div className="mb-3 flex items-center gap-2"><AlertTriangle className="h-5 w-5 text-rose-600" /><h2 className="font-semibold">First-response SLA breaches</h2></div>
            {breaches.length === 0 ? <p className="rounded-lg border border-dashed p-8 text-center text-sm text-slate-500">No overdue first-response leads.</p> : <div className="space-y-2">{breaches.map((lead) => <div key={lead.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"><div><p className="font-medium">{lead.name}</p><p className="text-xs text-slate-500">Deadline: {dateLabel(lead.sla_due_at)} · {lead.email || lead.phone || 'No contact details'}</p></div><div className="flex items-center gap-2"><Badge variant="destructive">Overdue</Badge><Button size="sm" variant="outline" onClick={() => openDetail(lead)}>Open lead</Button></div></div>)}</div>}
          </div>}

          {tab === 'routing' && <div className="grid gap-5 p-4 lg:grid-cols-[280px_1fr]">
            <div>
              <h2 className="mb-2 font-semibold">Team members</h2>
              <p className="mb-3 text-xs text-slate-500">Configure eligibility, capacity and working hours for automatic lead assignment.</p>
              <div className="space-y-2">
                {assignees.filter((a) => ['rep', 'manager'].includes(a.role)).map((a) => <button key={idOf(a)} onClick={() => selectRoutingMember(idOf(a))} className={'flex w-full items-center justify-between rounded-lg border p-3 text-left text-sm hover:bg-slate-50 ' + (routingMemberId === idOf(a) ? 'border-indigo-300 bg-indigo-50' : '')}>
                  <span><span className="block font-medium">{a.name}</span><span className="text-xs text-slate-500">{a.role} · {a.email}</span></span>
                  <Badge variant="outline">{a.available === false ? 'Unavailable' : 'Available'}</Badge>
                </button>)}
              </div>
            </div>
            <div className="rounded-lg border p-4">
              {!routingMemberId ? <p className="py-12 text-center text-sm text-slate-500">Select a team member to edit routing configuration.</p> : <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div><h3 className="font-semibold">{assignees.find((a) => idOf(a) === routingMemberId)?.name}</h3><p className="text-xs text-slate-500">Lead assignment profile</p></div>
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={routingForm.available} onChange={(e) => setRoutingForm({ ...routingForm, available: e.target.checked })} />Available for assignment</label>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div><label className="mb-1 block text-xs font-medium">Maximum open leads</label><Input type="number" min="1" value={routingForm.maxOpenLeads} onChange={(e) => setRoutingForm({ ...routingForm, maxOpenLeads: e.target.value })} /></div>
                  <div><label className="mb-1 block text-xs font-medium">Territories (comma-separated)</label><Input value={routingForm.territories} onChange={(e) => setRoutingForm({ ...routingForm, territories: e.target.value })} placeholder="Lagos, Ogun" /></div>
                  <div><label className="mb-1 block text-xs font-medium">Languages</label><Input value={routingForm.languages} onChange={(e) => setRoutingForm({ ...routingForm, languages: e.target.value })} placeholder="en, yo" /></div>
                  <div><label className="mb-1 block text-xs font-medium">Campaign IDs / names</label><Input value={routingForm.campaigns} onChange={(e) => setRoutingForm({ ...routingForm, campaigns: e.target.value })} placeholder="campaign-q4" /></div>
                  <div className="sm:col-span-2"><label className="mb-1 block text-xs font-medium">Form IDs</label><Input value={routingForm.forms} onChange={(e) => setRoutingForm({ ...routingForm, forms: e.target.value })} placeholder="website-contact-form" /></div>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={routingForm.useHours} onChange={(e) => setRoutingForm({ ...routingForm, useHours: e.target.checked })} />Restrict assignment to working hours</label>
                  {routingForm.useHours && <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div><label className="mb-1 block text-xs font-medium">Timezone</label><Input value={routingForm.timezone} onChange={(e) => setRoutingForm({ ...routingForm, timezone: e.target.value })} placeholder="Africa/Lagos" /></div>
                    <div><label className="mb-1 block text-xs font-medium">Days (sun,mon,tue…)</label><Input value={routingForm.days} onChange={(e) => setRoutingForm({ ...routingForm, days: e.target.value })} /></div>
                    <div><label className="mb-1 block text-xs font-medium">Start time</label><Input type="time" value={routingForm.start} onChange={(e) => setRoutingForm({ ...routingForm, start: e.target.value })} /></div>
                    <div><label className="mb-1 block text-xs font-medium">End time</label><Input type="time" value={routingForm.end} onChange={(e) => setRoutingForm({ ...routingForm, end: e.target.value })} /></div>
                  </div>}
                </div>
                <Button onClick={saveRouting} disabled={busy || !routingForm.maxOpenLeads || Number(routingForm.maxOpenLeads) < 1}>Save routing profile</Button>
              </div>}
            </div>
          </div>}

          {tab === 'notifications' && <div className="space-y-2 p-4">
            <div className="mb-3 flex items-center gap-2"><Bell className="h-5 w-5 text-slate-500" /><h2 className="font-semibold">Lead notifications</h2></div>
            {alerts.length === 0 ? <p className="rounded-lg border border-dashed p-8 text-center text-sm text-slate-500">No lead notifications.</p> : alerts.map((alert) => <div key={idOf(alert)} className="flex flex-wrap items-start justify-between gap-3 rounded-lg border p-3"><div><p className="font-medium">{alert.title}</p><p className="mt-1 text-sm text-slate-600">{alert.message}</p><p className="mt-1 text-xs text-slate-400">{dateLabel(alert.createdAt)}</p></div>{!alert.acknowledged && <Button size="sm" variant="outline" onClick={() => acknowledge(alert)} disabled={busy}><Check className="mr-1.5 h-4 w-4" />Acknowledge</Button>}</div>)}
          </div>}
        </section>
      </main>

      <Dialog open={saveViewOpen} onOpenChange={setSaveViewOpen}>
        <DialogContent className="sm:max-w-md"><DialogHeader><DialogTitle>Save current filters</DialogTitle></DialogHeader><div className="space-y-3"><Input placeholder="View name, e.g. High-value Lagos leads" value={viewName} onChange={(e) => setViewName(e.target.value)} /><Button onClick={saveView} disabled={!viewName.trim() || busy}>Save view</Button></div></DialogContent>
      </Dialog>

      <Dialog open={!!detail} onOpenChange={(open) => { if (!open) { setDetail(null); setDetailMaximized(false); } }}>
        <DialogContent className={`flex w-[98vw] flex-col gap-4 overflow-hidden p-4 sm:p-6 ${detailMaximized ? 'h-[96dvh] max-h-[96dvh] max-w-none sm:max-w-none' : 'max-h-[88dvh] sm:max-w-3xl'}`}>
          {detail && <>
            <DialogHeader className="shrink-0 pr-16 text-left">
              <DialogTitle className="flex flex-wrap items-center gap-2 break-words">
                <span className="min-w-0 break-words">{detail.name}</span><StatusPill status={detail.status} />{detail.is_duplicate && <Badge variant="destructive">Possible duplicate</Badge>}
              </DialogTitle>
              <DialogDescription className="sr-only">Manage lead details, tasks, activity, status, and assignment.</DialogDescription>
            </DialogHeader>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="absolute right-10 top-2.5 h-8 w-8"
              aria-label={detailMaximized ? 'Restore manage lead dialog' : 'Maximise manage lead dialog'}
              title={detailMaximized ? 'Restore size' : 'Maximise'}
              onClick={() => setDetailMaximized((maximized) => !maximized)}
            >
              {detailMaximized ? <Minimize2 className="h-4 w-4" aria-hidden="true" /> : <Maximize2 className="h-4 w-4" aria-hidden="true" />}
            </Button>
            <div className={`grid min-h-0 min-w-0 flex-1 content-start items-start gap-4 overflow-y-auto overscroll-contain pr-1 md:grid-cols-[minmax(0,1fr)_280px] ${detailMaximized ? 'xl:grid-cols-[minmax(0,1fr)_320px]' : ''}`}>
              <div className="min-w-0 space-y-4">
                <div className="grid grid-cols-2 gap-3 rounded-lg border bg-slate-50 p-3 text-sm">
                  {[['Email',detail.email],['Phone',detail.phone],['Company',detail.company],['Country',detail.country],['Territory',detail.territory],['Language',detail.language],['Source',detail.source],['Campaign',detail.campaign],['Created',dateLabel(detail.created_at)],['SLA due',dateLabel(detail.sla_due_at)]].map(([k,v]) => <div key={k}><p className="text-xs text-slate-500">{k}</p><p className="break-words font-medium">{v || '—'}</p></div>)}
                </div>
                {detail.validation_flags?.length ? <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">Validation warnings: {detail.validation_flags.map(label).join(', ')}</div> : null}
                {detail.message != null && <div><h3 className="mb-1 text-sm font-semibold">Submitted message</h3><p className="whitespace-pre-wrap break-words text-sm text-slate-600">{detail.message || '—'}</p></div>}
                {detail.source === 'website' && <div className="space-y-2 rounded-md border p-3"><h3 className="text-sm font-semibold">Website submission</h3>{[['Form',detail.form_name || detail.form_id],['Submitted at',detail.submission_time ? dateLabel(detail.submission_time) : null],['Submission ID',detail.platform_lead_id],...['property_id','property_title','preferred_at'].map(k=>[label(k),detail.answers?.[k] ?? detail.custom_fields?.[k]])].filter(([,v])=>v!=null).map(([k,v])=><div key={String(k)}><p className="text-xs text-slate-500">{String(k)}</p><p className="whitespace-pre-wrap break-words text-sm">{String(v)}</p></div>)}</div>}
                {detail.notes && <div><h3 className="mb-1 text-sm font-semibold">Notes</h3><p className="whitespace-pre-wrap break-words text-sm text-slate-600">{detail.notes}</p></div>}
                {detail.tags?.length ? <div className="flex flex-wrap gap-1">{detail.tags.map((t) => <Badge key={t} variant="secondary">{t}</Badge>)}</div> : null}
                <section aria-label="Lead tasks and reminders" className="rounded-lg border p-3">
                  <div className="mb-3 flex items-center justify-between gap-3"><h3 className="text-sm font-semibold">Tasks &amp; reminders</h3><span className="text-xs text-slate-500">{leadTasks.length} task{leadTasks.length === 1 ? '' : 's'}</span></div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="grid min-w-0 gap-1.5"><label htmlFor="lead-task-title" className="text-xs font-medium">Task title</label><Input id="lead-task-title" maxLength={200} value={taskTitle} onChange={(event) => setTaskTitle(event.target.value)} placeholder="Call back about the property" /></div>
                    <div className="grid min-w-0 gap-1.5"><label htmlFor="lead-task-due" className="text-xs font-medium">Reminder date (optional)</label><Input id="lead-task-due" className="min-w-0" type="datetime-local" value={taskDueAt} onChange={(event) => setTaskDueAt(event.target.value)} /></div>
                    <div className="grid gap-1.5"><label htmlFor="lead-task-description" className="text-xs font-medium">Notes (optional)</label><Textarea id="lead-task-description" rows={2} maxLength={2000} value={taskDescription} onChange={(event) => setTaskDescription(event.target.value)} placeholder="Add a short reminder" /></div>
                    <div className="grid content-start gap-1.5"><label htmlFor="lead-task-assignee" className="text-xs font-medium">Assigned to</label><select id="lead-task-assignee" className="h-9 rounded-md border bg-background px-2 text-sm" value={taskAssignee} onChange={(event) => setTaskAssignee(event.target.value)}><option value="">Me</option>{assignees.filter((member) => ['rep', 'manager'].includes(member.role)).map((member) => <option key={idOf(member)} value={idOf(member)}>{member.name}</option>)}</select></div>
                  </div>
                  <Button className="mt-3" size="sm" onClick={() => createLeadTask(detail)} disabled={busy || !taskTitle.trim()}>Add task</Button>
                  <div className="mt-3 flex flex-col gap-2">
                    {loadingDetail ? <p className="text-sm text-slate-500">Loading tasks…</p> : leadTasks.length === 0 ? <p className="text-sm text-slate-500">No tasks scheduled for this lead.</p> : leadTasks.map((task) => <div key={idOf(task)} className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-slate-50 p-2.5">
                      <div className="min-w-0"><p className="break-words text-sm font-medium">{task.title}</p>{task.description && <p className="mt-0.5 text-xs text-slate-600">{task.description}</p>}<p className="mt-1 text-xs text-slate-500">Due {dateLabel(task.dueAt)} · {typeof task.assignedTo === 'object' && task.assignedTo ? task.assignedTo.name || task.assignedTo.email || 'Assigned' : 'Me'}</p></div>
                      <label className="sr-only" htmlFor={`task-status-${idOf(task)}`}>Status for {task.title}</label><select id={`task-status-${idOf(task)}`} className="h-8 rounded-md border bg-background px-2 text-xs" value={task.status} onChange={(event) => updateLeadTask(detail, task, event.target.value as LeadTask['status'])}><option value="open">Open</option><option value="in_progress">In progress</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select>
                    </div>)}
                  </div>
                </section>
                <div><h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><Activity className="h-4 w-4" />Activity timeline</h3>{loadingDetail ? <p className="text-sm text-slate-500">Loading activity…</p> : activities.length === 0 ? <p className="text-sm text-slate-500">No activity recorded yet.</p> : <div className="space-y-3 border-l pl-4">{activities.map((a,i) => <div key={a.id || a._id || i} className="relative"><span className="absolute -left-[21px] top-1 h-2 w-2 rounded-full bg-indigo-500" /><p className="text-sm font-medium">{label(a.type)}</p><p className="text-xs text-slate-500">{dateLabel(a.created_at)} · {a.actor?.name || 'System'}</p>{a.details && Object.keys(a.details).length > 0 && <p className="mt-1 break-words text-xs text-slate-500">{JSON.stringify(a.details)}</p>}</div>)}</div>}</div>
              </div>
              <aside className="min-w-0 space-y-3 rounded-lg border p-3">
                <h3 className="text-sm font-semibold">Lead actions</h3>
                <label className="block text-xs font-medium text-slate-600">Change status</label>
                <select className="h-9 w-full rounded-md border px-2 text-sm" value={detail.status} onChange={async (e) => {
                  const next = e.target.value;
                  const reason = next === 'disqualified' ? window.prompt('Reason for disqualification?') : undefined;
                  if (next === 'disqualified' && !reason?.trim()) return;
                  try { await request(`/backend/v1/leads/${detail.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: next, ...(reason ? { disqualified_reason: reason } : {}) }) }); await load(); setDetail({ ...detail, status: next as LeadStatus }); }
                  catch (e) { setError(e instanceof Error ? e.message : 'Status update failed'); }
                }}>{statuses.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select>
                <label className="block text-xs font-medium text-slate-600">Assign owner</label>
                <select className="h-9 w-full rounded-md border px-2 text-sm" value="" onChange={(e) => e.target.value && assignOne(detail, e.target.value)}><option value="">Select team member</option>{assignees.filter((a) => ['rep','manager'].includes(a.role)).map((a) => <option key={idOf(a)} value={idOf(a)}>{a.name} · {a.role}</option>)}</select>
                <Button className="w-full" variant="outline" onClick={() => assignOne(detail)} disabled={busy}><Zap className="mr-2 h-4 w-4" />Auto-assign ({label(assignStrategy)})</Button>
                <Button className="w-full" variant="outline" onClick={() => score(detail)} disabled={busy}><Sparkles className="mr-2 h-4 w-4" />Recalculate score</Button>
                <div className="rounded-md bg-slate-50 p-3"><p className="text-xs text-slate-500">Lead score</p><p className="text-2xl font-semibold">{detail.score ?? 0}<span className="text-sm font-normal text-slate-400"> / 100</span></p>{detail.score_breakdown && Object.entries(detail.score_breakdown).map(([k,v]) => <p key={k} className="flex justify-between text-xs text-slate-500"><span>{label(k)}</span><span>{v}</span></p>)}</div>
                <Button className="w-full" onClick={() => convert(detail)} disabled={busy || detail.status === 'disqualified' || detail.status === 'converted'}><Target className="mr-2 h-4 w-4" />Convert to CRM records</Button>
                {detail.is_duplicate && <div className="space-y-2 border-t pt-3"><h4 className="text-sm font-semibold">Duplicate resolution</h4><select className="h-9 w-full rounded-md border px-2 text-sm" value={duplicateAction} onChange={(e) => setDuplicateAction(e.target.value)}><option value="merge">Merge into matched lead</option><option value="link">Link as duplicate</option><option value="flag">Keep flagged</option><option value="dismiss">Dismiss duplicate flag</option></select><Input placeholder="Target lead ID (optional)" value={duplicateTarget} onChange={(e) => setDuplicateTarget(e.target.value)} /><Button className="w-full" variant="outline" onClick={() => duplicateResolve(detail, duplicateAction)} disabled={busy}><GitMerge className="mr-2 h-4 w-4" />Resolve duplicate</Button></div>}
              </aside>
            </div>
          </>}
        </DialogContent>
      </Dialog>
    </div>
  );
}
