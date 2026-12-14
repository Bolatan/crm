// A tiny dependency-free PDF writer for one-page documents (receipts). Text is Helvetica,
// ASCII only: anything else is replaced with "?" so the file offsets stay exact.
import { formatNaira } from './salesFinance.js';

const escape = (text) => String(text).replace(/[^\x20-\x7E]/g, '?').replace(/([\\()])/g, '\\$1');

/** lines: [{ text, size, bold, gap }] or [{ cols: [{ x, text, bold }], size }] laid out top to bottom. */
export function buildSimplePdf(lines) {
  const content = [];
  let y = 800;
  for (const line of lines) {
    const size = line.size ?? 11;
    y -= line.gap ?? size + 6;
    if (y < 40) break;
    const cols = line.cols ?? (line.text === undefined ? [] : [{ x: 50, text: line.text, bold: line.bold }]);
    for (const col of cols) content.push(`BT /${col.bold ?? line.bold ? 'F2' : 'F1'} ${size} Tf ${col.x} ${y} Td (${escape(col.text)}) Tj ET`);
  }
  const stream = content.join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

const day = (value) => new Date(value).toISOString().slice(0, 10);

export function renderReceiptPdf({ company = process.env.COMPANY_NAME || 'OiK', receipt, sale }) {
  const rows = [
    { text: company, size: 12, bold: true },
    { text: 'PAYMENT RECEIPT', size: 22, bold: true, gap: 34 },
    { cols: [{ x: 50, text: 'Receipt number', bold: true }, { x: 200, text: receipt.receiptNumber }], gap: 30 },
    { cols: [{ x: 50, text: 'Date received', bold: true }, { x: 200, text: day(receipt.receivedAt) }] },
    { cols: [{ x: 50, text: 'Received from', bold: true }, { x: 200, text: sale.customerName }] },
    { cols: [{ x: 50, text: 'Sale', bold: true }, { x: 200, text: sale.saleNumber }] },
    { cols: [{ x: 50, text: 'Property', bold: true }, { x: 200, text: sale.unitLabel }] },
    { cols: [{ x: 50, text: 'Payment method', bold: true }, { x: 200, text: String(receipt.method).replace('_', ' ') }] },
    { cols: [{ x: 50, text: 'Reference', bold: true }, { x: 200, text: receipt.reference }] },
    { cols: [{ x: 50, text: 'Amount received', bold: true }, { x: 200, text: formatNaira(receipt.amountMinor), bold: true }], size: 14, gap: 28 },
    { text: 'Applied to', bold: true, gap: 30 },
  ];
  const shown = receipt.allocations.slice(0, 25);
  for (const a of shown) rows.push({ cols: [{ x: 60, text: a.label }, { x: 380, text: formatNaira(a.amountMinor) }] });
  if (receipt.allocations.length > shown.length) rows.push({ text: `...and ${receipt.allocations.length - shown.length} more installments`, gap: 16 });
  rows.push({ cols: [{ x: 50, text: 'Balance remaining', bold: true }, { x: 200, text: formatNaira(receipt.balanceAfterMinor), bold: true }], gap: 30 });
  rows.push({ text: 'This receipt was generated electronically and is valid without a signature.', size: 9, gap: 40 });
  return buildSimplePdf(rows);
}
\n
export function renderCreditNotePdf({company=process.env.COMPANY_NAME||'OiK Investments',creditNote,sale,payment}){
 const rows=[
  {text:company,size:12,bold:true},
  {text:'CREDIT NOTE',size:22,bold:true,gap:34},
  {cols:[{x:50,text:'Credit note number',bold:true},{x:220,text:creditNote.creditNoteNumber}]},
  {cols:[{x:50,text:'Issue date',bold:true},{x:220,text:new Date(creditNote.issuedAt).toISOString().slice(0,10)}]},
  {cols:[{x:50,text:'Customer',bold:true},{x:220,text:sale.customerName}]},
  {cols:[{x:50,text:'Sale reference',bold:true},{x:220,text:sale.saleNumber}]},
  {cols:[{x:50,text:'Original receipt',bold:true},{x:220,text:payment.receiptNumber}]},
  {cols:[{x:50,text:'Refund reference',bold:true},{x:220,text:creditNote.refundReference}]},
  {cols:[{x:50,text:'Credit amount',bold:true},{x:220,text:formatNaira(creditNote.amountMinor),bold:true}],size:14,gap:30},
  {text:'Reason',bold:true,gap:30},
  {text:creditNote.reason,size:10},
  {text:'This credit note records an approved refund against the original customer receipt.',size:9,gap:40},
 ];
 return buildSimplePdf(rows);
}
