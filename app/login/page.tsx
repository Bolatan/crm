'use client';

import { useEffect, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import Image from 'next/image';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

function safeNext(value: string | null): string {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\') ? value : '/';
}
type Mode = 'login' | 'invite' | 'forgot' | 'reset';
export default function LoginPage() {
  const [email,setEmail]=useState('');
  const [password,setPassword]=useState('');
  const [confirm,setConfirm]=useState('');
  const [visible,setVisible]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [otp,setOtp]=useState('');
  const [mfa,setMfa]=useState(false);
  const [changeRequired,setChangeRequired]=useState(false);
  const [newPassword,setNewPassword]=useState('');
  const [newConfirm,setNewConfirm]=useState('');
  const [setupKey,setSetupKey]=useState('');
  const [mode,setMode]=useState<Mode>('login');
  const [token,setToken]=useState('');
  const [notice,setNotice]=useState('');
  useEffect(()=>{
    const query=new URLSearchParams(window.location.search);
    const fragment=new URLSearchParams(window.location.hash.replace(/^#/,''));
    const invite=fragment.get('invite')||query.get('invite');
    const reset=fragment.get('reset')||query.get('reset');
    if(invite||reset){setMode(invite?'invite':'reset');setToken(invite||reset||'');window.history.replaceState({},'','/login');}
  },[]);
  const switchMode=(next:Mode)=>{
    setMode(next);setToken('');setPassword('');setConfirm('');setVisible(false);setMfa(false);setChangeRequired(false);setNewPassword('');setNewConfirm('');setSetupKey('');setOtp('');setError(null);setNotice('');
  };
  const choosing=mode==='invite'||mode==='reset';
  const submit=async(e:React.FormEvent)=>{
    e.preventDefault();setError(null);setNotice('');
    if(choosing&&password!==confirm){setError('Passwords do not match');return;}
    if(mode==='login'&&changeRequired&&newPassword!==newConfirm){setError('New passwords do not match');return;}
    setBusy(true);
    try{
      const path=mode==='invite'?'accept-invite':mode==='forgot'?'forgot-password':mode==='reset'?'reset-password':'login';
      const body=choosing?{token,password}:mode==='forgot'?{email}:{email,password,otp,...(changeRequired?{newPassword}:{})};
      const res=await fetch('/backend/v1/auth/'+path,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify(body)});
      const response=await res.json().catch(()=>({}));
      if(!res.ok){setError(response.error||(mode==='forgot'?'Email recovery is unavailable. Contact your administrator.':'Request failed ('+res.status+')'));return;}
      if(mode==='forgot'){setNotice(response.message||'If an eligible account exists, a secure link will be sent to the registered email.');return;}
      if(choosing){
        const wasReset=mode==='reset';switchMode('login');setNotice(wasReset?'Password reset. Sign in with your new password and existing authenticator.':'Password set. Sign in with your own email and enroll your authenticator if needed.');return;
      }
      if(response.mfaRequired){setMfa(true);setChangeRequired(response.passwordChangeRequired===true);setSetupKey(response.setupKey||'');setVisible(false);return;}
      if(response.oikMode){window.location.assign('/oik');return;}
      window.location.assign(safeNext(new URLSearchParams(window.location.search).get('next')));
    }catch{setError('Could not reach the server. Check your connection and try again.');}
    finally{setBusy(false);}
  };
  return <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4"><Card className="w-full max-w-sm">
    <CardHeader className="items-center space-y-3"><Image src="/oik-logo.webp" alt="OiK Investment Limited" width={1280} height={652} className="h-auto w-56 max-w-full object-contain" priority unoptimized/><CardTitle className="text-lg">OIK Investments CRM</CardTitle><p className="text-sm text-slate-500">{mode==='forgot'?'Recover your account':choosing?'Choose a new password':'Sign in to your workspace'}</p></CardHeader>
    <CardContent><form onSubmit={submit} className="grid gap-4">
      {notice&&<p role="status" className="text-sm text-emerald-700">{notice}</p>}
      {!choosing&&<div className="grid gap-1.5"><Label htmlFor="email">Email</Label><Input id="email" type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/></div>}
      {mode!=='forgot'&&<div className="grid gap-1.5"><Label htmlFor="password">{choosing?'New password':changeRequired?'Temporary password':'Password'}</Label><div className="relative"><Input id="password" className="pr-12" type={visible?'text':'password'} autoComplete={choosing?'new-password':'current-password'} required value={password} onChange={e=>setPassword(e.target.value)}/><button type="button" aria-label={visible?'Hide password':'Show password'} aria-pressed={visible} className="absolute right-0 top-0 flex h-full w-11 items-center justify-center text-slate-500" onClick={()=>setVisible(v=>!v)}>{visible?<EyeOff className="h-4 w-4"/>:<Eye className="h-4 w-4"/>}</button></div></div>}
      {choosing&&<><div className="grid gap-1.5"><Label htmlFor="confirm">Confirm new password</Label><Input id="confirm" type={visible?'text':'password'} autoComplete="new-password" required value={confirm} onChange={e=>setConfirm(e.target.value)}/></div><p className="text-xs text-slate-500">At least 12 characters with uppercase, lowercase, number and symbol.</p></>}
      {changeRequired&&mode==='login'&&<><p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Your administrator reset your password. Choose a private new password and enter your authenticator code to sign in.</p><div className="grid gap-1.5"><Label htmlFor="new-password">New password</Label><Input id="new-password" required type="password" autoComplete="new-password" minLength={12} value={newPassword} onChange={e=>setNewPassword(e.target.value)}/></div><div className="grid gap-1.5"><Label htmlFor="new-confirm">Confirm new password</Label><Input id="new-confirm" required type="password" autoComplete="new-password" minLength={12} value={newConfirm} onChange={e=>setNewConfirm(e.target.value)}/></div><p className="text-xs text-slate-500">At least 12 characters with uppercase, lowercase, number and symbol. Do not reuse the temporary password.</p></>}
      {mfa&&mode==='login'&&<div className="grid gap-2">{setupKey&&<div className="rounded-lg bg-emerald-50 p-3 text-sm">Add this setup key to your authenticator app (time-based, six digits), then enter the code.<code className="mt-1 block break-all font-semibold">{setupKey}</code></div>}<Label htmlFor="otp">Authenticator code</Label><Input id="otp" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={otp} onChange={e=>setOtp(e.target.value)}/></div>}
      {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
      <Button type="submit" disabled={busy}>{busy?'Please wait…':mode==='forgot'?'Send recovery link':mode==='invite'?'Set password':mode==='reset'?'Reset password':changeRequired?'Change password & sign in':mfa?'Verify code':'Sign in'}</Button>
      {mode==='login'?<button type="button" disabled={busy} className="text-sm text-slate-700 underline underline-offset-4" onClick={()=>switchMode('forgot')}>Forgot password?</button>:<button type="button" disabled={busy} className="text-sm text-slate-700 underline underline-offset-4" onClick={()=>switchMode('login')}>Back to sign in</button>}
    </form></CardContent>
  </Card></div>;
}
