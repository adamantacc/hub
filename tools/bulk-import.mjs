#!/usr/bin/env node
// Bulk import: reads a folder of client files on this computer and makes one file for the hub.
// Nothing is sent anywhere. Free to run: needs only Node (already installed for the hub).
//
//   node tools/bulk-import.mjs "/path/to/folder"
//
// It looks at every file in the folder and its subfolders:
//   .xlsx  QuickBooks "Transaction List by Date"  → transactions (and people paid) per month
//   .xlsx  QuickBooks "Profit and Loss" by month  → turnover per month (the Total Income line)
//   .csv / .xlsx  Bright Manager time export by time ID → time entries (can hold many clients)
//   .xlsx  the old "Total Work time" workbook      → transactions, turnover, people paid per month, and time entries
// Other files are skipped and listed.
// Where two sources give a month, a QuickBooks report wins over the old workbook.
//
// Writes to "bulk-import-output" next to the folder you pointed at:
//   report.csv      one line per company: what was found, months, gaps — check this first
//   files.csv       one line per file: what it was read as, or why it was skipped
//   hub-import.json load this in the hub: Settings › Bulk import
//
// The company is taken from the name inside each file (a QuickBooks report's heading, the Client column in
// Bright Manager, Company Name in the workbook). If a file has no name, the file name is used, then the folder.
// Names that differ only by "Ltd", capitals, "&"/"and" or punctuation count as one company.

import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname, relative, extname } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const { readTransactionList, readBrightManager, parseCSV } = await import(join(here, '../public/modules/parsers.js'));

