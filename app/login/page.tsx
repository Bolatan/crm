'use client';

import { useEffect, useState } from 'react';
import { Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

// Only allow same-site relative paths, so ?next= can't be used as an open redirect.
function safeNext(value: string | null): string {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : '/';
}

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [otp,setOtp]=useState('');
  const [mfa,setMfa]=useState(false);
  const [setupKey,setSetupKey]=useState('');
  const [invite,setInvite]=useState('');
  const [notice,setNotice]=useState('');
  useEffect(()=>{const token=new URLSearchParams(window.location.search).get('invite');if(token)setInvite(token);},[]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/backend/v1/auth/'+(invite?'accept-invite':'login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(invite?{token:invite,password}:{email,password,otp}),
      });
      if (res.ok) {
        const response=await res.json();
        if(invite){setInvite('');setPassword('');setNotice('Password set. Sign in with your own email and enroll your authenticator.');window.history.replaceState({},'','/login');return;}
        if(response.mfaRequired){setMfa(true);setSetupKey(response.setupKey||'');return;}
        if(response.oikMode){window.location.assign('/oik');return;}
        const next = safeNext(new URLSearchParams(window.location.search).get('next'));
        window.location.assign(next);
        return;
      }
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? `Sign in failed (${res.status})`);
    } catch {
      setError('Could not reach the server. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="items-center space-y-3">
          <div className="h-10 w-10 rounded-lg bg-slate-900 flex items-center justify-center">
            <Users className="h-5 w-5 text-white" />
          </div>
          <CardTitle className="text-lg">OIK Investments CRM</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="grid gap-4">
            {notice&&<p className="text-sm text-emerald-700">{notice}</p>}
            {!invite&&<div className="grid gap-1.5">
              <Label htmlFor="email">Email</Label>
              <Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>}
            <div className="grid gap-1.5">
              <Label htmlFor="password">{invite?"Choose your password":"Password"}</Label>
              <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            {invite&&<p className="text-xs text-slate-500">At least 12 characters with uppercase, lowercase, number and symbol.</p>}
            {mfa&&!invite&&<div className="grid gap-2">{setupKey&&<div className="rounded-lg bg-emerald-50 p-3 text-sm">Add this setup key to your authenticator app (time-based, 6 digits), then enter the code.<code className="mt-1 block break-all font-semibold">{setupKey}</code></div>}<Label htmlFor="otp">Authenticator code</Label><Input id="otp" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={otp} onChange={e=>setOtp(e.target.value)}/></div>}
            {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
            <Button type="submit" disabled={busy}>{busy ? 'Please wait…' : invite?'Set password':mfa?'Verify code':'Sign in'}</Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
