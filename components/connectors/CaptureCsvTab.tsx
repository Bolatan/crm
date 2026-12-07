'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { FieldMappingRecord, LEAD_SOURCES } from '@/lib/leads';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Upload, Copy, Code2 } from 'lucide-react';

interface Props {
  mappings: FieldMappingRecord[];
  onRefresh: () => void;
  onMessage: (msg: string, isError?: boolean) => void;
}

export function CaptureCsvTab({ mappings, onRefresh, onMessage }: Props) {
  const [origin, setOrigin] = useState('https://your-crm-domain.com');
  const [csvText, setCsvText] = useState('');
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [columnMap, setColumnMap] = useState<Record<string, string>>({});
  const [selectedMappingId, setSelectedMappingId] = useState<string>('custom');
  const [source, setSource] = useState('website');
  const [campaign, setCampaign] = useState('');
  const [importing, setImporting] = useState(false);
  const [summary, setSummary] = useState<null | {
    total: number;
    created: number;
    duplicates: number;
    skippedIdempotent: number;
    failed: number;
  }>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') setOrigin(window.location.origin);
  }, []);

  const scriptSnippet = `<div data-crm-form data-form-id="website-lead-form" data-source="website"></div>\n<script src="${origin}/backend/embed/form.js" async></script>`;
  const iframeSnippet = `<iframe src="${origin}/capture?embed=1&form_id=website-lead-form" style="width:100%;min-height:540px;border:0;border-radius:12px;"></iframe>`;

  const parseCsvPreview = (text: string) => {
    setCsvText(text);
    const firstLine = text.replace(/^\uFEFF/, '').split(/\r?\n/)[0] || '';
    const headers = firstLine
      .split(',')
      .map((h) => h.replace(/^"|"$/g, '').trim())
      .filter(Boolean);
    setCsvHeaders(headers);
    const auto: Record<string, string> = {};
    for (const h of headers) {
      const k = h.toLowerCase();
      if (k.includes('name') && !k.includes('company') && !k.includes('form')) auto[h] = 'name';
      else if (k.includes('email')) auto[h] = 'email';
      else if (k.includes('phone') || k.includes('mobile')) auto[h] = 'phone';
      else if (k.includes('company')) auto[h] = 'company';
      else if (k.includes('campaign')) auto[h] = 'campaign';
      else if (k.includes('message') || k.includes('note')) auto[h] = 'message';
      else if (k.includes('lead_id') || k === 'id') auto[h] = 'platform_lead_id';
      else auto[h] = `custom_fields.${k.replace(/\s+/g, '_')}`;
    }
    setColumnMap(auto);
  };

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    parseCsvPreview(await file.text());
  };

  const runImport = async () => {
    if (!csvText.trim()) {
      onMessage('Upload or paste CSV data first.', true);
      return;
    }
    setImporting(true);
    setSummary(null);
    try {
      const rules =
        selectedMappingId === 'custom'
          ? Object.entries(columnMap)
              .filter(([, target]) => target && target !== 'ignore')
              .map(([sourceKey, targetField]) => ({ sourceKey, targetField, transform: 'trim' }))
          : undefined;

      const res = await apiFetch('/backend/v1/leads/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          csvText,
          mappingId: selectedMappingId !== 'custom' ? selectedMappingId : null,
          rules,
          source,
          campaign: campaign.trim() || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onMessage(json.error || 'CSV import failed', true);
        return;
      }
      setSummary(json.summary);
      onMessage(`CSV import complete: ${json.summary.created} lead(s) created.`);
      onRefresh();
    } finally {
      setImporting(false);
    }
  };

  const copyText = (txt: string, label: string) => {
    navigator.clipboard?.writeText(txt);
    onMessage(`Copied ${label} to clipboard.`);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Embeddable Form & Generic Webhook */}
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Code2 className="h-4 w-4" /> Embeddable Website Form
            </CardTitle>
            <CardDescription className="text-xs">
              Embed on any landing page. Automatically captures UTM tags and click IDs (fbclid, gclid, ttclid, li_fat_id).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs">Inline Script Widget</Label>
                <Button size="sm" variant="ghost" onClick={() => copyText(scriptSnippet, 'script snippet')}>
                  <Copy className="h-3.5 w-3.5 mr-1" /> Copy
                </Button>
              </div>
              <pre className="rounded-lg bg-slate-900 text-slate-100 p-3 text-[11px] overflow-x-auto">
                {scriptSnippet}
              </pre>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs">Iframe Embed</Label>
                <Button size="sm" variant="ghost" onClick={() => copyText(iframeSnippet, 'iframe snippet')}>
                  <Copy className="h-3.5 w-3.5 mr-1" /> Copy
                </Button>
              </div>
              <pre className="rounded-lg bg-slate-900 text-slate-100 p-3 text-[11px] overflow-x-auto">
                {iframeSnippet}
              </pre>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Generic REST & Webhook Endpoints</CardTitle>
            <CardDescription className="text-xs">
              Send leads from Zapier, Make, landing pages, or custom backends.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-slate-600">
            <div className="rounded bg-slate-50 border p-2.5">
              <p className="font-semibold text-slate-800">REST Lead Capture</p>
              <code>POST {origin}/backend/v1/leads/capture</code>
            </div>
            <div className="rounded bg-slate-50 border p-2.5">
              <p className="font-semibold text-slate-800">Generic Signed Webhook (with retry queue & mapping)</p>
              <code>POST {origin}/backend/webhooks/generic</code>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* CSV Import */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Upload className="h-4 w-4" /> CSV Lead Import
          </CardTitle>
          <CardDescription className="text-xs">
            Import leads from spreadsheets or platforms without a native connector, with deduplication & idempotency.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>Upload CSV File</Label>
              <Input type="file" accept=".csv,text/csv" onChange={handleFile} />
            </div>
            <div className="grid gap-1.5">
              <Label>Default Source</Label>
              <Select value={source} onValueChange={setSource}>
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
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>Default Campaign (optional)</Label>
              <Input
                value={campaign}
                onChange={(e) => setCampaign(e.target.value)}
                placeholder="Q4 Property Expo"
              />
            </div>
            <div className="grid gap-1.5">
              <Label>Field Mapping</Label>
              <Select value={selectedMappingId} onValueChange={setSelectedMappingId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="custom">Map columns below</SelectItem>
                  {mappings.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label>Or Paste CSV Text</Label>
            <Textarea
              rows={4}
              value={csvText}
              onChange={(e) => parseCsvPreview(e.target.value)}
              placeholder={'name,email,phone,campaign\nAda Obi,ada@example.com,+2348031234567,Lekki Phase 1'}
            />
          </div>

          {selectedMappingId === 'custom' && csvHeaders.length > 0 && (
            <div className="space-y-2 rounded-lg border p-3 bg-slate-50">
              <p className="text-xs font-semibold text-slate-700">Column Mapping</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {csvHeaders.map((h) => (
                  <div key={h} className="flex items-center gap-2 text-xs">
                    <span className="truncate w-28 font-medium">{h}</span>
                    <Input
                      className="h-7 text-xs bg-white"
                      value={columnMap[h] ?? ''}
                      onChange={(e) => setColumnMap({ ...columnMap, [h]: e.target.value })}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          <Button onClick={runImport} disabled={importing || !csvText.trim()} className="w-full">
            {importing ? 'Importing…' : 'Import CSV Leads'}
          </Button>

          {summary && (
            <div className="rounded-lg border bg-emerald-50 border-emerald-200 p-3 text-xs text-emerald-900 grid grid-cols-2 sm:grid-cols-5 gap-2">
              <div>Total: <strong>{summary.total}</strong></div>
              <div>Created: <strong>{summary.created}</strong></div>
              <div>Duplicates: <strong>{summary.duplicates}</strong></div>
              <div>Idempotent: <strong>{summary.skippedIdempotent}</strong></div>
              <div>Failed: <strong>{summary.failed}</strong></div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
