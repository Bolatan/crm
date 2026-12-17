'use client';

import { useState } from 'react';
import { apiFetch } from '@/lib/api';
import { ConnectorAdapterInfo, ConnectorPage, ConnectorRecord, FieldMappingRecord } from '@/lib/leads';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  RefreshCw,
  ShieldAlert,
  CheckCircle2,
  AlertTriangle,
  History,
  Settings2,
  Trash2,
  Link2,
  Play,
} from 'lucide-react';

const STATUS_BADGE: Record<ConnectorRecord['status'], string> = {
  connected: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  expiring: 'bg-amber-100 text-amber-800 border-amber-200',
  expired: 'bg-red-100 text-red-800 border-red-200',
  revoked: 'bg-red-100 text-red-800 border-red-200',
  error: 'bg-red-100 text-red-800 border-red-200',
  disconnected: 'bg-slate-100 text-slate-700 border-slate-200',
};

interface Props {
  adapters: ConnectorAdapterInfo[];
  connectors: ConnectorRecord[];
  mappings: FieldMappingRecord[];
  onRefresh: () => void;
  onMessage: (msg: string, isError?: boolean) => void;
}

export function ConnectorsTab({ adapters, connectors, mappings, onRefresh, onMessage }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [manualProvider, setManualProvider] = useState<string | null>(null);
  const [manualForm, setManualForm] = useState({ name: '', accessToken: '', webhookSecret: '' });
  const [editingPagesConnector, setEditingPagesConnector] = useState<ConnectorRecord | null>(null);
  const [draftPages, setDraftPages] = useState<ConnectorPage[]>([]);

  const startOAuth = async (provider: string, connectorId?: string) => {
    setBusy(`oauth:${provider}`);
    try {
      const res = await apiFetch(`/backend/v1/connectors/${provider}/oauth/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connectorId, redirectAfter: '/connectors' }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.url) {
        window.location.assign(json.url);
        return;
      }
      if (json.oauthConfigured === false) {
        setManualProvider(provider);
        setManualForm({ name: `${provider.toUpperCase()} Business Account`, accessToken: '', webhookSecret: '' });
        onMessage(
          `${json.error} You can connect using an Access Token / manual setup below.`,
          false,
        );
        return;
      }
      onMessage(json.error || 'Could not start OAuth connection', true);
    } finally {
      setBusy(null);
    }
  };

  const createManualConnector = async () => {
    if (!manualProvider || !manualForm.name.trim()) return;
    setBusy('manual:save');
    try {
      const res = await apiFetch('/backend/v1/connectors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: manualProvider,
          name: manualForm.name.trim(),
          accessToken: manualForm.accessToken.trim() || null,
          webhookSecret: manualForm.webhookSecret.trim() || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onMessage(json.error || 'Failed to create connector', true);
        return;
      }
      setManualProvider(null);
      onMessage(`Connected ${json.connector?.name ?? manualProvider}`);
      onRefresh();
    } finally {
      setBusy(null);
    }
  };

  const triggerAction = async (id: string, action: 'health-check' | 'poll' | 'backfill' | 'discover' | 'register-webhooks', body?: object) => {
    setBusy(`${action}:${id}`);
    try {
      const res = await apiFetch(`/backend/v1/connectors/${id}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onMessage(json.error || `Failed to run ${action}`, true);
        return;
      }
      if (action === 'poll' || action === 'backfill') {
        const s = json.stats;
        onMessage(
          `${action === 'backfill' ? '90-day backfill' : 'Poll'} complete: fetched ${s.fetched}, created ${s.created}, skipped idempotent ${s.skippedIdempotent}, failed ${s.failed}.`,
        );
      } else if (action === 'health-check') {
        onMessage(`Health status: ${json.health?.status} (webhook: ${json.health?.webhookStatus})`);
      } else if (action === 'register-webhooks' || (action === 'discover' && json.connector?.provider === 'linkedin')) {
        const error = json.connector?.healthError;
        onMessage(error || `LinkedIn webhook status: ${json.connector?.webhookStatus || 'unknown'}`, Boolean(error));
      } else {
        onMessage('Discovered Pages & Lead Forms updated.');
      }
      onRefresh();
    } finally {
      setBusy(null);
    }
  };

  const removeConnector = async (id: string) => {
    setBusy(`delete:${id}`);
    try {
      const res = await apiFetch(`/backend/v1/connectors/${id}`, { method: 'DELETE' });
      if (res.ok) {
        onMessage('Connector disconnected and removed.');
        onRefresh();
      }
    } finally {
      setBusy(null);
    }
  };

  const openPageConfig = (c: ConnectorRecord) => {
    setEditingPagesConnector(c);
    setDraftPages(JSON.parse(JSON.stringify(c.pages ?? [])));
  };

  const savePageConfig = async () => {
    if (!editingPagesConnector) return;
    setBusy(`savePages:${editingPagesConnector.id}`);
    try {
      const res = await apiFetch(`/backend/v1/connectors/${editingPagesConnector.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pages: draftPages }),
      });
      if (!res.ok) {
        onMessage('Failed to save Page & Form settings', true);
        return;
      }
      setEditingPagesConnector(null);
      onMessage('Page & Lead Form sync settings saved.');
      onRefresh();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Available Platform Connectors */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {adapters.map((adapter) => (
          <Card key={adapter.provider}>
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center justify-between gap-2">
                <span>{adapter.displayName}</span>
                {adapter.capabilities.oauth && (
                  <Badge variant="outline" className="text-[10px]">OAuth</Badge>
                )}
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed">
                {adapter.description}
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-2 flex flex-wrap gap-2">
              {adapter.capabilities.oauth ? (
                <>
                  <Button
                    size="sm"
                    onClick={() => startOAuth(adapter.provider)}
                    disabled={busy === `oauth:${adapter.provider}`}
                  >
                    <Link2 className="h-3.5 w-3.5 mr-1.5" />
                    Connect OAuth
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setManualProvider(adapter.provider);
                      setManualForm({ name: adapter.displayName, accessToken: '', webhookSecret: '' });
                    }}
                  >
                    Token Setup
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setManualProvider(adapter.provider);
                    setManualForm({ name: 'Generic Webhook Source', accessToken: '', webhookSecret: '' });
                  }}
                >
                  Create Endpoint
                </Button>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Connected Accounts & Health */}
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-700 uppercase tracking-wide">
          Connected Integrations & Health Monitor
        </h2>
        {connectors.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="py-10 text-center text-sm text-slate-500">
              No connectors configured yet. Connect Meta (Facebook & Instagram), LinkedIn, TikTok, or create a Generic Webhook above.
            </CardContent>
          </Card>
        ) : (
          connectors.map((c) => {
            const needsReconnect = ['expiring', 'expired', 'revoked', 'error'].includes(c.status);
            const totalForms = (c.pages ?? []).reduce((n, p) => n + (p.forms?.length ?? 0), 0);
            const enabledForms = (c.pages ?? []).reduce(
              (n, p) => n + (p.enabled ? (p.forms ?? []).filter((f) => f.enabled).length : 0),
              0,
            );
            return (
              <Card key={c.id}>
                <CardContent className="p-4 space-y-3">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-base">{c.name}</span>
                        <Badge variant="outline" className="uppercase text-[10px]">
                          {c.provider}
                        </Badge>
                        <Badge className={`text-[11px] border ${STATUS_BADGE[c.status]}`}>
                          {c.status}
                        </Badge>
                        <Badge variant="outline" className="text-[11px]">
                          Webhook: {c.webhookStatus}
                        </Badge>
                      </div>
                      <div className="text-xs text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
                        <span>Pages: {c.pages?.length ?? 0}</span>
                        <span>
                          Forms synced: {enabledForms}/{totalForms}
                        </span>
                        <span>Poll interval: every {c.pollIntervalMinutes} min</span>
                        {c.tokenExpiresAt && (
                          <span>Token expires: {new Date(c.tokenExpiresAt).toLocaleDateString()}</span>
                        )}
                        {c.lastPollAt && (
                          <span>Last poll: {new Date(c.lastPollAt).toLocaleString()}</span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {c.provider !== 'generic' && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openPageConfig(c)}
                          >
                            <Settings2 className="h-3.5 w-3.5 mr-1.5" />
                            Pages & Forms
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => triggerAction(c.id, 'discover')}
                            disabled={busy === `discover:${c.id}`}
                          >
                            <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
                            Discover
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => triggerAction(c.id, 'poll')}
                            disabled={busy === `poll:${c.id}`}
                          >
                            <Play className="h-3.5 w-3.5 mr-1.5" />
                            Poll Now
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => triggerAction(c.id, 'backfill', { days: 90 })}
                            disabled={busy === `backfill:${c.id}`}
                          >
                            <History className="h-3.5 w-3.5 mr-1.5" />
                            Backfill 90d
                          </Button>
                        </>
                      )}
                      {c.provider === 'linkedin' && (
                        <Button size="sm" variant="outline" onClick={() => triggerAction(c.id, 'register-webhooks')}
                          disabled={busy === `register-webhooks:${c.id}`}>
                          Register Webhooks
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => triggerAction(c.id, 'health-check')}
                        disabled={busy === `health-check:${c.id}`}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
                        Health Check
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-slate-400 hover:text-red-600"
                        onClick={() => removeConnector(c.id)}
                        disabled={busy === `delete:${c.id}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>

                  {c.provider === 'linkedin' && c.healthError && !needsReconnect && (
                    <p className="text-xs text-amber-800 rounded-lg border border-amber-200 bg-amber-50 p-3">{c.healthError}</p>
                  )}
                  {needsReconnect && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-start gap-2 text-xs text-amber-900">
                        {c.status === 'expiring' ? (
                          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                        ) : (
                          <ShieldAlert className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
                        )}
                        <div>
                          <p className="font-semibold">
                            {c.healthError || 'Connector requires attention'}
                          </p>
                          <p className="text-amber-800 mt-0.5">
                            Reconnect via OAuth to refresh permissions and restore real-time webhook & 5-minute polling sync.
                          </p>
                        </div>
                      </div>
                      <Button
                        size="sm"
                        onClick={() => startOAuth(c.provider, c.id)}
                        disabled={busy === `oauth:${c.provider}`}
                      >
                        Reconnect
                      </Button>
                    </div>
                  )}

                  {c.provider === 'generic' && c.webhookKey && (
                    <div className="rounded-lg border bg-slate-50 p-3 text-xs text-slate-600">
                      <span className="font-medium text-slate-800">Webhook URL:</span>{' '}
                      <code>{`/backend/webhooks/generic/${c.webhookKey}`}</code>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })
        )}
      </div>

      {/* Manual / Token Setup Dialog */}
      <Dialog open={!!manualProvider} onOpenChange={(o) => !o && setManualProvider(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Configure {manualProvider?.toUpperCase()} Connector</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div className="grid gap-1.5">
              <Label>Connection Name *</Label>
              <Input
                value={manualForm.name}
                onChange={(e) => setManualForm({ ...manualForm, name: e.target.value })}
              />
            </div>
            {manualProvider !== 'generic' ? (
              <div className="grid gap-1.5">
                <Label>Access Token</Label>
                <Input
                  type="password"
                  value={manualForm.accessToken}
                  onChange={(e) => setManualForm({ ...manualForm, accessToken: e.target.value })}
                  placeholder="Paste platform access token"
                />
              </div>
            ) : (
              <div className="grid gap-1.5">
                <Label>Webhook Secret (optional — auto-generated if empty)</Label>
                <Input
                  value={manualForm.webhookSecret}
                  onChange={(e) => setManualForm({ ...manualForm, webhookSecret: e.target.value })}
                  placeholder="Optional signing secret"
                />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setManualProvider(null)}>
              Cancel
            </Button>
            <Button onClick={createManualConnector} disabled={busy === 'manual:save'}>
              Save Connection
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Pages & Lead Forms Picker Dialog (FR-SC-01, FR-SC-03) */}
      <Dialog
        open={!!editingPagesConnector}
        onOpenChange={(o) => !o && setEditingPagesConnector(null)}
      >
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              Select Pages & Lead Forms — {editingPagesConnector?.name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            {draftPages.length === 0 ? (
              <p className="text-sm text-slate-500">
                No Pages or Forms discovered yet. Click “Discover” on the connector card to load assets.
              </p>
            ) : (
              draftPages.map((page, pIdx) => (
                <div key={page.pageId} className="rounded-lg border p-3 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 font-medium text-sm cursor-pointer">
                      <Checkbox
                        checked={page.enabled}
                        onCheckedChange={(v) => {
                          const next = [...draftPages];
                          next[pIdx] = { ...next[pIdx], enabled: v === true };
                          setDraftPages(next);
                        }}
                      />
                      <span>{page.pageName || page.pageId}</span>
                    </label>
                    <div className="flex items-center gap-1.5">
                      {page.instagramUsername && (
                        <Badge variant="outline" className="text-[11px]">
                          IG: @{page.instagramUsername}
                        </Badge>
                      )}
                      <Badge variant="outline" className="text-[11px]">
                        {page.subscribedWebhook ? 'Webhook Active' : 'Polling'}
                      </Badge>
                    </div>
                  </div>

                  {page.forms.length > 0 && (
                    <div className="pl-6 space-y-2">
                      {page.forms.map((form, fIdx) => (
                        <div
                          key={form.formId}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded bg-slate-50 p-2"
                        >
                          <label className="flex items-center gap-2 text-xs cursor-pointer">
                            <Checkbox
                              checked={form.enabled}
                              onCheckedChange={(v) => {
                                const next = [...draftPages];
                                const forms = [...next[pIdx].forms];
                                forms[fIdx] = { ...forms[fIdx], enabled: v === true };
                                next[pIdx] = { ...next[pIdx], forms };
                                setDraftPages(next);
                              }}
                            />
                            <span className="font-medium">{form.formName || form.formId}</span>
                            <Badge variant="outline" className="text-[10px] capitalize">
                              {form.placement === 'both' ? 'FB + IG' : form.placement}
                            </Badge>
                          </label>
                          <Select
                            value={form.mappingId || 'auto'}
                            onValueChange={(val) => {
                              const next = [...draftPages];
                              const forms = [...next[pIdx].forms];
                              forms[fIdx] = { ...forms[fIdx], mappingId: val === 'auto' ? null : val };
                              next[pIdx] = { ...next[pIdx], forms };
                              setDraftPages(next);
                            }}
                          >
                            <SelectTrigger className="w-[180px] h-7 text-xs bg-white">
                              <SelectValue placeholder="Default auto-map" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="auto">Default auto-mapping</SelectItem>
                              {mappings.map((m) => (
                                <SelectItem key={m.id} value={m.id}>
                                  {m.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingPagesConnector(null)}>
              Cancel
            </Button>
            <Button onClick={savePageConfig}>Save Sync Settings</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
