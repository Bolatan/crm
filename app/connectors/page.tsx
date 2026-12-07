'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import {
  AlertRecord,
  ConnectorAdapterInfo,
  ConnectorRecord,
  FieldMappingRecord,
  IngestionEventRecord,
} from '@/lib/leads';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ArrowLeft, RefreshCw, Plug } from 'lucide-react';
import { ConnectorsTab } from '@/components/connectors/ConnectorsTab';
import { MappingsTab } from '@/components/connectors/MappingsTab';
import { IngestionTab } from '@/components/connectors/IngestionTab';
import { CaptureCsvTab } from '@/components/connectors/CaptureCsvTab';
import { FrameworkTab } from '@/components/connectors/FrameworkTab';

export default function ConnectorsPage() {
  const [tab, setTab] = useState('connectors');
  const [loading, setLoading] = useState(true);
  const [adapters, setAdapters] = useState<ConnectorAdapterInfo[]>([]);
  const [connectors, setConnectors] = useState<ConnectorRecord[]>([]);
  const [mappings, setMappings] = useState<FieldMappingRecord[]>([]);
  const [events, setEvents] = useState<IngestionEventRecord[]>([]);
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [notice, setNotice] = useState<{ text: string; isError: boolean } | null>(null);

  const showMessage = useCallback((text: string, isError = false) => {
    setNotice({ text, isError });
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [aRes, cRes, mRes, eRes, alRes] = await Promise.all([
        apiFetch('/backend/v1/connectors/adapters'),
        apiFetch('/backend/v1/connectors'),
        apiFetch('/backend/v1/mappings'),
        apiFetch('/backend/v1/ingestion/events?limit=100'),
        apiFetch('/backend/v1/ingestion/alerts'),
      ]);
      if (aRes.ok) setAdapters((await aRes.json()).adapters ?? []);
      if (cRes.ok) setConnectors((await cRes.json()).connectors ?? []);
      if (mRes.ok) setMappings((await mRes.json()).mappings ?? []);
      if (eRes.ok) setEvents((await eRes.json()).events ?? []);
      if (alRes.ok) setAlerts((await alRes.json()).alerts ?? []);
    } catch (err) {
      showMessage(err instanceof Error ? err.message : 'Failed to load connector data', true);
    } finally {
      setLoading(false);
    }
  }, [showMessage]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const t = params.get('tab');
    if (t) setTab(t);
    const connected = params.get('connected');
    const oauthErr = params.get('oauth_error');
    if (connected) showMessage(`Connected ${connected.toUpperCase()} account successfully.`);
    if (oauthErr) showMessage(`OAuth error: ${oauthErr}`, true);
    load();
  }, [load, showMessage]);

  const openAlerts = alerts.filter((a) => !a.acknowledged).length;
  const failedCount = events.filter((e) => e.status === 'failed').length;

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b bg-white sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Link href="/">
              <Button variant="ghost" size="sm" className="gap-1.5">
                <ArrowLeft className="h-4 w-4" /> Dashboard
              </Button>
            </Link>
            <div className="flex items-center gap-2 min-w-0">
              <Plug className="h-5 w-5 text-slate-700 shrink-0" />
              <div>
                <h1 className="font-semibold text-base sm:text-lg leading-tight">
                  Social Connectors & Lead Ingestion
                </h1>
                <p className="text-xs text-slate-500 hidden sm:block">
                  OAuth, 5-min polling, field mapping, retry queue, embed forms & CSV import
                </p>
              </div>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={load} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        {notice && (
          <div
            className={`rounded-lg border px-4 py-3 text-sm flex items-center justify-between ${
              notice.isError
                ? 'border-red-200 bg-red-50 text-red-800'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            <span>{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-xs underline ml-4"
            >
              Dismiss
            </button>
          </div>
        )}

        <Tabs value={tab} onValueChange={setTab} className="space-y-4">
          <TabsList className="flex flex-wrap h-auto gap-1 bg-white border p-1">
            <TabsTrigger value="connectors">Connectors & Health</TabsTrigger>
            <TabsTrigger value="mappings">Field Mapping</TabsTrigger>
            <TabsTrigger value="ingestion" className="gap-1.5">
              Ingestion & Alerts
              {(openAlerts > 0 || failedCount > 0) && (
                <Badge className="bg-red-600 text-white text-[10px] px-1.5 py-0">
                  {openAlerts + failedCount}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="capture">Embed, Webhook & CSV</TabsTrigger>
            <TabsTrigger value="framework">Connector Framework</TabsTrigger>
          </TabsList>

          <TabsContent value="connectors">
            <ConnectorsTab
              adapters={adapters}
              connectors={connectors}
              mappings={mappings}
              onRefresh={load}
              onMessage={showMessage}
            />
          </TabsContent>

          <TabsContent value="mappings">
            <MappingsTab
              connectors={connectors}
              mappings={mappings}
              onRefresh={load}
              onMessage={showMessage}
            />
          </TabsContent>

          <TabsContent value="ingestion">
            <IngestionTab
              events={events}
              alerts={alerts}
              onRefresh={load}
              onMessage={showMessage}
            />
          </TabsContent>

          <TabsContent value="capture">
            <CaptureCsvTab
              mappings={mappings}
              onRefresh={load}
              onMessage={showMessage}
            />
          </TabsContent>

          <TabsContent value="framework">
            <FrameworkTab adapters={adapters} />
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}
