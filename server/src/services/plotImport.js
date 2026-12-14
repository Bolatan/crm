// Bulk plot upload (US-PRP-01): parse a CSV of plot number, size and price, reporting problems row by row.
import { nairaToKobo } from './salesFinance.js';

export const ASSET_TYPES = ['plot', 'house', 'flat', 'commercial'];

/** Minimal RFC 4180 parser: quoted fields, escaped quotes and CRLF. Returns every row, blank ones included. */
export function parseCsv(input) {
  const text = String(input).replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// Headers are matched loosely after lower-casing and dropping punctuation, so "Plot No.",
// "Size (sqm)" and "Price (NGN)" all work.
const HEADERS = {
  plot: /^(plot|unit)(number|no|id|ref|reference)?$/,
  size: /^(size|area|sqm)/,
  price: /^(price|amount)/,
  type: /^(type|assettype)$/,
};
const normalise = (cell) => cell.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Row numbers are spreadsheet rows: the header is row 1, so the first plot is row 2. */
export function parsePlotCsv(text, { maxRows = 5000 } = {}) {
  const rows = parseCsv(text);
  const header = (rows[0] ?? []).map(normalise);
  const col = Object.fromEntries(Object.entries(HEADERS).map(([key, pattern]) => [key, header.findIndex((h) => pattern.test(h))]));
  if (col.plot < 0 || col.price < 0) {
    return { valid: [], errors: [{ row: 1, error: 'The first row must name a plot number column and a price column' }], total: 0 };
  }
  const valid = [];
  const errors = [];
  const seen = new Set();
  let total = 0;
  for (let i = 1; i < rows.length; i += 1) {
    const cells = rows[i].map((c) => c.trim());
    if (cells.every((c) => c === '')) continue;
    total += 1;
    const row = i + 1;
    if (total > maxRows) { errors.push({ row, error: `Only ${maxRows} plots can be imported at a time` }); break; }
    const plotNumber = cells[col.plot] ?? '';
    const priceMinor = nairaToKobo(cells[col.price] ?? '');
    const sizeText = col.size >= 0 ? (cells[col.size] ?? '').replace(/,/g, '') : '';
    const areaSqm = sizeText === '' ? undefined : Number(sizeText);
    const assetType = ((col.type >= 0 ? cells[col.type] : '') || 'plot').toLowerCase();
    const problem =
      !plotNumber ? 'Plot number is missing'
      : plotNumber.length > 80 ? 'Plot number is longer than 80 characters'
      : seen.has(plotNumber.toLowerCase()) ? `Plot ${plotNumber} appears more than once in the file`
      : !priceMinor ? 'Price must be a positive amount in naira, for example 5000000 or 5,000,000.50'
      : areaSqm !== undefined && !(Number.isFinite(areaSqm) && areaSqm > 0 && areaSqm <= 1000000) ? 'Size must be a positive number'
      : !ASSET_TYPES.includes(assetType) ? `Type must be one of ${ASSET_TYPES.join(', ')}`
      : null;
    if (problem) { errors.push({ row, error: problem }); continue; }
    seen.add(plotNumber.toLowerCase());
    valid.push({ row, plotNumber, priceMinor, areaSqm, assetType });
  }
  return { valid, errors, total };
}
