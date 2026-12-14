import JournalEntry from '../models/JournalEntry.js';
import ChartAccount from '../models/ChartAccount.js';
import {formatNaira} from './salesFinance.js';

const esc=value=>String(value??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const amount=value=>Number(value||0)/100;
const money=value=>formatNaira(Number(value||0));
export async function buildAccountingExport({report,from,to,asOf}){
 const definitions=await ChartAccount.find().select('_id code name type isCashAccount cashFlowCategory').lean();
 const byId=new Map(definitions.map(a=>[String(a._id),a]));
 let rows=[],columns=[],title='',summary={};
 if(report==='trial-balance'||report==='income-statement'||report==='balance-sheet'){
  const dateFilter=report==='balance-sheet'||report==='trial-balance'?{date:{$lte:asOf}}:{date:{$gte:from,$lte:to}};
  const entries=await JournalEntry.aggregate([
   {$match:{status:'posted',...dateFilter}},{$unwind:'$lines'},
   {$group:{_id:{account:'$lines.account',code:{$first:'$lines.accountCode'},name:{$first:'$lines.accountName'},type:{$first:'$lines.accountType'}},debitMinor:{$sum:'$lines.debitMinor'},creditMinor:{$sum:'$lines.creditMinor'}}},
   {$sort:{'_id.code':1}},
  ]);
  const data=entries.map(entry=>{
   const account=byId.get(String(entry._id.account));const type=entry._id.type||account?.type||'unknown';
   const balanceMinor=['asset','expense'].includes(type)?entry.debitMinor-entry.creditMinor:entry.creditMinor-entry.debitMinor;
   return {code:entry._id.code||account?.code||'',name:entry._id.name||account?.name||'',type,debitMinor:entry.debitMinor,creditMinor:entry.creditMinor,balanceMinor};
  });
  if(report==='income-statement'){
   rows=data.filter(r=>['income','expense'].includes(r.type));title='Income statement';
   columns=['Account code','Account name','Account type','Debits (NGN)','Credits (NGN)','Balance (NGN)'];
   const income=rows.filter(r=>r.type==='income').reduce((s,r)=>s+r.balanceMinor,0),expense=rows.filter(r=>r.type==='expense').reduce((s,r)=>s+r.balanceMinor,0);
   summary={income:money(income),expenses:money(expense),netProfit:money(income-expense)};
  }else if(report==='balance-sheet'){
   rows=data.filter(r=>['asset','liability','equity'].includes(r.type));title='Balance sheet';
   const income=data.filter(r=>r.type==='income').reduce((s,r)=>s+r.balanceMinor,0),expense=data.filter(r=>r.type==='expense').reduce((s,r)=>s+r.balanceMinor,0);
   const assets=rows.filter(r=>r.type==='asset').reduce((s,r)=>s+r.balanceMinor,0),liabilities=rows.filter(r=>r.type==='liability').reduce((s,r)=>s+r.balanceMinor,0),equity=rows.filter(r=>r.type==='equity').reduce((s,r)=>s+r.balanceMinor,0)+income-expense;
   summary={totalAssets:money(assets),totalLiabilities:money(liabilities),totalEquity:money(equity),balanceDifference:money(assets-liabilities-equity)};
   columns=['Account code','Account name','Account type','Debits (NGN)','Credits (NGN)','Balance (NGN)'];
   rows.push({code:'',name:'Current period earnings',type:'equity',debitMinor:0,creditMinor:0,balanceMinor:income-expense});
  }else{
   rows=data;title='Trial balance';columns=['Account code','Account name','Account type','Debits (NGN)','Credits (NGN)','Balance (NGN)'];
   summary={debits:money(rows.reduce((s,r)=>s+r.debitMinor,0)),credits:money(rows.reduce((s,r)=>s+r.creditMinor,0))};
  }
 }else if(report==='tax'){
  title='Tax summary';columns=['Tax type','Rate (basis points)','Debit (NGN)','Credit (NGN)','Entries'];
  const grouped=await JournalEntry.aggregate([
   {$match:{status:'posted',date:{$gte:from,$lte:to}}},{$unwind:'$lines'},
   {$match:{'lines.taxType':{$in:['vat','withholding']}}},
   {$group:{_id:{type:'$lines.taxType',rate:'$lines.taxRateBasisPoints'},debitMinor:{$sum:'$lines.debitMinor'},creditMinor:{$sum:'$lines.creditMinor'},count:{$sum:1}}},
   {$sort:{'_id.type':1,'_id.rate':1}},
  ]);
  rows=grouped.map(r=>({taxType:r._id.type,rate:r._id.rate,debitMinor:r.debitMinor,creditMinor:r.creditMinor,count:r.count}));
 }else if(report==='cash-flow'){
  title='Cash flow statement';columns=['Cash flow category','Net movement (NGN)'];
  const accountMap=new Map(definitions.map(a=>[String(a._id),a]));
  const [opening,period]=await Promise.all([
   JournalEntry.find({status:'posted',date:{$lt:from}}).select('lines').lean(),
   JournalEntry.find({status:'posted',date:{$gte:from,$lte:to}}).select('lines').lean(),
  ]);
  const isCash=line=>line.isCashAccount??accountMap.get(String(line.account))?.isCashAccount??false;
  const category=line=>line.cashFlowCategory||accountMap.get(String(line.account))?.cashFlowCategory||'operating';
  const movement=entry=>(entry.lines||[]).filter(isCash).reduce((s,line)=>s+line.debitMinor-line.creditMinor,0);
  const openingMinor=opening.reduce((s,e)=>s+movement(e),0),categories={operating:0,investing:0,financing:0};
  for(const entry of period){const delta=movement(entry);if(!delta)continue;const counterpart=(entry.lines||[]).filter(line=>!isCash(line)).map(line=>({category:category(line),weight:delta>0?line.creditMinor:line.debitMinor})).filter(x=>x.weight>0);const total=counterpart.reduce((s,x)=>s+x.weight,0);if(!total){categories.operating+=delta;continue;}let allocated=0;counterpart.forEach((x,i)=>{const n=i===counterpart.length-1?delta-allocated:Math.trunc(delta*x.weight/total);categories[x.category]+=n;allocated+=n;});}
  const net=categories.operating+categories.investing+categories.financing;
  rows=[{category:'Opening cash balance',amountMinor:openingMinor},{category:'Operating activities',amountMinor:categories.operating},{category:'Investing activities',amountMinor:categories.investing},{category:'Financing activities',amountMinor:categories.financing},{category:'Net change in cash',amountMinor:net},{category:'Closing cash balance',amountMinor:openingMinor+net}];
 }else throw new Error('Unsupported accounting report');
 const outputRows=rows.map(row=>report==='tax'?[row.taxType,row.rate,money(row.debitMinor),money(row.creditMinor),row.count]:report==='cash-flow'?[row.category,money(row.amountMinor)]:[row.code,row.name,row.type,money(row.debitMinor),money(row.creditMinor),money(row.balanceMinor)]);
 const period=report==='balance-sheet'||report==='trial-balance'?`As at ${asOf.toISOString().slice(0,10)}`:`${from.toISOString().slice(0,10)} to ${to.toISOString().slice(0,10)}`;
 return {title,period,columns,rows:outputRows,summary};
}
export function buildExcelXml(report){
 const row=(cells,header=false)=>'<Row>'+cells.map(value=>'<Cell><Data ss:Type="'+(typeof value==='number'?'Number':'String')+'">'+esc(value)+'</Data></Cell>').join('')+'</Row>';
 const table=[row([report.title]),row([report.period]),row(report.columns,true),...report.rows.map(r=>row(r)),...Object.entries(report.summary).map(([k,v])=>row([k,v]))].join('');
 return `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Report"><Table>${table}</Table></Worksheet></Workbook>`;
}
const pdfEsc=s=>String(s??'').replace(/[^\\x20-\\x7E]/g,'?').replace(/([\\\\()])/g,'\\\\$1');
export function buildReportPdf(report){
 const lines=[[report.title],[report.period],report.columns,...report.rows,...Object.entries(report.summary).map(([k,v])=>[k,v])];
 const pages=[];for(let i=0;i<lines.length;i+=38)pages.push(lines.slice(i,i+38));
 const objects=[];const pageIds=pages.map((_,i)=>6+i*2);
 objects.push('<< /Type /Catalog /Pages 2 0 R >>');
 objects.push(`<< /Type /Pages /Kids [${pageIds.map(id=>id+' 0 R').join(' ')}] /Count ${pages.length} >>`);
 objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
 objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
 for(let p=0;p<pages.length;p++){
  const stream=pages[p].map((cells,index)=>{const y=800-index*20;const text=cells.join(' | ').slice(0,110);return `BT /${p===0&&index===0?'F2':'F1'} ${p===0&&index===0?16:9} Tf 40 ${y} Td (${pdfEsc(text)}) Tj ET`;}).join('\n');
  objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${5+p*2+1} 0 R >>`);
  objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
 }
 let pdf='%PDF-1.4\n';const offsets=objects.map((body,i)=>{const offset=pdf.length;pdf+=`${i+1} 0 obj\n${body}\nendobj\n`;return offset;});
 const xref=pdf.length;pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n${offsets.map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')}`;
 pdf+=`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
 return Buffer.from(pdf,'latin1');
}
