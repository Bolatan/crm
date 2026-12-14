'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ArrowLeft, RefreshCw, Upload, CheckCircle2 } from 'lucide-react';

type Statement = { _id:string; statementNumber:string; bankName:string; accountLabel:string; periodStart:string; periodEnd:string; status:string; lineCount:number; matchedCount:number };
type Candidate = { _id:string; receiptNumber:string; amountMinor:number; reference:string; receivedAt:string; sale:string; score:number };
type Line = { _id:string; lineNumber:number; transactionDate:string; direction:string; amountMinor:number; reference:string; description:string; status:string; matchedPayment?:string };
type Suggestion = { lineId:string; matches:Candidate[] };
const money=(minor:number)=>new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN'}).format((minor||0)/100);
const day=(value:string)=>new Date(value).toISOString().slice(0,10);

export default function BankReconciliationPage(){
 const [statements,setStatements]=useState<Statement[]>([]);
 const [selected,setSelected]=useState('');
 const [lines,setLines]=useState<Line[]>([]);
 const [suggestions,setSuggestions]=useState<Suggestion[]>([]);
 const [bankName,setBankName]=useState('');
 const [accountLabel,setAccountLabel]=useState('');
 const [periodStart,setPeriodStart]=useState('');
 const [periodEnd,setPeriodEnd]=useState('');
 const [csv,setCsv]=useState('date,amount,direction,reference,description\n2026-12-01,250000,credit,TRF-001,Customer transfer');
 const [message,setMessage]=useState('');
 const [loading,setLoading]=useState(false);
 const loadStatements=useCallback(async()=>{
  const r=await apiFetch('/backend/v1/accounting/bank-reconciliation/statements');
  const d=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(d.error||'Could not load bank statements');
  setStatements(d.statements||[]);
 },[]);
 const loadLines=useCallback(async(id:string)=>{
  setLoading(true);
  try{
   const r=await apiFetch('/backend/v1/accounting/bank-reconciliation/statements/'+id+'/lines');
   const d=await r.json().catch(()=>({}));
   if(!r.ok)throw new Error(d.error||'Could not load statement lines');
   setLines(d.lines||[]);setSuggestions(d.suggestions||[]);
  }catch(e){setMessage(e instanceof Error?e.message:'Could not load statement');}
  finally{setLoading(false);}
 },[]);
 useEffect(()=>{loadStatements().catch(e=>setMessage(e.message));},[loadStatements]);
 useEffect(()=>{if(selected)loadLines(selected);},[selected,loadLines]);
 const importCsv=async()=>{
  setMessage('');
  const r=await apiFetch('/backend/v1/accounting/bank-reconciliation/statements/import-csv',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({bankName,accountLabel,periodStart,periodEnd,csv})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok){setMessage(d.error||'Import failed');return;}
  setMessage(d.linesImported+' bank transactions imported.');
  await loadStatements();setSelected(d.statement._id);
 };
 const match=async(lineId:string,paymentId:string)=>{
  const r=await apiFetch('/backend/v1/accounting/bank-reconciliation/statements/'+selected+'/lines/'+lineId+'/match',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({paymentId})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok){setMessage(d.error||'Match failed');return;}
  setMessage('Payment matched.');await loadLines(selected);await loadStatements();
 };
 const ignore=async(lineId:string)=>{
  const reason=window.prompt('Why should this statement line be excluded from payment matching?');
  if(!reason||reason.trim().length<5)return;
  const r=await apiFetch('/backend/v1/accounting/bank-reconciliation/statements/'+selected+'/lines/'+lineId+'/ignore',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reason})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok){setMessage(d.error||'Could not ignore line');return;}
  setMessage('Statement line ignored with reason recorded.');await loadLines(selected);
 };
 const reconcile=async()=>{
  const r=await apiFetch('/backend/v1/accounting/bank-reconciliation/statements/'+selected+'/reconcile',{method:'POST'});
  const d=await r.json().catch(()=>({}));
  if(!r.ok){setMessage(d.error||'Reconciliation failed');return;}
  setMessage('Statement reconciled. '+d.reconciledLines+' payment lines matched.');
  await loadStatements();await loadLines(selected);
 };
 const suggestionFor=(id:string)=>suggestions.find(s=>s.lineId===id)?.matches||[];
 const active=statements.find(s=>s._id===selected);
 return <main className="min-h-screen bg-slate-50 p-4 md:p-8"><div className="mx-auto max-w-7xl space-y-6">
  <div className="flex items-center justify-between"><div><Link href="/accounting" className="mb-2 inline-flex items-center gap-2 text-sm text-slate-500"><ArrowLeft className="h-4 w-4"/> Accounting</Link><h1 className="text-2xl font-semibold">Bank reconciliation</h1><p className="text-sm text-slate-500">Import bank CSV statements, match credits to recorded receipts and close reconciled periods.</p></div><Button variant="outline" onClick={()=>loadStatements()}><RefreshCw className="mr-2 h-4 w-4"/>Refresh</Button></div>
  {message&&<div role="status" className="rounded-lg border bg-white p-3 text-sm">{message}</div>}
  <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
   <Card><CardHeader><CardTitle>Import CSV statement</CardTitle></CardHeader><CardContent className="space-y-3">
    <div><Label>Bank name</Label><Input value={bankName} onChange={e=>setBankName(e.target.value)} placeholder="Bank name"/></div>
    <div><Label>Account label / last four digits</Label><Input value={accountLabel} onChange={e=>setAccountLabel(e.target.value)} placeholder="Operating account • 1234"/></div>
    <div><Label>Period start</Label><Input type="date" value={periodStart} onChange={e=>setPeriodStart(e.target.value)}/></div>
    <div><Label>Period end</Label><Input type="date" value={periodEnd} onChange={e=>setPeriodEnd(e.target.value)}/></div>
    <div><Label>CSV content</Label><textarea className="min-h-48 w-full rounded-md border bg-background p-2 font-mono text-xs" value={csv} onChange={e=>setCsv(e.target.value)}/></div>
    <p className="text-xs text-slate-500">Required headers: date, amount, direction (credit/debit). Optional: reference, description. Amounts are NGN.</p>
    <Button className="w-full" disabled={!bankName.trim()||!accountLabel.trim()||!periodStart||!periodEnd||!csv.trim()} onClick={importCsv}><Upload className="mr-2 h-4 w-4"/>Import statement</Button>
   </CardContent></Card>
   <div className="space-y-4">
    <Card><CardHeader><CardTitle>Imported statements</CardTitle></CardHeader><CardContent><div className="space-y-2">{statements.map(s=><button key={s._id} onClick={()=>setSelected(s._id)} className={'w-full rounded-lg border p-3 text-left '+(selected===s._id?'border-slate-900 bg-slate-100':'bg-white')}><div className="flex justify-between gap-2"><strong>{s.bankName} · {s.accountLabel}</strong><span className="text-xs capitalize">{s.status}</span></div><p className="text-sm text-slate-500">{s.statementNumber} · {day(s.periodStart)} to {day(s.periodEnd)}</p><p className="text-xs text-slate-500">{s.matchedCount}/{s.lineCount} matched</p></button>)}{!statements.length&&<p className="text-sm text-slate-500">No bank statements imported.</p>}</div></CardContent></Card>
    {active&&<Card><CardHeader><CardTitle className="flex items-center justify-between"><span>Statement transactions</span>{active.status==='imported'&&<Button size="sm" onClick={reconcile}><CheckCircle2 className="mr-2 h-4 w-4"/>Reconcile statement</Button>}</CardTitle></CardHeader><CardContent><div className="overflow-x-auto"><table className="w-full text-sm"><thead className="bg-slate-100"><tr><th className="p-2 text-left">Date / reference</th><th className="p-2 text-left">Direction</th><th className="p-2 text-right">Amount</th><th className="p-2 text-left">Match / action</th></tr></thead><tbody>{lines.map(line=><tr key={line._id} className="border-b align-top"><td className="p-2"><div>{day(line.transactionDate)}</div><div className="text-xs text-slate-500">{line.reference||line.description||'—'}</div></td><td className="p-2 capitalize">{line.direction}</td><td className="p-2 text-right tabular-nums">{money(line.amountMinor)}</td><td className="p-2">{line.status==='matched'?<span className="text-green-700">Matched</span>:line.status==='ignored'?<span className="text-slate-500">Ignored</span>:active.status==='reconciled'?<span>—</span>:<div className="space-y-2">{suggestionFor(line._id).map(p=><div key={p._id} className="rounded border p-2"><div>{p.receiptNumber} · {money(p.amountMinor)}</div><div className="text-xs text-slate-500">{p.reference} · {day(p.receivedAt)}</div><Button size="sm" className="mt-1" onClick={()=>match(line._id,p._id)}>Match receipt</Button></div>)}{!suggestionFor(line._id).length&&<span className="text-xs text-slate-500">No suggested payment</span>}<Button size="sm" variant="outline" onClick={()=>ignore(line._id)}>Ignore with reason</Button></div>}</td></tr>)}</tbody></table>{!lines.length&&!loading&&<p className="p-4 text-sm text-slate-500">No transactions in this statement.</p>}</div></CardContent></Card>}
   </div>
  </div>
 </div></main>;
}
