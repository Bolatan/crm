'use client';

import { useState } from 'react';
import { apiFetch } from '@/lib/api';
import { ConnectorRecord, FieldMappingRecord, FieldMappingRule } from '@/lib/leads';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Plus, Trash2, Copy } from 'lucide-react';

const TARGET_OPTIONS = [
  { key: 'name', label: 'Full Name' },
  { key: 'first_name', label: 'First Name' },
  { key: 'last_name', label: 'Last Name' },
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Phone' },
  { key: 'company', label: 'Company' },
  { key: 'message', label: 'Message / Inquiry' },
  { key: 'campaign', label: 'Campaign' },
  { key: 'value', label: 'Estimated Value' },
  { key: 'notes', label: 'Notes' },
  { key: 'consent_marketing', label: 'Marketing Consent' },
  { key: 'platform_lead_id', label: 'Platform Lead ID' },
  { key: 'utm_source', label: 'UTM Source' },
  { key: 'utm_medium', label: 'UTM Medium' },
  { key: 'utm_campaign', label: 'UTM Campaign' },
  { key: 'fbclid', label: 'Meta Click ID (fbclid)' },
  { key: 'gclid', label: 'Google Click ID (gclid)' },
  { key: 'ttclid', label: 'TikTok Click ID (ttclid)' },
  { key: 'li_fat_id', label: 'LinkedIn Click ID (li_fat_id)' },
];

interface Props {
  connectors: ConnectorRecord[];
  mappings: FieldMappingRecord[];
  onRefresh: () => void;
  onMessage: (msg: string, isError?: boolean) => void;
}

