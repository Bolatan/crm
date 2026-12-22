'use client';

import {useState} from 'react';

export type AgentPerformance={id:string;name:string;role:string;active:boolean;leads:number;qualified:number;converted:number;opportunities:number;won:number;wonMinor:number;inspections:number;attended:number};
export type PerformanceMetrics={leads:boolean;opportunities:boolean;inspections:boolean};
type View='leads'|'conversion'|'opportunities'|'wonValue'|'inspections';
type Series={label:string;color:string;value:(agent:AgentPerformance)=>number|null};
type ViewConfig={id:View;label:string;series:Series[];sort:Series['value'];format:(value:number)=>string;fixedScale?:number};
const number=(value:number)=>value.toLocaleString('en-NG');
const currency=(value:number)=>new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN'}).format(value/100);
const conversion=(agent:AgentPerformance)=>agent.leads?Math.round(100*agent.converted/agent.leads):null;
const views:ViewConfig[]=[
 {id:'leads',label:'Leads and conversions',series:[
  {label:'Leads',color:'bg-slate-400',value:a=>a.leads},
  {label:'Qualified or later',color:'bg-blue-600',value:a=>a.qualified},
  {label:'Converted',color:'bg-emerald-600',value:a=>a.converted},
 ],sort:a=>a.leads,format:number},
 {id:'conversion',label:'Conversion rate',series:[{label:'Conversion rate',color:'bg-emerald-600',value:conversion}],sort:conversion,format:v=>v+'%',fixedScale:100},
 {id:'opportunities',label:'Opportunities and wins',series:[
  {label:'Opportunities',color:'bg-blue-600',value:a=>a.opportunities},
  {label:'Won',color:'bg-emerald-600',value:a=>a.won},
 ],sort:a=>a.won,format:number},
 {id:'wonValue',label:'Won pipeline value (NGN)',series:[{label:'Won pipeline value',color:'bg-emerald-600',value:a=>a.wonMinor}],sort:a=>a.wonMinor,format:currency},
 {id:'inspections',label:'Inspections and attendance',series:[
  {label:'Inspections',color:'bg-slate-400',value:a=>a.inspections},
  {label:'Attended',color:'bg-blue-600',value:a=>a.attended},
 ],sort:a=>a.attended,format:number},
];

export function availablePerformanceViews(metrics:PerformanceMetrics){
 return views.filter(v=>v.id==='leads'||v.id==='conversion'?metrics.leads:v.id==='opportunities'||v.id==='wonValue'?metrics.opportunities:metrics.inspections);
}

export function performanceChartRows(agents:AgentPerformance[],view:ViewConfig){
 const rows=[...agents].sort((a,b)=>(view.sort(b)??-1)-(view.sort(a)??-1)||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
 const maximum=rows.reduce((max,agent)=>view.series.reduce((current,s)=>Math.max(current,s.value(agent)??0),max),view.fixedScale??0);
 return {rows,maximum};
}

export default function SalesPerformanceChart({agents,metrics}:{agents:AgentPerformance[];metrics:PerformanceMetrics}){
 const available=availablePerformanceViews(metrics);
 const [selected,setSelected]=useState<View>('leads');
 // A role with restricted data only sees view types authorized by the existing endpoint.
 const view=available.find(v=>v.id===selected)||available[0];
 if(!view)return <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">No performance metrics are available within your permissions.</p>;
 if(!agents.length)return null;
 const {rows,maximum}=performanceChartRows(agents,view);
 return <section aria-label="Sales executive performance bar chart" className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 sm:p-4">
  <div className="flex flex-wrap items-end justify-between gap-3">
   <div><h3 className="font-semibold text-slate-800">Performance comparison</h3><p className="mt-1 text-xs text-slate-600">{view.id==='wonValue'?'Won pipeline value, not collected revenue.':view.id==='conversion'?'Converted leads divided by leads. No leads means no rate.':'Compare actual record counts across sales executives.'}</p></div>
   <label className="block w-full text-xs font-medium text-slate-700 sm:w-auto">Chart metric
    <select className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm sm:w-auto" value={view.id} onChange={e=>setSelected(e.target.value as View)}>
     {available.map(v=><option key={v.id} value={v.id}>{v.label}</option>)}
    </select>
   </label>
  </div>
  <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs text-slate-700" aria-label="Chart legend">
   {view.series.map(s=><span className="inline-flex items-center gap-1.5" key={s.label}><span aria-hidden="true" className={'h-3 w-3 rounded-sm '+s.color}/>{s.label}</span>)}
  </div>
  <div className="mt-3 max-h-[32rem] space-y-3 overflow-y-auto pr-1" tabIndex={0} aria-label="Performance by sales executive">
   {rows.map(agent=><div key={agent.id} className="rounded-lg border border-slate-200 bg-white px-3 py-3">
    <p className="mb-2 break-words text-sm font-semibold text-slate-800">{agent.name}{!agent.active&&<span className="ml-2 text-xs font-normal text-slate-500">(inactive)</span>}</p>
    <div className="space-y-2">
     {view.series.map(s=>{
      const value=s.value(agent),width=value!==null&&maximum>0?Math.max(0,Math.min(100,100*value/maximum)):0;
      return <div key={s.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[8rem_minmax(0,1fr)_auto]">
       <span className="text-xs text-slate-600">{s.label}</span>
       <div aria-hidden="true" className="col-span-2 row-start-2 h-3.5 overflow-hidden rounded-sm bg-slate-100 sm:col-span-1 sm:row-start-auto">
        <div className={'h-full rounded-sm '+s.color} style={{width:width+'%'}}/>
       </div>
       <span className="col-start-2 row-start-1 text-right text-xs font-semibold tabular-nums text-slate-800 sm:col-start-auto sm:row-start-auto">{value===null?'—':view.format(value)}</span>
      </div>;
     })}
    </div>
   </div>)}
  </div>
  <div className="mt-2 flex flex-wrap justify-between gap-1 text-xs text-slate-500" aria-label="Shared bar scale"><span>Scale: {view.format(0)}</span><span>{view.format(maximum)}</span></div>
  {maximum===0&&<p className="mt-2 text-xs text-slate-500">No activity recorded for this metric in the selected period.</p>}
 </section>;
}
