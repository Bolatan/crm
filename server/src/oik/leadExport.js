import {deflateRawSync} from 'node:zlib';

// Only fields already returned by the scoped lead serializer are included.
// Stable columns make the files useful even when zero leads are visible.
const columns=[
 [
  "Lead ID",
  "id"
 ],
 [
  "Lead Name",
  "title"
 ],
 [
  "Email Address",
  "email"
 ],
 [
  "Phone Number",
  "phone"
 ],
 [
  "Source",
  "source"
 ],
 [
  "Lead Form Name",
  "formName"
 ],
 [
  "Source Form ID",
  "sourceFormId"
 ],
 [
  "Date Lead Captured (WAT)",
  "capturedAt",
  "timestamp"
 ],
 [
  "Capture Date Source",
  "captureDateBasis"
 ],
 [
  "Status",
  "status"
 ],
 [
  "Interest",
  "interest"
 ],
 [
  "Estimated Value (NGN)",
  "value",
  "number"
 ],
 [
  "Assigned Staff",
  "assignedStaffName"
 ],
 [
  "Assigned Owner ID",
  "ownerId"
 ],
 [
  "Next Action",
  "nextAction"
 ],
 [
  "Next Action Date (WAT)",
  "nextActionDate",
  "date"
 ],
 [
  "Next Action Time (WAT)",
  "nextActionTime"
 ],
 [
  "Conversion Date (WAT)",
  "convertedAt",
  "timestamp"
 ],
 [
  "Converted By",
  "convertedBy"
 ],
 [
  "Responsible Staff at Conversion",
  "conversionOwner"
 ],
 [
  "Linked Client ID",
  "convertedClientId"
 ],
 [
  "Linked Opportunity ID",
  "convertedOpportunityId"
 ],
 [
  "Lawful Basis",
  "consentBasis"
 ],
 [
  "Consent Date (WAT)",
  "consentDate",
  "date"
 ],
 [
  "Consent Evidence",
  "consentEvidence"
 ],
 [
  "Consent Evidence File Name",
  "consentEvidenceFileName"
 ],
 [
  "Website Message",
  "message"
 ],
 [
  "Website Submission ID",
  "websiteSubmissionId"
 ],
 [
  "Website Submitted Phone",
  "submittedPhone"
 ],
 [
  "Property ID",
  "propertyId"
 ],
 [
  "Property Title",
  "propertyTitle"
 ],
 [
  "Preferred Inspection Time (WAT)",
  "preferredInspectionAt",
  "timestamp"
 ]
];
const topFields=new Set(['id','title','status']);
function wat(value,dateOnly=false){
 if(!value)return '';
 const parsed=new Date(value);
 if(!Number.isFinite(+parsed))return '';
 const local=new Date(+parsed+3600000).toISOString();
 return dateOnly?local.slice(0,10):local.slice(0,19).replace('T',' ');
}
function scalar(value,kind){
 if(value===undefined||value===null)return '';
 if(kind==='timestamp'||kind==='date')return wat(value,kind==='date');
 if(kind==='number'&&typeof value==='number'&&Number.isFinite(value))return value;
 return String(value);
}
export function leadExportTable(records){
 return {headers:columns.map(([label])=>label),rows:records.map(r=>columns.map(([,key,kind])=>scalar(topFields.has(key)?r[key]:r.details?.[key],kind)))};
}
// CSV quoting is not enough to prevent execution by spreadsheet programs.
// Prefix dangerous text (including international phone numbers) with a quote.
function csvCell(value){
 let text=String(value??'');
 if(typeof value!=='number'&&(/^[\s\u0000-\u001f]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/u.test(text)||/^[\t\r\n]/.test(text)))text="'"+text;
 return '"'+text.replace(/"/g,'""')+'"';
}
export function buildLeadCsv(table){
 return Buffer.from('\uFEFF'+[table.headers,...table.rows].map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n','utf8');
}

// Genuine Office Open XML workbook, with text cells rather than formulas.
// Use the platform's built-in deflate to avoid a new production dependency.
const escapeXml=value=>String(value??'')
 .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,'\uFFFD')
 .replace(/_x[0-9a-f]{4}_/gi,m=>'_x005F_'+m.slice(1))
 .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
function colName(index){
 let name='';for(let n=index+1;n>0;n=Math.floor((n-1)/26))name=String.fromCharCode(65+(n-1)%26)+name;
 return name;
}
const crcTable=Uint32Array.from({length:256},(_,i)=>{
 let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;
});
function crc32(data){let c=0xffffffff;for(const b of data)c=crcTable[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function zipFiles(files){
 const chunks=[],directory=[];let offset=0,dirSize=0;
 for(const [filename,xml] of files){
  const name=Buffer.from(filename,'utf8'),data=Buffer.from(xml,'utf8'),packed=deflateRawSync(data,{level:6}),crc=crc32(data);
  const local=Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x0800,6);local.writeUInt16LE(8,8);local.writeUInt16LE(0x21,12);
  local.writeUInt32LE(crc,14);local.writeUInt32LE(packed.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(name.length,26);
  chunks.push(local,name,packed);
  const central=Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x0800,8);central.writeUInt16LE(8,10);central.writeUInt16LE(0x21,14);
  central.writeUInt32LE(crc,16);central.writeUInt32LE(packed.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(name.length,28);central.writeUInt32LE(offset,42);
  directory.push(central,name);dirSize+=central.length+name.length;offset+=local.length+name.length+packed.length;
 }
 const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(dirSize,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...chunks,...directory,end]);
}
export function buildLeadXlsx(table){
 const xml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
 const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
 const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
 const range='A1:'+colName(table.headers.length-1)+(table.rows.length+1);
 const sheetRows=[table.headers,...table.rows].map((row,i)=>'<row r="'+(i+1)+'">'+row.map((value,j)=>{
  const ref=colName(j)+(i+1),style=i===0?' s="1"':'';
  if(i>0&&typeof value==='number'&&Number.isFinite(value))return '<c r="'+ref+'"><v>'+value+'</v></c>';
  // Inline string cells preserve phone numbers, IDs and formula-like strings.
  return '<c r="'+ref+'" t="inlineStr"'+style+'><is><t xml:space="preserve">'+escapeXml(value)+'</t></is></c>';
 }).join('')+'</row>').join('');
 const widths=table.headers.map((label,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+Math.min(38,Math.max(16,label.length+3))+'" customWidth="1"/>').join('');
 const sheet=xml+'<worksheet xmlns="'+ns+'"><dimension ref="'+range+'"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>'+widths+'</cols><sheetData>'+sheetRows+'</sheetData><autoFilter ref="'+range+'"/></worksheet>';
 const styles=xml+'<styleSheet xmlns="'+ns+'"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF166534"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
 return zipFiles([
  ['[Content_Types].xml',xml+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
  ['_rels/.rels',xml+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
  ['xl/workbook.xml',xml+'<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><bookViews><workbookView/></bookViews><sheets><sheet name="Leads" sheetId="1" r:id="rId1"/></sheets></workbook>'],
  ['xl/_rels/workbook.xml.rels',xml+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="'+rel+'/styles" Target="styles.xml"/></Relationships>'],
  ['xl/styles.xml',styles],['xl/worksheets/sheet1.xml',sheet],
 ]);
}
