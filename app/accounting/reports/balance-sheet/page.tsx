'use client';
import {useEffect,useState} from 'react';
import Link from 'next/link';
import {apiFetch} from '@/lib/api';
import {Button} from '@/components/ui/button';
import {Card,CardContent,CardHeader,CardTitle} from '@/components/ui/card';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {ArrowLeft} from 'lucide-react';
type Row={code:string;name:string;balanceMinor:number};
type Report={asOf:string;assets:Row[];liabilities:Row[];equity:Row[];currentEarningsMinor:number;totals:{assetsMinor:number;liabilitiesMinor:number;equityMinor:number;liabilitiesAndEquityMinor:number;differenceMinor:number}};
const money=(n:number)=>new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN'}).format((n||0)/100);
export default function BalanceSheetPage(){
 const [asOf,setAsOf]=useState(new Date().toISOString().slice(0,10));const [report,setReport]=useState<Report|null>(null);const [error,setError]=useState('');
 const load=async()=>{const r=await apiFetch('/backend/v1/accounting/reports/balance-sheet?asOf='+asOf);const d=await r.json().catch(()=>({}));if(!r.ok){setError(d.error||'Unable to generate balance sheet');return;}setReport(d);setError('');};
 useEffect(()=>{load();},[]);
 const section=(title:string,rows:Row[]) => <div className="space-y-2"><h3 className="font-semibold">{title}</h3>{rows.map(row=><div key={row.code} className="flex justify-between border-b py-2 text-sm"><span>{row.code} · {row.name}</span><span className="tabular-nums">{money(row.balanceMinor)}</span></div>)}</div>;
 return <main className="min-h-screen bg-slate-50 p-4 md:p-8"><div className="mx-auto max-w-4xl space-y-5"><Link href="/accounting" className="inline-flex items-center gap-2 text-sm text-slate-500"><ArrowLeft className="h-4 w-4"/>Accounting</Link><div><h1 className="text-2xl font-semibold">Balance sheet</h1><p className="text-sm text-slate-500">Assets, liabilities and equity as at a selected date.</p></div><div className="flex items-end gap-3"><div><Label>As at</Label><Input type="date" value={asOf} onChange={e=>setAsOf(e.target.value)}/></div><Button onClick={load}>Run report</Button><a className="inline-flex h-10 items-center rounded-md border bg-white px-3 text-sm" href={`/backend/v1/accounting/reports/balance-sheet/export?format=xls&asOf=${asOf}`}>Excel</a><a className="inline-flex h-10 items-center rounded-md border bg-white px-3 text-sm" href={`/backend/v1/accounting/reports/balance-sheet/export?format=pdf&asOf=${asOf}`}>PDF</a></div>{error&&<p role="alert" className="text-sm text-red-600">{error}</p>}{report&&<Card><CardHeader><CardTitle>Statement of financial position · {asOf}</CardTitle></CardHeader><CardContent className="space-y-6">{section('Assets',report.assets)}<div className="flex justify-between font-semibold"><span>Total assets</span><span>{money(report.totals.assetsMinor)}</span></div>{section('Liabilities',report.liabilities)}{section('Equity',report.equity)}<div className="flex justify-between text-sm"><span>Current earnings</span><span>{money(report.currentEarningsMinor)}</span></div><div className="flex justify-between border-t pt-3 font-semibold"><span>Liabilities and equity</span><span>{money(report.totals.liabilitiesAndEquityMinor)}</span></div><div className="flex justify-between rounded bg-slate-100 p-3 text-sm"><span>Balance difference (should be zero)</span><strong>{money(report.totals.differenceMinor)}</strong></div></CardContent></Card>}</div></main>;
}