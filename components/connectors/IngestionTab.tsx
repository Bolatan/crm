'use client';

import { useState } from 'react';
import { apiFetch } from '@/lib/api';
import { AlertRecord, IngestionEventRecord } from '@/lib/leads';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { AlertTriangle, Check, RotateCcw, ShieldAlert } from 'lucide-react';

interface Props {
  events: IngestionEventRecord[];
  alerts: AlertRecord[];
  onRefresh: () => void;
  onMessage: (msg: string, isError?: boolean) => void;
}

export function IngestionTab({ events, alerts, onRefresh, onMessage }: Props) {
  const [filter, setFilter] = useState<'all' | 'failed' | 'deadLetter' | 'processed'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  const visibleEvents = events.filter((e) => {
    if (filter === 'failed') return e.status === 'failed';
    if (filter === 'deadLetter') return e.deadLetter;
    if (filter === 'processed') return e.status === 'processed';
    return true;
  });

  const retryOne = async (id: string) => {
    setBusyId(id);
    try {
      const res = await apiFetch(`/backend/v1/ingestion/events/${id}/retry`, { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      onMessage(
        json.ok ? 'Lead ingestion succeeded on manual retry.' : `Retry failed: ${json.event?.error || 'unknown error'}`,
        !json.ok,
      );
      onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const retryAll = async () => {
    setBusyId('all');
    try {
      const res = await apiFetch('/backend/v1/ingestion/retry-all', { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      onMessage(`Retried ${json.picked ?? 0} event(s): ${json.processed ?? 0} succeeded, ${json.failed ?? 0} failed.`);
      onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const ackAlert = async (id: string) => {
    const res = await apiFetch(`/backend/v1/ingestion/alerts/${id}/ack`, { method: 'POST' });
    if (res.ok) onRefresh();
  };

  const openAlerts = alerts.filter((a) => !a.acknowledged);

  return (
    <div className="space-y-6">
      {/* Active Alerts */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center justify-between">
            <span>Alerts ({openAlerts.length} unacknowledged)</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {openAlerts.length === 0 ? (
            <p className="text-sm text-slate-500">No active ingestion or connector health alerts.</p>
          ) : (
            openAlerts.map((a) => (
              <div
                key={a.id}
                className={`rounded-lg border p-3 flex items-start justify-between gap-3 ${
                  a.severity === 'critical' ? 'border-red-200 bg-red-50' : 'border-amber-200 bg-amber-50'
                }`}
              >
                <div className="flex items-start gap-2 text-xs">
                  {a.severity === 'critical' ? (
                    <ShieldAlert className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <p className="font-semibold text-slate-900">{a.title}</p>
                    <p className="text-slate-700 mt-0.5">{a.message}</p>
                    <p className="text-slate-400 mt-0.5">{new Date(a.createdAt).toLocaleString()}</p>
                  </div>
                </div>
                <Button size="sm" variant="outline" onClick={() => ackAlert(a.id)}>
                  <Check className="h-3.5 w-3.5 mr-1" /> Acknowledge
                </Button>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* Failed & Logged Ingestion Events */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <CardTitle className="text-base">Ingestion Log & Retry Queue</CardTitle>
            <div className="flex items-center gap-2">
              <Select value={filter} onValueChange={(v) => setFilter(v as typeof filter)}>
                <SelectTrigger className="w-[160px] h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All events ({events.length})</SelectItem>
                  <SelectItem value="failed">Failed</SelectItem>
                  <SelectItem value="deadLetter">Dead letter</SelectItem>
                  <SelectItem value="processed">Processed</SelectItem>
                </SelectContent>
              </Select>
              <Button size="sm" variant="outline" onClick={retryAll} disabled={busyId === 'all'}>
                <RotateCcw className="h-3.5 w-3.5 mr-1.5" /> Retry All Failed
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-2">
          {visibleEvents.length === 0 ? (
            <p className="text-sm text-slate-500">No ingestion events match this filter.</p>
          ) : (
            visibleEvents.map((ev) => (
              <div key={ev.id} className="rounded-lg border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant="outline" className="uppercase text-[10px]">
                      {ev.provider}
                    </Badge>
                    <span className="font-mono text-xs font-medium">{ev.externalId}</span>
                    <Badge
                      className={`text-[10px] border ${
                        ev.status === 'processed'
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                          : ev.deadLetter
                            ? 'bg-red-100 text-red-800 border-red-200'
                            : 'bg-amber-100 text-amber-800 border-amber-200'
                      }`}
                    >
                      {ev.deadLetter ? 'dead-letter' : ev.status}
                    </Badge>
                    <span className="text-xs text-slate-500">Attempts: {ev.attempts}</span>
                    {ev.nextRetryAt && ev.status === 'failed' && (
                      <span className="text-xs text-slate-400">
                        Next retry: {new Date(ev.nextRetryAt).toLocaleTimeString()}
                      </span>
                    )}
                  </div>
                  {ev.error && <p className="text-xs text-red-600 break-words">{ev.error}</p>}
                  <p className="text-[11px] text-slate-400">
                    Updated {new Date(ev.updatedAt).toLocaleString()}
                  </p>
                </div>
                {ev.status !== 'processed' && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => retryOne(ev.id)}
                    disabled={busyId === ev.id}
                  >
                    <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                    Manual Retry
                  </Button>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
