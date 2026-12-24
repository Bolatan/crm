import test from 'node:test';
import assert from 'node:assert/strict';
import {inflateRawSync} from 'node:zlib';
import {leadExportTable,buildLeadCsv,buildLeadXlsx} from '../src/oik/leadExport.js';
const records=[{id:'012345678901234567890123',title:'=HYPERLINK("bad")',status:'qualified',details:{email:'test@example.org',phone:'+2348031234567',source:'facebook',formName:'Estate, A & B',capturedAt:new Date('2026-12-23T23:30:00Z'),captureDateBasis:'Original submission',value:5000000,nextAction:'Call "tomorrow"\nConfirm',nextActionDate:'2026-12-24T09:00:00Z',nextActionTime:'10:00',consentEvidence:'<signed>',raw_payload:'secret',passwordHash:'hidden'}}];
const table=leadExportTable(records);
const at=label=>table.headers.indexOf(label);
test('fixed columns include visible lead information, WAT timestamps and numeric values without internal secrets',()=>{
 assert.equal(table.rows[0][at('Lead ID')],records[0].id);
 assert.equal(table.rows[0][at('Phone Number')],'+2348031234567');
 assert.equal(table.rows[0][at('Date Lead Captured (WAT)')],'2026-12-24 00:30:00');
 assert.equal(table.rows[0][at('Estimated Value (NGN)')],5000000);
 assert.equal(table.rows[0][at('Next Action Date (WAT)')],'2026-12-24');
 assert.equal(table.rows[0][at('Next Action Time (WAT)')],'10:00');
 assert.ok(!JSON.stringify(table).includes('secret'));assert.ok(!JSON.stringify(table).includes('hidden'));
 assert.deepEqual(leadExportTable([]),{headers:table.headers,rows:[]});
});
test('CSV is UTF-8 with BOM, RFC-style escaping, and neutralized formula-like values',()=>{
 const text=buildLeadCsv(table).toString('utf8');
 assert.equal(text.charCodeAt(0),0xfeff);
 assert.ok(text.includes('"\'=HYPERLINK(""bad"")"'));
 assert.ok(text.includes('"\'+2348031234567"'));
 assert.ok(text.includes('"Estate, A & B"'));
 assert.ok(text.includes('"Call ""tomorrow""\nConfirm"'));
 assert.ok(text.includes('"5000000"'));
 const special=buildLeadCsv({headers:['X'],rows:[[' \t=2+2'],['@x'],['-1+2'],['＋1'],['\tfoo']]}).toString();
 for(const value of [' \t=2+2','@x','-1+2','＋1','\tfoo'])assert.ok(special.includes('"'+ "'"+value+'"'));
});
function unzip(buffer){
 const result=new Map();let off=0;
 while(buffer.readUInt32LE(off)===0x04034b50){
  const size=buffer.readUInt32LE(off+18),n=buffer.readUInt16LE(off+26),extra=buffer.readUInt16LE(off+28);
  const path=buffer.subarray(off+30,off+30+n).toString(),dataStart=off+30+n+extra;
  result.set(path,inflateRawSync(buffer.subarray(dataStart,dataStart+size)).toString());
  off=dataStart+size;
 }
 assert.equal(buffer.readUInt32LE(off),0x02014b50);assert.equal(buffer.readUInt32LE(buffer.length-22),0x06054b50);
 return result;
}
test('XLSX is a ZIP-based Open XML workbook, with numeric cells, preserved text and no formulas',()=>{
 const file=buildLeadXlsx(table),parts=unzip(file),sheet=parts.get('xl/worksheets/sheet1.xml');
 for(const path of ['[Content_Types].xml','_rels/.rels','xl/workbook.xml','xl/_rels/workbook.xml.rels','xl/styles.xml','xl/worksheets/sheet1.xml'])assert.ok(parts.has(path));
 assert.ok(sheet.includes('<c r="D2" t="inlineStr"><is><t xml:space="preserve">+2348031234567'));
 assert.ok(sheet.includes('<c r="L2"><v>5000000</v></c>'));
 assert.ok(sheet.includes('=HYPERLINK(&quot;bad&quot;)'));
 assert.ok(sheet.includes('Estate, A &amp; B'));
 assert.ok(sheet.includes('&lt;signed&gt;'));
 assert.ok(!sheet.includes('<f>'));
 assert.ok(sheet.includes('autoFilter ref="A1:AF2"'));assert.ok(sheet.includes('state="frozen"'));
 assert.ok(unzip(buildLeadXlsx(leadExportTable([]))).get('xl/worksheets/sheet1.xml').includes('A1:AF1'));
});
