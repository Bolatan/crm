'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { CheckCircle2, Loader2, ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { Checkbox } from '@/components/ui/checkbox';
import { normaliseEmail, normalisePhone } from '@/lib/validation';

export default function CapturePage() {
  const [embedMode, setEmbedMode] = useState(false);
  const [formIdParam, setFormIdParam] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    source: 'website',
    message: '',
  });
  const [consent, setConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setEmbedMode(params.get('embed') === '1');
    setFormIdParam(params.get('form_id'));
    const src = params.get('source');
    if (src) setForm((prev) => ({ ...prev, source: src }));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setError('Please enter your name.');
      return;
    }
    if (!consent) {
      setError('Please agree to be contacted so we can respond to you.');
      return;
    }
    if (form.email.trim() && !normaliseEmail(form.email).ok) {
      setError('Please enter a valid email address.');
      return;
    }
    if (form.phone.trim() && !normalisePhone(form.phone).ok) {
      setError('Please enter a valid phone number (e.g. +234 803 123 4567).');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // Carry ad click identifiers and UTM tags through so attribution survives to the CRM (FR-SC-04, FR-SC-08).
      const params = new URLSearchParams(window.location.search);
      const fbclid = params.get('fbclid');
      const gclid = params.get('gclid');
      const ttclid = params.get('ttclid');
      const li_fat_id = params.get('li_fat_id');
      const click_id = params.get('click_id') ?? fbclid ?? gclid ?? ttclid ?? li_fat_id;

      const inferredSource = gclid
        ? 'google'
        : fbclid
          ? 'facebook'
          : ttclid
            ? 'tiktok'
            : li_fat_id
              ? 'linkedin'
              : null;

      const attribution = {
        utm_source: params.get('utm_source') ?? inferredSource,
        utm_medium: params.get('utm_medium') ?? (inferredSource ? 'cpc' : null),
        utm_campaign: params.get('utm_campaign'),
        utm_content: params.get('utm_content'),
        utm_term: params.get('utm_term'),
        fbclid,
        gclid,
        ttclid,
        li_fat_id,
        click_id,
        form_id: formIdParam ?? 'website-capture-form',
        form_name: formIdParam ?? 'Website Capture Form',
        consent_source: embedMode ? 'embed_iframe' : 'website_form',
      };

      const res = await fetch('/backend/v1/leads/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, consent, ...attribution }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        throw new Error(json?.error ?? `Something went wrong (${res.status})`);
      }
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setSaving(false);
    }
  };

  if (done) {
    return (
      <div
        className={`${
          embedMode ? 'p-2 bg-transparent' : 'min-h-screen bg-gradient-to-b from-slate-50 to-slate-100 p-4'
        } flex items-center justify-center`}
      >
        <Card className="max-w-md w-full">
          <CardContent className="py-10 px-6 text-center">
            <CheckCircle2 className="h-12 w-12 text-emerald-500 mx-auto mb-4" />
            <h1 className="text-xl font-semibold">Thank you!</h1>
            <p className="text-slate-500 mt-2 text-sm leading-relaxed">
              We received your details and will be in touch shortly.
            </p>
            <Button variant="outline" className="mt-6" onClick={() => setDone(false)}>
              Submit another
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div
      className={`${
        embedMode ? 'p-2 bg-transparent' : 'min-h-screen bg-gradient-to-b from-slate-50 to-slate-100 p-4'
      } flex items-center justify-center`}
    >
      <div className="w-full max-w-md">
        {!embedMode && (
          <div className="mb-4">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800 transition-colors"
            >
              <ArrowLeft className="h-4 w-4" /> Back to dashboard
            </Link>
          </div>
        )}
        <Card className="shadow-sm">
          <CardContent className="p-6 sm:p-8">
            <h1 className="text-2xl font-semibold tracking-tight">Get in touch</h1>
            <p className="text-sm text-slate-500 mt-1.5 leading-relaxed">
              Fill in your details and our team will contact you.
            </p>
            <form onSubmit={submit} className="mt-6 grid gap-4">
              <div className="grid gap-1.5">
                <Label htmlFor="name">Name *</Label>
                <Input
                  id="name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Your full name"
                  required
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="you@example.com"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="phone">Phone</Label>
                <Input
                  id="phone"
                  type="tel"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="+1 555 000 1234"
                />
              </div>
              <div className="grid gap-1.5">
                <Label>How did you hear about us?</Label>
                <Select
                  value={form.source}
                  onValueChange={(v) => setForm({ ...form, source: v })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="facebook">Facebook</SelectItem>
                    <SelectItem value="instagram">Instagram</SelectItem>
                    <SelectItem value="linkedin">LinkedIn</SelectItem>
                    <SelectItem value="tiktok">TikTok</SelectItem>
                    <SelectItem value="whatsapp">WhatsApp</SelectItem>
                    <SelectItem value="google">Google</SelectItem>
                    <SelectItem value="website">Website</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="message">Message</Label>
                <Textarea
                  id="message"
                  value={form.message}
                  onChange={(e) => setForm({ ...form, message: e.target.value })}
                  placeholder="Tell us what you're looking for…"
                  rows={3}
                />
              </div>
              {error && <p className="text-sm text-red-600">{error}</p>}
              <div className="flex items-start gap-2.5 rounded-lg border bg-slate-50 p-3">
                <Checkbox
                  id="consent"
                  checked={consent}
                  onCheckedChange={(v) => setConsent(v === true)}
                  className="mt-0.5"
                />
                <label
                  htmlFor="consent"
                  className="text-xs leading-relaxed text-slate-600 cursor-pointer"
                >
                  I agree to be contacted about products and services by email, phone
                  or WhatsApp, and I have read the Privacy Policy. *
                </label>
              </div>
              <Button type="submit" disabled={saving} className="w-full">
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" /> Sending…
                  </>
                ) : (
                  'Submit'
                )}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
