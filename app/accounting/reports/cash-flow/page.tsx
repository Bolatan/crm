'use client';
import {useEffect,useState} from 'react';
import Link from 'next/link';
import {apiFetch} from '@/lib/api';
import {Button} from '@/components/ui/button';
import {Card,CardContent,CardHeader,CardTitle} from '@/components/ui/card';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {ArrowLeft} from 'lucide-react';
type Report={from:string;to:string;openingBalanceMinor:number;categories:{operating:number;investing:number;financing:number};netChangeMinor:number;closingBalanceMinor:number};
const money=(n:number)=>new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN'}).format((n||0)/100);
export default function CashFlowPage(){
 const now=new Date();const [from,setFrom]=useState(new Date(Date.UTC(now.getUTCFullYear(),0,1)).toISOString().slice(0,10));const [to,setTo]=useState(now.toISOString().slice(0,10));const [report,setReport]=useState<Report|null>(null);const [error,setError]=useState('');
 const load=async()=>{const r=await apiFetch('/backend/v1/accounting/reports/cash-flow?from='+from+'&to='+to);const d=await r.json().catch(()=>({}));if(!r.ok){setError(d.error||'Unable to generate cash flow');return;}setReport(d);setError('');};
 useEffect(()=>{load();},[]);
 return <main className="min-h-screen bg-slate-50 p-4 md:p-8"><div className="mx-auto max-w-4xl space-y-5"><Link href="/accounting" className="inline-flex items-center gap-2 text-sm text-slate-500"><ArrowLeft className="h-4 w-4"/>Accounting</Link><div><h1 className="text-2xl font-semibold">Cash flow statement</h1><p className="text-sm text-slate-500">Net cash movements classified as operating, investing and financing.</p></div><div className="flex flex-wrap items-end gap-3"><div><Label>From</Label><Input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></div><div><Label>To</Label><Input type="date" value={to} onChange={e=>setTo(e.target.value)}/></div><Button onClick={load}>Run report</Button><a className="inline-flex h-10 items-center rounded-md border bg-white px-3 text-sm" href={`/backend/v1/accounting/reports/cash-flow/export?format=xls&from=${from}&to=${to}`}>Excel</a><a className="inline-flex h-10 items-center rounded-md border bg-white px-3 text-sm" href={`/backend/v1/accounting/reports/cash-flow/export?format=pdf&from=${from}&to=${to}`}>PDF</a></div>{error&&<p role="alert" className="text-sm text-red-600">{error}</p>}{report&&<Card><CardHeader><CardTitle>Cash flow · {from} to {to}</CardTitle></CardHeader><CardContent className="space-y-4">{[['Opening cash balance',report.openingBalanceMinor],['Operating activities',report.categories.operating],['Investing activities',report.categories.investing],['Financing activities',report.categories.financing],['Net change in cash',report.netChangeMinor],['Closing cash balance',report.closingBalanceMinor]].map(([label,value])=><div key={String(label)} className="flex justify-between border-b py-2 text-sm"><span>{label}</span><strong className="tabular-nums">{money(Number(value))}</strong></div>)}</CardContent></Card>}</div></main>;
}