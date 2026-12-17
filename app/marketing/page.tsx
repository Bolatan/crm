'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { ArrowLeft, CalendarClock, Send, Plus, RefreshCw, Linkedin, Facebook, Instagram, Music2, MessageCircle, CheckCircle2, AlertCircle } from 'lucide-react';

const channels = [
  { id:'facebook', label:'Facebook', icon:Facebook },
  { id:'instagram', label:'Instagram', icon:Instagram },
  { id:'linkedin', label:'LinkedIn', icon:Linkedin },
  { id:'tiktok', label:'TikTok', icon:Music2 },
  { id:'whatsapp', label:'WhatsApp', icon:MessageCircle },
] as const;
type FacebookPage = {id:string;name:string;accountName:string};
type Post = { id:string; content:string; platforms:string[]; scheduledAt?:string|null; status:string; targets?:Record<string,string>; results?:{platform:string;status:string;error?:string;id?:string;note?:string;pageId?:string;pageName?:string}[]; lastError?:string|null; mediaUrl?:string|null };
export default function MarketingPage() {
  const [posts,setPosts]=useState<Post[]>([]);
  const [providers,setProviders]=useState<Record<string,{id:string;name:string;status:string;targets:{id:string;name:string;instagramAccountId?:string}[]}[]>>({});
  const [facebookPages,setFacebookPages]=useState<FacebookPage[]>([]);
  const [facebookPage,setFacebookPage]=useState('');
  const [queuePages,setQueuePages]=useState<Record<string,string>>({});
  const [rules,setRules]=useState<Record<string,string>>({});
  const [authorUrn,setAuthorUrn]=useState('');
  const [content,setContent]=useState('');
  const [mediaUrl,setMediaUrl]=useState('');
  const [mediaType,setMediaType]=useState<'none'|'image'|'video'>('none');
  const [platforms,setPlatforms]=useState<string[]>(['facebook','instagram','linkedin']);
  const [scheduledAt,setScheduledAt]=useState('');
  const [whatsappRecipients,setWhatsappRecipients]=useState('');
  const [whatsappTemplate,setWhatsappTemplate]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [leadId,setLeadId]=useState('');
  const [loading,setLoading]=useState(true);

  const load=async()=>{
    setLoading(true);
    try {
      const [p,s]=await Promise.all([apiFetch('/backend/v1/marketing/posts'),apiFetch('/backend/v1/marketing/status')]);
      if(p.ok){const j=await p.json();setPosts(j.posts||[]);}
      if(s.ok){const j=await s.json();setProviders(j.providers||{});setFacebookPages(j.facebookPages||[]);setRules(j.linkedinCapi?.conversionRules||{});setAuthorUrn(j.linkedinCapi?.authorUrn||'');}else{setFacebookPages([]);setMessage('Could not verify connected Facebook Pages. Refresh or check Connectors.');}
    } catch { setFacebookPages([]);setMessage('Could not load marketing data. Check the API connection.'); }
    finally {setLoading(false);}
  };
  useEffect(()=>{load();},[]);
  const toggle=(id:string,checked:boolean)=>setPlatforms(old=>checked?[...old,id]:old.filter(x=>x!==id));
  const validPage=(id?:string)=>Boolean(id&&facebookPages.some(p=>p.id===id));
  const pageRequired=platforms.includes('facebook')&&!validPage(facebookPage);
  const savePost=async(publishNow:boolean)=>{
    if(!content.trim()||!platforms.length||pageRequired)return;
    setBusy(true);setMessage('');
    try{
      const body={content,mediaUrl:mediaUrl||null,mediaType,platforms,targets:platforms.includes('facebook')?{facebook:facebookPage}:{},scheduledAt:publishNow?null:(scheduledAt?new Date(scheduledAt).toISOString():null),whatsapp:{recipients:whatsappRecipients.split(/[\n,;]+/).map(x=>x.trim()).filter(Boolean),templateName:whatsappTemplate,language:'en_US'}};
      const r=await apiFetch('/backend/v1/marketing/posts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const j=await r.json();if(!r.ok)throw new Error(j.error||'Unable to save post');
      setContent('');setMediaUrl('');setScheduledAt('');
      if(publishNow){const pub=await apiFetch(`/backend/v1/marketing/posts/${j.post.id}/publish`,{method:'POST'});const out=await pub.json();if(!pub.ok)throw new Error(out.error||'Publishing failed');setMessage('Publish request completed. Review each platform result below.');}
      else setMessage('Post saved successfully.');
      await load();
    }catch(e){setMessage(e instanceof Error?e.message:'Marketing action failed');}
    finally{setBusy(false);}
  };
  const saveQueuePage=async(post:Post)=>{
    const page=queuePages[post.id]??post.targets?.facebook??'';
    if(!validPage(page))return;
    setBusy(true);setMessage('');
    try{const r=await apiFetch('/backend/v1/marketing/posts/'+post.id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({targets:{facebook:page}})});const j=await r.json();if(!r.ok)throw new Error(j.error||'Could not save Facebook Page');setPosts(old=>old.map(p=>p.id===post.id?j.post:p));setQueuePages(old=>{const next={...old};delete next[post.id];return next;});setMessage('Facebook Page saved.');await load();}catch(e){setMessage(e instanceof Error?e.message:'Could not save Facebook Page');}finally{setBusy(false);}
  };
  const saveRules=async()=>{
    setBusy(true);try{const r=await apiFetch('/backend/v1/marketing/linkedin-capi',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({...rules,authorUrn})});const j=await r.json();if(!r.ok)throw new Error(j.error||'Unable to save conversion rules');setMessage('LinkedIn conversion rules saved.');}catch(e){setMessage(e instanceof Error?e.message:'Could not save settings');}finally{setBusy(false);}
  };
  const statusClass=(s:string)=>s==='published'?'bg-emerald-100 text-emerald-800':s==='failed'?'bg-red-100 text-red-800':s==='scheduled'?'bg-blue-100 text-blue-800':'bg-slate-100 text-slate-700';
  return <main className="min-h-screen bg-slate-50">
    <header className="bg-white border-b"><div className="max-w-7xl mx-auto px-4 py-4 flex items-center justify-between"><div><Link href="/" className="text-sm text-slate-500 inline-flex items-center gap-1"><ArrowLeft className="h-4 w-4"/>Back to CRM</Link><h1 className="text-2xl font-semibold mt-1">Marketing</h1><p className="text-sm text-slate-500">Social publishing, campaign conversion tracking and post scheduling</p></div><Button variant="outline" onClick={load}><RefreshCw className="h-4 w-4 mr-2"/>Refresh</Button></div></header>
    <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">
      {message&&<div className="rounded-lg border bg-white px-4 py-3 text-sm">{message}</div>}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="lg:col-span-2"><CardHeader><CardTitle className="flex items-center gap-2"><CalendarClock className="h-5 w-5"/>Create and schedule a post</CardTitle></CardHeader><CardContent className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">{channels.map(c=>{const Icon=c.icon;const connected=c.id==='facebook'?facebookPages.length>0:(providers[c.id]||[]).length>0;return <label key={c.id} className={`border rounded-lg p-3 flex flex-col items-center gap-2 cursor-pointer ${platforms.includes(c.id)?'border-slate-900 bg-slate-50':'bg-white'}`}><Checkbox checked={platforms.includes(c.id)} onCheckedChange={v=>toggle(c.id,Boolean(v))}/><Icon className="h-5 w-5"/><span className="text-xs font-medium">{c.label}</span><Badge variant="outline" className="text-[10px]">{connected?'Connected':'Not connected'}</Badge></label>})}</div>
          {platforms.includes('facebook')&&<div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/50 p-3"><Label htmlFor="facebook-page" className="flex items-center gap-2"><Facebook className="h-4 w-4 text-blue-700"/>Facebook Page (required)</Label><select id="facebook-page" className="w-full h-10 rounded-md border bg-white px-3 text-sm" value={facebookPage} disabled={busy||loading||!facebookPages.length} onChange={e=>setFacebookPage(e.target.value)}><option value="">Choose the destination Page</option>{facebookPage&&!validPage(facebookPage)&&<option value={facebookPage} disabled>Previously selected Page no longer available</option>}{facebookPages.map(p=><option key={p.id} value={p.id}>{p.name} · {p.id}{p.accountName&&p.accountName!==p.name?' ('+p.accountName+')':''}</option>)}</select>{loading?<p className="text-xs text-slate-600">Loading connected Pages…</p>:!facebookPages.length?<p className="text-sm text-amber-800">No enabled Facebook Pages with Page access tokens. <Link href="/connectors" className="underline">Connect or reconnect Meta</Link> and refresh.</p>:<p className="text-xs text-slate-600">The selected Page is saved with this post, including scheduled publishing. No other Page will be used.</p>}</div>}
          <div className="space-y-1"><Label>Post caption / message</Label><Textarea rows={5} value={content} onChange={e=>setContent(e.target.value)} placeholder="Write your campaign message..."/></div>
          <div className="grid sm:grid-cols-2 gap-3"><div className="space-y-1"><Label>Public media URL (required for Instagram and TikTok)</Label><Input value={mediaUrl} onChange={e=>setMediaUrl(e.target.value)} placeholder="https://..."/></div><div className="space-y-1"><Label>Media type</Label><select className="w-full h-10 rounded-md border bg-white px-3 text-sm" value={mediaType} onChange={e=>setMediaType(e.target.value as any)}><option value="none">Text / link</option><option value="image">Image</option><option value="video">Video</option></select></div></div>
          {platforms.includes('whatsapp')&&<div className="grid sm:grid-cols-2 gap-3 border rounded-lg p-3"><div className="space-y-1"><Label>Approved WhatsApp template name</Label><Input value={whatsappTemplate} onChange={e=>setWhatsappTemplate(e.target.value)} placeholder="property_update"/></div><div className="space-y-1"><Label>Recipient numbers (E.164, comma separated)</Label><Textarea rows={2} value={whatsappRecipients} onChange={e=>setWhatsappRecipients(e.target.value)} placeholder="+2348012345678, +2348098765432"/></div><p className="text-xs text-slate-500 sm:col-span-2">WhatsApp uses approved template messages to opted-in contacts. It does not publish a WhatsApp Status.</p></div>}
          <div className="grid sm:grid-cols-2 gap-3"><div className="space-y-1"><Label>Schedule date and time</Label><Input type="datetime-local" value={scheduledAt} onChange={e=>setScheduledAt(e.target.value)}/></div><div className="flex items-end gap-2"><Button className="flex-1" disabled={busy||loading||!content.trim()||!platforms.length||pageRequired} onClick={()=>savePost(false)}><CalendarClock className="h-4 w-4 mr-2"/>Save / Schedule</Button><Button variant="outline" disabled={busy||loading||!content.trim()||!platforms.length||pageRequired} onClick={()=>savePost(true)}><Send className="h-4 w-4 mr-2"/>Publish now</Button></div></div>
        </CardContent></Card>
        <Card><CardHeader><CardTitle className="flex items-center gap-2"><Linkedin className="h-5 w-5"/>LinkedIn Conversion API</CardTitle></CardHeader><CardContent className="space-y-3"><p className="text-sm text-slate-600">Map CRM milestones to conversion rules already created in LinkedIn Campaign Manager.</p><div className="space-y-1"><Label>LinkedIn author URN (for publishing)</Label><Input value={authorUrn} onChange={e=>setAuthorUrn(e.target.value)} placeholder="urn:li:organization:123456 or urn:li:person:123456"/></div>{(['lead','qualified','converted'] as const).map(k=><div key={k} className="space-y-1"><Label className="capitalize">{k} conversion rule ID / URN</Label><Input value={rules[k]||''} onChange={e=>setRules(old=>({...old,[k]:e.target.value}))} placeholder="urn:lla:llaPartnerConversion:123"/></div>)}<Button className="w-full" disabled={busy} onClick={saveRules}>Save CAPI settings</Button><p className="text-xs text-slate-500">Requires LinkedIn OAuth permission rw_conversions and r_ads. Events are sent only for LinkedIn-attributed leads with marketing consent.</p></CardContent></Card>
      </div>
      <Card><CardHeader><CardTitle>Publishing queue</CardTitle></CardHeader><CardContent>{loading?<p className="text-sm text-slate-500">Loading...</p>:posts.length===0?<p className="text-sm text-slate-500">No posts yet. Create a draft or schedule your first post.</p>:<div className="space-y-3">{posts.map(p=><div key={p.id} className="border rounded-lg p-3 space-y-2"><div className="flex items-center justify-between gap-2"><div className="flex flex-wrap gap-1">{p.platforms.map(x=><Badge key={x} variant="outline" className="capitalize">{x}</Badge>)}</div><Badge className={statusClass(p.status)}>{p.status}</Badge></div><p className="text-sm whitespace-pre-wrap">{p.content}</p>{p.platforms.includes('facebook')&&<div className="space-y-2 rounded-md bg-slate-50 p-2 text-sm"><p className="font-medium">Facebook destination: {p.results?.find(r=>r.platform==='facebook'&&r.pageName)?.pageName||facebookPages.find(x=>x.id===p.targets?.facebook)?.name||p.targets?.facebook||'Not selected'}</p>{['draft','failed','scheduled'].includes(p.status)&&<div className="flex flex-wrap items-center gap-2"><label className="sr-only" htmlFor={'queue-facebook-'+p.id}>Facebook Page for this post</label><select id={'queue-facebook-'+p.id} className="min-w-0 flex-1 rounded border bg-white p-2 text-sm" disabled={busy||!facebookPages.length} value={queuePages[p.id]??p.targets?.facebook??''} onChange={e=>setQueuePages(old=>({...old,[p.id]:e.target.value}))}><option value="">Choose Page</option>{p.targets?.facebook&&!validPage(p.targets.facebook)&&<option value={p.targets.facebook} disabled>Unavailable Page · {p.targets.facebook}</option>}{facebookPages.map(x=><option key={x.id} value={x.id}>{x.name} · {x.id}</option>)}</select><Button size="sm" variant="outline" disabled={busy||!validPage(queuePages[p.id])||queuePages[p.id]===p.targets?.facebook} onClick={()=>saveQueuePage(p)}>Save Page</Button>{!validPage(p.targets?.facebook)&&<p className="basis-full text-xs text-amber-800">Choose and save an enabled Page before publishing.</p>}{queuePages[p.id]!==undefined&&queuePages[p.id]!==p.targets?.facebook&&<p className="basis-full text-xs text-slate-600">Save the change to update the destination. Scheduled publishing uses the last saved Page.</p>}</div>}</div>}<div className="text-xs text-slate-500 flex flex-wrap gap-3"><span>{p.scheduledAt?new Date(p.scheduledAt).toLocaleString():'Not scheduled'}</span>{p.lastError&&<span className="text-red-600">{p.lastError}</span>}</div>{p.results?.length?<div className="flex flex-wrap gap-2">{p.results.map(r=><span key={r.platform} className="text-xs flex items-center gap-1">{r.status==='published'?<CheckCircle2 className="h-3 w-3 text-emerald-600"/>:<AlertCircle className="h-3 w-3 text-red-600"/>}{r.platform}: {r.error||r.id||r.note||r.status}</span>)}</div>:null}<div className="flex justify-end">{['draft','failed','scheduled'].includes(p.status)&&<Button size="sm" variant="outline" disabled={busy||(p.platforms.includes('facebook')&&(!validPage(p.targets?.facebook)||(queuePages[p.id]!==undefined&&queuePages[p.id]!==p.targets?.facebook)))} onClick={async()=>{setBusy(true);try{const r=await apiFetch(`/backend/v1/marketing/posts/${p.id}/publish`,{method:'POST'});const j=await r.json();if(!r.ok)throw new Error(j.error||'Publish failed');setMessage('Publishing finished.');await load();}catch(e){setMessage(e instanceof Error?e.message:'Publish failed');}finally{setBusy(false);}}}><Send className="h-3 w-3 mr-1"/>Publish now</Button>}</div></div>)}</div>}</CardContent></Card>
    </div>
  </main>;
}