export function MappingsTab({ connectors, mappings, onRefresh, onMessage }: Props) {
  const [name, setName] = useState('');
  const [provider, setProvider] = useState('meta');
  const [formId, setFormId] = useState('');
  const [isTemplate, setIsTemplate] = useState(true);
  const [rules, setRules] = useState<FieldMappingRule[]>([
    { sourceKey: 'full_name', sourceLabel: 'Full Name', targetField: 'name', transform: 'trim' },
    { sourceKey: 'email', sourceLabel: 'Email', targetField: 'email', transform: 'lowercase' },
    { sourceKey: 'phone_number', sourceLabel: 'Phone', targetField: 'phone', transform: 'trim' },
  ]);
  const [saving, setSaving] = useState(false);

  const discoveredForms = connectors.flatMap((c) =>
    (c.pages ?? []).flatMap((p) =>
      (p.forms ?? []).map((f) => ({
        provider: c.provider,
        formId: f.formId,
        formName: f.formName,
        questions: f.questions ?? [],
      })),
    ),
  );

  const loadFormQuestions = (selectedFormId: string) => {
    setFormId(selectedFormId);
    const found = discoveredForms.find((f) => f.formId === selectedFormId);
    if (found) {
      setProvider(found.provider);
      if (!name.trim()) setName(`${found.formName} Mapping`);
      if (found.questions.length) {
        setRules(
          found.questions.map((q) => ({
            sourceKey: q.key,
            sourceLabel: q.label || q.key,
            targetField:
              q.key.includes('email')
                ? 'email'
                : q.key.includes('phone')
                  ? 'phone'
                  : q.key.includes('name')
                    ? 'name'
                    : `custom_fields.${q.key}`,
            transform: q.key.includes('email') ? 'lowercase' : 'trim',
          })),
        );
      }
    }
  };

  const addRule = () => {
    setRules([...rules, { sourceKey: '', sourceLabel: '', targetField: 'custom_fields.custom_question', transform: 'none' }]);
  };

  const saveMapping = async () => {
    const cleanRules = rules.filter((r) => r.sourceKey.trim() && r.targetField.trim());
    if (!name.trim() || !cleanRules.length) {
      onMessage('Provide a mapping name and at least one field rule.', true);
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch('/backend/v1/mappings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          provider,
          formId: formId.trim() || null,
          isTemplate,
          rules: cleanRules,
        }),
      });
      if (!res.ok) {
        onMessage('Failed to save field mapping.', true);
        return;
      }
      setName('');
      onMessage('Field mapping saved.');
      onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const cloneMapping = async (m: FieldMappingRecord) => {
    const targetForm = window.prompt('Enter target Form ID to reuse this mapping on (optional):', '') ?? '';
    const res = await apiFetch(`/backend/v1/mappings/${m.id}/clone`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: targetForm ? `${m.name} (${targetForm})` : `${m.name} (Copy)`,
        formId: targetForm.trim() || null,
      }),
    });
    if (res.ok) {
      onMessage('Mapping cloned and ready for reuse.');
      onRefresh();
    }
  };

  const deleteMapping = async (id: string) => {
    const res = await apiFetch(`/backend/v1/mappings/${id}`, { method: 'DELETE' });
    if (res.ok) {
      onMessage('Mapping deleted.');
      onRefresh();
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Create Form Field Mapping</CardTitle>
          <CardDescription className="text-xs">
            Link standard and custom form questions to CRM fields. Save per form or as a reusable template.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>Mapping Name *</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Lagos Luxury Villa Lead Form"
              />
            </div>
            <div className="grid gap-1.5">
              <Label>Provider</Label>
              <Select value={provider} onValueChange={setProvider}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="meta">Meta (FB / IG)</SelectItem>
                  <SelectItem value="linkedin">LinkedIn</SelectItem>
                  <SelectItem value="tiktok">TikTok</SelectItem>
                  <SelectItem value="generic">Generic / CSV</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <div className="grid gap-1.5">
              <Label>Form ID (optional for templates)</Label>
              <Input
                value={formId}
                onChange={(e) => setFormId(e.target.value)}
                placeholder="Form ID"
              />
            </div>
            {discoveredForms.length > 0 && (
              <div className="grid gap-1.5">
                <Label>Load Questions from Connected Form</Label>
                <Select onValueChange={loadFormQuestions}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select a discovered form" />
                  </SelectTrigger>
                  <SelectContent>
                    {discoveredForms.map((f) => (
                      <SelectItem key={f.formId} value={f.formId}>
                        {f.formName || f.formId} ({f.provider})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
            <Checkbox checked={isTemplate} onCheckedChange={(v) => setIsTemplate(v === true)} />
            Save as reusable template across forms
          </label>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-xs uppercase text-slate-500">Question Rules</Label>
              <Button size="sm" variant="outline" onClick={addRule}>
                <Plus className="h-3.5 w-3.5 mr-1" /> Add Rule
              </Button>
            </div>
            {rules.map((rule, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <Input
                  className="col-span-4 h-8 text-xs"
                  placeholder="Form question key"
                  value={rule.sourceKey}
                  onChange={(e) => {
                    const next = [...rules];
                    next[idx] = { ...next[idx], sourceKey: e.target.value };
                    setRules(next);
                  }}
                />
                <Input
                  className="col-span-4 h-8 text-xs"
                  placeholder="CRM field or custom_fields.x"
                  list="crm-target-fields"
                  value={rule.targetField}
                  onChange={(e) => {
                    const next = [...rules];
                    next[idx] = { ...next[idx], targetField: e.target.value };
                    setRules(next);
                  }}
                />
                <Select
                  value={rule.transform}
                  onValueChange={(v) => {
                    const next = [...rules];
                    next[idx] = { ...next[idx], transform: v as FieldMappingRule['transform'] };
                    setRules(next);
                  }}
                >
                  <SelectTrigger className="col-span-3 h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">none</SelectItem>
                    <SelectItem value="trim">trim</SelectItem>
                    <SelectItem value="lowercase">lowercase</SelectItem>
                    <SelectItem value="number">number</SelectItem>
                    <SelectItem value="boolean">boolean</SelectItem>
                    <SelectItem value="date">date</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  size="icon"
                  variant="ghost"
                  className="col-span-1 h-8 w-8 text-slate-400 hover:text-red-600"
                  onClick={() => setRules(rules.filter((_, i) => i !== idx))}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
            <datalist id="crm-target-fields">
              {TARGET_OPTIONS.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </datalist>
          </div>

          <Button onClick={saveMapping} disabled={saving} className="w-full">
            {saving ? 'Saving…' : 'Save Field Mapping'}
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Saved & Reusable Mappings</CardTitle>
          <CardDescription className="text-xs">
            Assign mappings to forms in the Connectors tab or clone them across campaigns.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {mappings.length === 0 ? (
            <p className="text-sm text-slate-500">No saved mappings yet.</p>
          ) : (
            mappings.map((m) => (
              <div key={m.id} className="rounded-lg border p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-sm">{m.name}</span>
                    <Badge variant="outline" className="uppercase text-[10px]">
                      {m.provider}
                    </Badge>
                    {m.isTemplate && (
                      <Badge className="bg-sky-100 text-sky-800 border-sky-200 text-[10px]">
                        Template
                      </Badge>
                    )}
                    {m.formId && (
                      <span className="text-xs text-slate-500">Form: {m.formId}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <Button size="sm" variant="ghost" onClick={() => cloneMapping(m)} title="Reuse / Clone">
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-slate-400 hover:text-red-600"
                      onClick={() => deleteMapping(m.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {m.rules.map((r, i) => (
                    <Badge key={i} variant="secondary" className="text-[11px] font-normal">
                      {r.sourceKey} → {r.targetField}
                    </Badge>
                  ))}
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