// ---------- .xlsx reader (zip + XML, no outside library) ----------
function unzip(buf, wanted) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a valid Excel file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = {};
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    if (wanted(name)) {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      out[name] = (method === 0 ? data : inflateRawSync(data)).toString('utf8');
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
const texts = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unxml(m[1])).join('');
const colIndex = (ref) => { let n = 0; for (const ch of ref.match(/^[A-Z]+/)[0]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

// Returns [{ name, rows }] for every sheet, in workbook order.
function readXlsx(path) {
  const files = unzip(readFileSync(path), (n) => n === 'xl/sharedStrings.xml' || n === 'xl/workbook.xml' || n === 'xl/_rels/workbook.xml.rels' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const shared = files['xl/sharedStrings.xml'] ? [...files['xl/sharedStrings.xml'].matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1])) : [];
  const rels = Object.fromEntries([...(files['xl/_rels/workbook.xml.rels'] || '').matchAll(/<Relationship\b[^>]*>/g)].map((m) => [
    (m[0].match(/\bId="([^"]+)"/) || [])[1], (m[0].match(/\bTarget="([^"]+)"/) || [])[1]]));
  let sheets = [...(files['xl/workbook.xml'] || '').matchAll(/<sheet\b[^>]*>/g)].map((m) => {
    const target = rels[(m[0].match(/\br:id="([^"]+)"/) || [])[1]] || '';
    return { name: unxml((m[0].match(/\bname="([^"]*)"/) || [])[1] || ''), file: 'xl/' + target.replace(/^\/?xl\//, '').replace(/^\//, '') };
  }).filter((x) => files[x.file]);
  if (!sheets.length) sheets = Object.keys(files).filter((n) => n.startsWith('xl/worksheets/')).sort().map((f) => ({ name: f, file: f }));
  if (!sheets.length) throw new Error('no sheet in this Excel file');
  return sheets.map((sh) => ({ name: sh.name, rows: readSheet(files[sh.file], shared) }));
}

// QuickBooks Online exports totals as formulas ("=B12+B13+B14") without saved results, so simple
// formulas are worked out here: + and - of cells and numbers, and SUM over a range.
function evaluate(rows, formulas) {
  const at = (ref) => { const m = ref.match(/^\$?([A-Z]+)\$?(\d+)$/); return m ? [Number(m[2]) - 1, colIndex(m[1])] : null; };
  const busy = new Set();
  const value = (ri, ci) => {
    const k = `${ri},${ci}`;
    if (formulas.has(k)) {
      if (busy.has(k)) return 0;
      busy.add(k);
      const v = calc(formulas.get(k));
      busy.delete(k); formulas.delete(k);
      (rows[ri] ||= [])[ci] = v;
      return v;
    }
    const v = rows[ri]?.[ci];
    return typeof v === 'number' ? v : Number(v) || 0;
  };
  const calc = (f) => {
    const expr = f.replace(/^=/, '').replace(/\s+/g, '');
    let total = 0;
    for (const m of expr.matchAll(/([+-]?)(SUM\(([^)]*)\)|\$?[A-Z]+\$?\d+|\d+(?:\.\d+)?)/gi)) {
      const sign = m[1] === '-' ? -1 : 1;
      let v = 0;
      if (m[3] !== undefined) {
        for (const part of m[3].split(',')) {
          const [a, b] = part.split(':').map(at);
          if (!a) { v += Number(part) || 0; continue; }
          const [r1, c1] = a, [r2, c2] = b || a;
          for (let i = Math.min(r1, r2); i <= Math.max(r1, r2); i++) for (let j = Math.min(c1, c2); j <= Math.max(c1, c2); j++) v += value(i, j);
        }
      } else if (/^\$?[A-Z]/i.test(m[2])) v = value(...at(m[2].toUpperCase()));
      else v = Number(m[2]);
      total += sign * v;
    }
    return Math.round(total * 100) / 100;
  };
  for (const k of [...formulas.keys()]) if (formulas.has(k)) value(...k.split(',').map(Number));
}

function readSheet(xml, shared) {
  const rows = [];
  const formulas = new Map();
  for (const rm of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const r = Number((rm[1].match(/\br="(\d+)"/) || [])[1]) - 1;
    const cells = [];
    for (const cm of rm[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1], inner = cm[2] || '';
      const ref = (attrs.match(/\br="([A-Z]+\d+)"/) || [])[1];
      const type = (attrs.match(/\bt="(\w+)"/) || [])[1];
      const raw = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      const v = raw === '' ? undefined : raw; // an empty <v></v> means no saved result
      let val = null;
      if (type === 's') val = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') val = texts(inner);
      else if (type === 'str' || type === 'b') val = v != null ? unxml(v) : '';
      else if (v != null) val = Number(v);
      const ci = ref ? colIndex(ref) : cells.length;
      const f = (inner.match(/<f>([\s\S]*?)<\/f>/) || [])[1];
      if (f && v == null && Number.isFinite(r)) formulas.set(`${r},${ci}`, unxml(f));
      cells[ci] = val;
    }
    rows[Number.isFinite(r) && r >= 0 ? r : rows.length] = cells;
  }
  if (formulas.size) evaluate(rows, formulas);
  return Array.from(rows, (r) => r || []);
}

// ---------- helpers ----------
const text = (v) => (v == null ? '' : String(v)).trim();
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const ym = (y, m) => `${y}-${String(m).padStart(2, '0')}`;
const excelMonth = (n) => { const d = new Date(Math.round((n - 25569) * 86400000)); return ym(d.getUTCFullYear(), d.getUTCMonth() + 1); };
function headerMonth(v) {
  const s = text(v).toLowerCase();
  let m = s.match(/^([a-z]{3})[a-z]*\.?[\s\-\/]+(\d{4}|\d{2})$/); // Jan 2025, January 2025, Jan-25
  if (m && MON.includes(m[1])) return ym(m[2].length === 2 ? '20' + m[2] : m[2], MON.indexOf(m[1]) + 1);
  m = s.match(/^(\d{1,2})[\/\-](\d{4})$/); // 01/2025
  if (m) return ym(m[2], m[1]);
  return null;
}
// A report period that is exactly one month: "April 1-30, 2024", "1-31 December, 2025", "September 2024", "01/04/2024 - 30/04/2024".
function periodMonth(p) {
  const s = text(p).toLowerCase().replace(/\s+/g, ' ');
  let m = s.match(/^([a-z]+) \d{1,2} ?[-–] ?\d{1,2},? (\d{4})$/) || s.match(/^\d{1,2} ?[-–] ?\d{1,2} ([a-z]+),? (\d{4})$/) || s.match(/^([a-z]+),? (\d{4})$/);
  if (m && MON.includes(m[1].slice(0, 3))) return ym(m[2], MON.indexOf(m[1].slice(0, 3)) + 1);
  m = s.match(/^\d{1,2}\/(\d{1,2})\/(\d{4}) ?[-–] ?\d{1,2}\/(\d{1,2})\/(\d{4})$/);
  if (m && m[1] === m[3] && m[2] === m[4]) return ym(m[2], m[1]);
  return null;
}
// Month from a file name like "04-2024 …", "2024-04 …", "03-25 …".
function fileMonth(name) {
  let m = name.match(/^(\d{4})[-_.](\d{1,2})\b/); if (m && +m[2] >= 1 && +m[2] <= 12) return ym(m[1], m[2]);
  m = name.match(/^(\d{1,2})[-_.](\d{4})\b/); if (m && +m[1] >= 1 && +m[1] <= 12) return ym(m[2], m[1]);
  m = name.match(/^(\d{1,2})[-_.](\d{2})\b/); if (m && +m[1] >= 1 && +m[1] <= 12) return ym('20' + m[2], m[1]);
  return null;
}
const money = (v) => {
  if (typeof v === 'number') return v;
  const s = text(v).replace(/[£,\s]/g, '');
  if (/^\(.*\)$/.test(s)) return -Number(s.slice(1, -1)) || 0;
  return s === '' || s === '-' ? null : (Number.isFinite(Number(s)) ? Number(s) : null);
};
const TITLE = /^(transaction list|profit and loss|profit & loss)/i;
const isPeriod = (s) => /\d{4}/.test(s) && (/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(s) || /\d{1,2}\/\d{1,2}\/\d{4}/.test(s));
// A QuickBooks report starts with the company and the title in some order; return the company line.
function reportCompany(rows) {
  for (const r of rows.slice(0, 4)) {
    const t = text(r.find((v) => text(v)) ?? '');
    if (t && !TITLE.test(t) && !isPeriod(t)) return t;
  }
  return '';
}
const cleanFolder = (s) => s.replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim();
// Company from a file name: "04-2024 FERRAMED LTD_Transaction List by Date (2).xlsx" → "FERRAMED LTD".
function nameFromFile(file) {
  let n = file.replace(/\.[a-z]+$/i, '').replace(/\+/g, ' ').replace(/&amp;/g, '&').replace(/\(\d+\)$/, '').trim();
  n = n.replace(/^\d{1,4}[-_.]\d{1,4}\s*/, '');
  n = n.replace(/[_\s]*(transaction list.*|profit (and|&) loss.*|total work time.*)$/i, '').replace(/^total (work )?time\s*/i, '');
  return n.trim();
}

// ---------- QuickBooks Profit and Loss ----------
const TURNOVER = [/^total (for )?income$/i, /^total (for )?turnover$/i, /^total (for )?revenue$/i, /^total (for )?sales$/i, /^turnover$/i, /^income total$/i];
function readProfitAndLoss(rows) {
  if (!rows.slice(0, 6).some((r) => r.slice(0, 3).some((v) => /profit (and|&) loss/i.test(text(v))))) return null;
  const company = reportCompany(rows);
  const label = (r) => text(r.find((v) => text(v) !== '') ?? '');
  let line = -1;
  for (const re of TURNOVER) { line = rows.findIndex((r) => re.test(label(r))); if (line >= 0) break; }
  const periodText = rows.slice(0, 6).map((r) => text(r.find((v) => text(v)) ?? '')).find(isPeriod) || '';
  const headRow = rows.findIndex((r) => r.filter((v) => headerMonth(v)).length >= 1);
  if (line < 0) {
    // No total line: QuickBooks leaves Income empty (or out) when there was none, and puts the amount on the
    // Income line itself when there is only one income account.
    const pm = periodMonth(periodText);
    const ii = rows.findIndex((r) => /^income$/i.test(label(r)));
    const own = ii >= 0 ? rows[ii].slice(1).map(money).filter((x) => x != null).pop() : null;
    const next = ii >= 0 ? rows.slice(ii + 1).map(label).find((t) => t) : '';
    const empty = ii < 0 || (own == null && /^(cost of sales|cost of goods sold|gross profit|expenses)$/i.test(next || ''));
    if (pm && (empty || own != null)) return { kind: 'pnl', company, months: [{ month: pm, turnover: own ?? 0 }], note: own == null ? 'no income in the period' : null };
    throw new Error('Profit and Loss without a Total Income line');
  }
  if (headRow >= 0) {
    const months = [];
    rows[headRow].forEach((h, i) => { const m = headerMonth(h); if (m) months.push({ month: m, turnover: money(rows[line][i]) ?? 0 }); });
    return { kind: 'pnl', company, months };
  }
  const total = rows[line].map(money).filter((x) => x != null).pop() ?? 0;
  const pm = periodMonth(periodText);
  if (pm) return { kind: 'pnl', company, months: [{ month: pm, turnover: total }] };
  return { kind: 'pnl_total', company, period_text: periodText, total };
}

// ---------- The old "Total Work time" workbook ----------
function readWorkbook(sheets) {
  const load = sheets.find((x) => /work ?load/i.test(x.name) && /annual/i.test(x.name));
  if (!load) return null;
  const info = sheets.find((x) => /^info$/i.test(x.name));
  const company = text(info?.rows.find((r) => /company name/i.test(text(r[0])))?.[1]);
  const hi = load.rows.findIndex((r) => r.some((v) => /transaction quantity/i.test(text(v))));
  if (hi < 0) throw new Error('Total Work time workbook without the transactions column');
  const head = load.rows[hi].map((v) => text(v).toLowerCase());
  const col = (re) => head.findIndex((v) => re.test(v));
  const cM = col(/^month$/), cT = col(/transaction quantity/), cTo = col(/^turnover$/), cE = col(/^employees$/), cS = col(/^subcontractors$/);
  const months = [];
  for (const r of load.rows.slice(hi + 1)) {
    if (typeof r[cM] !== 'number') continue;
    const tx = typeof r[cT] === 'number' ? r[cT] : null;
    const to = cTo >= 0 && typeof r[cTo] === 'number' ? r[cTo] : null;
    if (!tx && !to) continue; // the template is pre-filled with 0 for months not done yet
    const people = (typeof r[cE] === 'number' ? r[cE] : 0) + (typeof r[cS] === 'number' ? r[cS] : 0);
    months.push({ month: excelMonth(r[cM]), transactions: tx, turnover: to, people_paid: people || null });
  }
  // Time entries: the "Work Done" sheet is a Bright Manager export pasted in.
  const done = sheets.find((x) => x.rows.some((r) => text(r[0]).toLowerCase() === 'time id'));
  return { kind: 'workbook', company, months, timeRows: done?.rows };
}

// Newer QuickBooks exports can start in column B, call the date column "Transaction date" and store dates as
// Excel numbers. Bring them to the layout the hub's reader knows: column A first, "Date", dd/mm/yyyy.
function tidyReport(rows) {
  let lead = Infinity;
  for (const r of rows) { const i = r.findIndex((v) => text(v) !== ''); if (i >= 0) lead = Math.min(lead, i); }
  const out = rows.map((r) => Array.from(r.slice(lead === Infinity ? 0 : lead)));
  const hi = out.findIndex((r) => r.some((v) => /^(transaction )?date$/i.test(text(v))) && r.some((v) => /transaction type|^type$/i.test(text(v))));
  if (hi >= 0) {
    const di = out[hi].findIndex((v) => /^(transaction )?date$/i.test(text(v)));
    out[hi] = out[hi].map((v) => (/^transaction date$/i.test(text(v)) ? 'Date' : /^type$/i.test(text(v)) ? 'Transaction type' : v));
    if (di > 0) for (const r of out) r.unshift(...r.splice(di, 1)); // date column first
    for (const r of out.slice(hi + 1)) {
      if (typeof r[0] === 'number' && r[0] > 20000 && r[0] < 80000) {
        const d = new Date(Math.round((r[0] - 25569) * 86400000));
        r[0] = `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
      } else if (/^\d{4}-\d{2}-\d{2}/.test(text(r[0]))) { const [y, m, d] = text(r[0]).slice(0, 10).split('-'); r[0] = `${d}/${m}/${y}`; }
    }
  }
  // Put the title in column A of its row, as older exports have it.
  for (const r of out.slice(0, 6)) { const i = r.findIndex((v) => TITLE.test(text(v))); if (i > 0) { r[0] = r[i]; r[i] = null; } }
  return out;
}

// Rows of a sheet → CSV text, so the Bright Manager reader can be reused.
const toCSV = (rows) => rows.map((r) => Array.from(r, (v) => `"${text(v).replace(/"/g, '""')}"`).join(',')).join('\n');

// ---------- rules for sorting time into services (same defaults as the hub) ----------
function defaultRules() {
  try {
    const sql = readFileSync(join(here, '../migrations/0001_init.sql'), 'utf8');
    const part = sql.slice(sql.indexOf('INSERT INTO service_rules'));
    return [...part.split(';')[0].matchAll(/\((\d+),\s*'([^']*)',\s*'([^']*)'\)/g)].map((m) => ({ position: Number(m[1]), pattern: m[2], service: m[3] }));
  } catch { return []; }
}

// ---------- walk the folder ----------
const folder = process.argv[2] && resolve(process.argv[2]);
if (!folder || !statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
  console.log('Usage: node tools/bulk-import.mjs "/path/to/folder with client files"');
  process.exit(1);
}
const outDir = join(dirname(folder), 'bulk-import-output');
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) =>
  e.name.startsWith('.') || e.name.startsWith('~$') ? [] : e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]);

// Accents don't matter: "LUMIÉREX" = "Lumierex".
const key0 = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&amp;/g, '&').replace(/&/g, ' and ').replace(/\(.*?\)/g, ' ')
  .replace(/[^a-z0-9]+/g, ' ').replace(/\b(ltd|limited|llp|plc|uk|the)\b/g, '').replace(/\s+/g, '');

// tools/company-names.csv: "Name in files","Use as" — typos and other names for the same company.
// Edit it and run the script again. Lines starting with # are ignored.
const aliases = new Map();
try {
  for (const row of parseCSV(readFileSync(join(here, 'company-names.csv'), 'utf8')).slice(1)) {
    if (!row[0] || row[0].trim().startsWith('#') || !row[1]?.trim()) continue;
    aliases.set(key0(row[0]), row[1].trim());
  }
} catch { /* no file: no renames */ }
const canonical = (name) => aliases.get(key0(name)) || name;
const key = (s) => key0(canonical(s));
const companies = new Map();
const company = (raw) => {
  const name = canonical(raw);
  const k = key(name);
  if (!companies.has(k)) companies.set(k, { names: new Map(), months: {}, src: {}, entries: new Map(), files: [], pnlTotals: [], clashes: [] });
  const c = companies.get(k);
  c.names.set(name, (c.names.get(name) || 0) + 1);
  return c;
};
// rank: a QuickBooks report (2) beats the old workbook (1). Same rank: keep the higher number and note the clash.
function put(c, month, field, value, rank, file) {
  if (value == null) return;
  const cur = (c.months[month] ||= {});
  const s = ((c.src[month] ||= {})[field] ||= { rank: 0 });
  if (cur[field] == null || rank > s.rank) { cur[field] = value; Object.assign(s, { rank, file }); return; }
  if (rank < s.rank || cur[field] === value) return;
  c.clashes.push(`${month} ${field}: ${cur[field]} or ${value}`);
  if (field === 'transactions' ? value > cur[field] : false) { cur[field] = value; s.file = file; }
}
function addEntries(c, entries) {
  let n = 0;
  for (const e of entries) {
    const { guessed, ...rest } = e;
    // The same work can appear in a Bright Manager export and in the old workbook under different IDs.
    const k = `${e.date}|${e.staff}|${Math.round(e.minutes)}|${text(e.description).toLowerCase()}`;
    if (!c.entries.has(k)) { c.entries.set(k, rest); n++; }
  }
  return n;
}
const fileLog = [];
const rules = defaultRules();
const pick = (...names) => names.map(text).find((n) => n && !TITLE.test(n)) || '';

const all = walk(folder);
console.log(`Reading ${all.length} files in ${folder} …`);
for (const path of all) {
  const rel = relative(folder, path);
  const ext = extname(path).toLowerCase();
  const parts = rel.split(/[\\/]/);
  const file = parts[parts.length - 1];
  const folderName = parts.length > 1 ? cleanFolder(parts[parts.length - 2].match(/^\d{4}/) && parts.length > 2 ? parts[parts.length - 3] : parts[parts.length - 2]) : '';
  const fallback = () => pick(nameFromFile(file), folderName);
  try {
    // Bright Manager export (.csv, or the same saved as .xlsx): split by the Client column.
    const timeExport = (rows, label) => {
      const hd = rows[0].map((h) => text(h).toLowerCase());
      const ci = hd.indexOf('client') >= 0 ? hd.indexOf('client') : hd.indexOf('client name');
      const by = {};
      for (const r of rows.slice(1)) (by[text(r[ci]) || fallback()] ||= []).push(r);
      let n = 0;
      for (const [name, rs] of Object.entries(by)) {
        if (!name || !rs.some((r) => text(r[0]))) continue;
        const parsed = readBrightManager(toCSV([rows[0], ...rs]), rules);
        const c = company(name); n += addEntries(c, parsed.entries); c.files.push(rel);
      }
      fileLog.push([rel, label, `${n} time entries, ${Object.keys(by).filter(Boolean).length} clients`]);
    };
    if (ext === '.csv') {
      const t = readFileSync(path, 'utf8');
      const head = (parseCSV(t.split(/\r?\n/, 1)[0])[0] || []).map((h) => h.trim().toLowerCase());
      if (!head.includes('time id') && !head.includes('time logged')) { fileLog.push([rel, 'skipped', 'CSV that isn’t a Bright Manager time export']); continue; }
      timeExport(parseCSV(t), 'Bright Manager');
    } else if (ext === '.xlsx') {
      const sheets = readXlsx(path);
      const rows = tidyReport(sheets[0].rows);
      const wb = readWorkbook(sheets);
      if (wb && !wb.months.length && !(wb.timeRows?.length > 1) && !wb.company) { fileLog.push([rel, 'skipped', 'Empty Total Work time template']); continue; }
      if (wb) {
        const name = pick(wb.company, fallback());
        const c = company(name);
        for (const m of wb.months) {
          put(c, m.month, 'transactions', m.transactions, 1, rel);
          put(c, m.month, 'turnover', m.turnover != null ? Math.round(m.turnover * 100) / 100 : null, 1, rel);
          put(c, m.month, 'people_paid', m.people_paid, 1, rel);
        }
        let n = 0;
        if (wb.timeRows && wb.timeRows.length > 1) {
          try { n = addEntries(c, readBrightManager(toCSV(wb.timeRows), rules).entries); } catch { /* empty Work Done sheet */ }
        }
        c.files.push(rel);
        fileLog.push([rel, 'Total Work time workbook', `${name}: ${wb.months.length} months${wb.months.length ? ` (${wb.months[0].month} – ${wb.months[wb.months.length - 1].month})` : ''}, ${n} time entries`]);
        continue;
      }
      const h0 = (sheets[0].rows[0] || []).map((v) => text(v).toLowerCase());
      if (h0[0] === 'time id' || h0.includes('time logged')) { timeExport(sheets[0].rows, 'Bright Manager (.xlsx)'); continue; }
      const title = rows.slice(0, 6).map((r) => r.slice(0, 3).map(text).join(' ')).join(' ');
      if (/transaction list/i.test(title)) {
        let p;
        try { p = readTransactionList(rows); }
        catch (e) {
          // An empty month: QuickBooks prints the headings and no rows. That month had 0 transactions.
          const pm = periodMonth(rows.slice(0, 6).map((r) => text(r.find((v) => text(v)) ?? '')).find(isPeriod)) || fileMonth(file);
          const hasRows = rows.some((r) => /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(text(r[0])) || /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(text(r[1])));
          if (!hasRows && pm) p = { months: [{ month: pm, transactions: 0, people_paid: 0 }], transactions: 0 };
          else throw e;
        }
        const name = pick(reportCompany(rows), fallback());
        const c = company(name);
        for (const m of p.months) { put(c, m.month, 'transactions', m.transactions, 2, rel); put(c, m.month, 'people_paid', m.people_paid, 2, rel); }
        c.files.push(rel);
        fileLog.push([rel, 'QuickBooks transactions', `${name}: ${p.months[0].month}${p.months.length > 1 ? ' – ' + p.months[p.months.length - 1].month : ''}, ${p.transactions} transactions`]);
        continue;
      }
      const p = readProfitAndLoss(rows);
      if (!p) { fileLog.push([rel, 'skipped', 'Excel file that isn’t a Transaction List, Profit and Loss, Total Work time or Bright Manager export']); continue; }
      const name = pick(p.company, fallback());
      const c = company(name);
      c.files.push(rel);
      if (p.kind === 'pnl_total') {
        c.pnlTotals.push(`${p.period_text || 'period'}: £${Math.round(p.total ?? 0)}`);
        fileLog.push([rel, 'Profit and Loss (longer period)', `${name}: ${p.period_text} — more than one month in one total, so only reported`]);
      } else {
        for (const m of p.months) put(c, m.month, 'turnover', Math.round(m.turnover * 100) / 100, 2, rel);
        fileLog.push([rel, 'Profit and Loss', `${name}: ${p.months[0]?.month}${p.months.length > 1 ? ' – ' + p.months[p.months.length - 1].month : ''}${p.note ? ' (' + p.note + ')' : ''}`]);
      }
    } else {
      fileLog.push([rel, 'skipped', `${ext || 'no extension'} file`]);
    }
  } catch (e) {
    fileLog.push([rel, 'could not read', e.message]);
  }
}

// ---------- write the output ----------
mkdirSync(outDir, { recursive: true });
const csvLine = (a) => a.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',');
const out = [];
const report = [['Company', 'Other names in files', 'Transactions: months', 'Transactions: from', 'Transactions: to', 'Months with no transactions figure inside that range', 'Turnover: months', 'Time entries', 'Time: from', 'Time: to', 'P&L totals for longer periods (not loaded)', 'Different figures for the same month', 'Files']];
for (const c of companies.values()) {
  const names = [...c.names.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
  const months = Object.keys(c.months).sort();
  const txm = months.filter((m) => c.months[m].transactions != null);
  const tom = months.filter((m) => c.months[m].turnover != null);
  const gaps = [];
  for (let m = txm[0]; m && m < txm[txm.length - 1]; ) {
    const [y, mo] = m.split('-').map(Number); m = mo === 12 ? ym(y + 1, 1) : ym(y, mo + 1);
    if (c.months[m]?.transactions == null && m < txm[txm.length - 1]) gaps.push(m);
  }
  const entries = [...c.entries.values()].sort((a, b) => a.date.localeCompare(b.date));
  report.push([names[0], names.slice(1).join('; '), txm.length, txm[0], txm[txm.length - 1], gaps.join(' '), tom.length,
    entries.length, entries[0]?.date, entries[entries.length - 1]?.date, [...new Set(c.pnlTotals)].join('; '), c.clashes.slice(0, 12).join('; ') + (c.clashes.length > 12 ? ` and ${c.clashes.length - 12} more` : ''), c.files.length]);
  out.push({ name: names[0], other_names: names.slice(1), months: c.months, time_entries: entries });
}
report.splice(1, report.length, ...report.slice(1).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
out.sort((a, b) => a.name.localeCompare(b.name));
writeFileSync(join(outDir, 'report.csv'), '﻿' + report.map(csvLine).join('\n'));
writeFileSync(join(outDir, 'files.csv'), '﻿' + [['File', 'Read as', 'Details'], ...fileLog].map(csvLine).join('\n'));
writeFileSync(join(outDir, 'hub-import.json'), JSON.stringify({ kind: 'adamant-hub-bulk', version: 1, made_at: new Date().toISOString(), companies: out }));

const count = (t) => fileLog.filter((f) => f[1] === t).length;
console.log(`
Companies found: ${out.length}
Files read: ${count('QuickBooks transactions')} transaction lists, ${count('Profit and Loss')} P&L, ${count('Total Work time workbook')} Total Work time, ${count('Bright Manager') + count('Bright Manager (.xlsx)')} Bright Manager
Only reported: ${count('Profit and Loss (longer period)')} P&L for longer periods
Skipped: ${count('skipped')}   Could not read: ${count('could not read')}

Saved in ${outDir}:
  report.csv       check the companies and months first
  files.csv        every file and how it was read
  hub-import.json  then load this in the hub: Settings › Bulk import`);
