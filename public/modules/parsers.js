// Reading exported files. Pure functions (no page code), so they can be tested.

// ---- CSV (Bright Manager) ----------------------------------------------------
/** Parses CSV text, including quoted fields with commas and line breaks. */
export function parseCSV(text) {
  const rows = [];
  let row = [], field = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') (field += '"', i++);
        else q = false;
      } else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') (row.push(field), field = '');
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) (row.push(field), rows.push(row));
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

/** dd/mm/yyyy → yyyy-mm-dd */
export const ukDate = (s) => {
  const m = String(s || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
};

// Letters of any alphabet count (descriptions are often in Russian); accents are ignored ("ё" = "е", "é" = "e").
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Sort a time entry into a service using the rules (first match wins). */
export function classify(text, rules) {
  const t = ' ' + norm(text) + ' ';
  for (const r of rules) {
    const words = String(r.pattern).split(',').map((w) => norm(w)).filter(Boolean);
    if (words.some((w) => t.includes(' ' + w) )) return r.service;
  }
  return null;
}

/**
 * Bright Manager time → entries. Two exports work:
 *  - "WIP export by time ID": Time ID, Client, Staff, Date, Minutes, Short Description …
 *  - "Timelogs": Client Name, Staff Name, Task Name, Short Description, Service, Time Logged ("1:05hrs"),
 *    Start Date, Start Time, End Time … (no Time ID, so one is made from client, staff, date and times).
 * The Service column is used when it's filled in; otherwise the rules sort the entry by its words.
 * Full Description and Note are used only to help sorting and are never returned.
 */
export function readBrightManager(text, rules) {
  const rows = parseCSV(text);
  if (!rows.length) throw new Error('The file is empty');
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names) => names.map((n) => head.indexOf(n)).find((i) => i >= 0) ?? -1;
  const timelogs = head.includes('time logged');
  const need = timelogs ? [['client name'], ['staff name'], ['start date'], ['time logged']] : [['time id'], ['client'], ['staff'], ['date'], ['minutes'], ['short description']];
  const missing = need.filter((n) => col(...n) < 0).map((n) => n[0]);
  if (missing.length) throw new Error(`This doesn’t look like a Bright Manager time export (missing: ${missing.join(', ')})`);
  const at = (r, ...names) => { const i = col(...names); return i >= 0 ? (r[i] || '').trim() : ''; };
  const services = [...new Set(rules.map((x) => x.service))];
  // Bright Manager's own service names → the hub's services.
  const fromService = (sv) => {
    if (!sv) return null;
    const exact = services.find((x) => x.toLowerCase() === sv.toLowerCase());
    if (exact) return exact;
    if (/enrol|pension|paye/i.test(sv)) return services.find((x) => /payroll/i.test(x)) || null;
    return classify(sv, rules);
  };
  const entries = [];
  const clients = new Set();
  for (const r of rows.slice(1)) {
    const client = at(r, 'client', 'client name');
    const date = ukDate(at(r, 'date', 'start date'));
    if (!date || !client) continue;
    const staff = at(r, 'staff', 'staff name').replace(/\s*\(deactivated\)\s*$/i, '').trim();
    let minutes, timeId;
    if (timelogs) {
      const m = at(r, 'time logged').match(/(\d+):(\d+)/);
      minutes = m ? Number(m[1]) * 60 + Number(m[2]) : 0;
      timeId = 'bm-' + hash([client, staff, date, at(r, 'start time'), at(r, 'end time'), minutes].join('|'));
    } else {
      if (!at(r, 'time id')) continue;
      minutes = Number(at(r, 'minutes')) || 0;
      timeId = at(r, 'time id');
    }
    if (!minutes) continue;
    const task = /^n\/?a$/i.test(at(r, 'task name')) ? '' : at(r, 'task name');
    const short = at(r, 'short description') || task;
    const extra = [at(r, 'full description'), at(r, 'note')].filter(Boolean).join(' ');
    // Bright Manager's Service first, then the words; "Untitled Recording" and similar say nothing, so the
    // full description and note can help.
    let service = fromService(at(r, 'service')) || classify(`${task} ${short}`, rules);
    let guessed = false;
    if (!service && extra) { service = classify(extra, rules); guessed = !!service; }
    if (!service && /^call$/i.test(at(r, 'time type'))) service = services.find((x) => /consult/i.test(x)) || null;
    clients.add(client);
    const rate = Number(at(r, 'hourly rate'));
    entries.push({
      time_id: timeId,
      staff,
      date,
      minutes,
      rate: rate > 0 ? rate : null,
      description: (!task || short.toLowerCase().startsWith(task.toLowerCase()) ? short : `${task}: ${short}`).slice(0, 300),
      service: service || 'Unsorted',
      guessed,
      time_type: at(r, 'time type'),
    });
  }
  if (!entries.length) throw new Error('No time entries found in the file');
  const dates = entries.map((e) => e.date).sort();
  // A timelogs export is the full record for its period, so it replaces what the hub has for those dates.
  return { kind: 'time', format: timelogs ? 'timelogs' : 'wip', clients: [...clients], entries, period_from: dates[0], period_to: dates[dates.length - 1] };
}

/** Short stable text hash, for making an ID where the export has none. */
function hash(str) {
  let h1 = 5381, h2 = 52711;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = (h1 * 33) ^ c; h2 = (h2 * 33) ^ c; }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}

// ---- QuickBooks "Transaction List by Date" (rows from the sheet) -----------
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/**
 * rows: array of arrays (cell values as text/numbers) from the first sheet.
 * Layout: company name, report title, period, blank, header row, transactions…, TOTAL.
 */
export function readTransactionList(rows) {
  const text = (v) => (v == null ? '' : String(v)).trim();
  const titleRow = rows.findIndex((r) => /transaction list/i.test(text(r[0])));
  const headRow = rows.findIndex((r) => text(r[0]).toLowerCase() === 'date' && r.some((v) => /transaction type/i.test(text(v))));
  if (titleRow < 0 || headRow < 0) throw new Error('This doesn’t look like a QuickBooks “Transaction List by Date” export');
  const company = text(rows[0][0]);
  const periodText = text(rows[titleRow + 1]?.[0]);
  const head = rows[headRow].map((v) => text(v).toLowerCase());
  const iName = head.indexOf('name'), iMemo = head.indexOf('memo'), iType = head.indexOf('transaction type');
  const tx = [];
  for (const r of rows.slice(headRow + 1)) {
    const first = text(r[0]);
    if (!first) continue;
    if (/^total/i.test(first)) break;
    if (!ukDate(first)) continue; // the timestamp line at the bottom, etc.
    tx.push({ date: ukDate(first), type: text(r[iType]), name: text(r[iName]), memo: text(r[iMemo]) });
  }
  if (!tx.length) throw new Error('No transactions found in the file');
  // Split by month: transactions and people paid (wages and subcontractors) per month.
  const byMonth = {};
  for (const t of tx) {
    const m = (byMonth[t.date.slice(0, 7)] ||= { month: t.date.slice(0, 7), transactions: 0, paid: new Set() });
    m.transactions++;
    if (t.type === 'Expense' && /wage|subcontr/i.test(t.memo) && t.name) m.paid.add(t.name.toLowerCase());
  }
  // Every month from the first to the last transaction; a month with none counts as 0.
  const keys = Object.keys(byMonth).sort();
  const months = [];
  for (let m = keys[0]; m <= keys[keys.length - 1]; m = nextMonth(m)) {
    const v = byMonth[m];
    months.push({ month: m, transactions: v ? v.transactions : 0, people_paid: v ? v.paid.size : 0 });
  }
  // A one-month report ("January 2026") with no transactions in some month is still that month.
  const pm = periodText.toLowerCase().match(/^([a-z]+)\s+(\d{4})$/);
  const named = pm && MONTHS.includes(pm[1]) ? `${pm[2]}-${String(MONTHS.indexOf(pm[1]) + 1).padStart(2, '0')}` : null;
  return {
    kind: 'transactions',
    clients: company ? [company] : [],
    period_text: periodText,
    months,
    month: months.length === 1 ? months[0].month : null,
    named_month: named,
    transactions: tx.length,
    people_paid: months.length === 1 ? months[0].people_paid : null,
    by_type: tx.reduce((o, t) => ((o[t.type || '—'] = (o[t.type || '—'] || 0) + 1), o), {}),
  };
}

function nextMonth(m) {
  const [y, mo] = m.split('-').map(Number);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
}

// ---- QuickBooks "Profit and Loss" (rows from the sheet) → turnover per month ----
const MON3 = MONTHS.map((m) => m.slice(0, 3));
const ym = (y, m) => `${y}-${String(m).padStart(2, '0')}`;
/** "Jan 2025", "January 2025", "Jan-25", "01/2025" → "2025-01" */
function columnMonth(v) {
  const s = String(v ?? '').trim().toLowerCase();
  let m = s.match(/^([a-z]{3})[a-z]*\.?[\s\-\/]+(\d{4}|\d{2})$/);
  if (m && MON3.includes(m[1])) return ym(m[2].length === 2 ? '20' + m[2] : m[2], MON3.indexOf(m[1]) + 1);
  m = s.match(/^(\d{1,2})[\/\-](\d{4})$/);
  return m ? ym(m[2], m[1]) : null;
}
/** A period that is exactly one month: "May 1-31, 2025", "1-31 May, 2025", "May 2025". */
function oneMonth(p) {
  const s = String(p ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  const m = s.match(/^([a-z]+) \d{1,2} ?[-–] ?\d{1,2},? (\d{4})$/) || s.match(/^\d{1,2} ?[-–] ?\d{1,2} ([a-z]+),? (\d{4})$/) || s.match(/^([a-z]+),? (\d{4})$/);
  return m && MON3.includes(m[1].slice(0, 3)) ? ym(m[2], MON3.indexOf(m[1].slice(0, 3)) + 1) : null;
}
const amount = (v) => {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').replace(/[£,\s]/g, '');
  if (/^\(.*\)$/.test(s)) return -Number(s.slice(1, -1)) || 0;
  return s === '' || s === '-' || !Number.isFinite(Number(s)) ? null : Number(s);
};

/**
 * Turnover = the Total Income line. Best exported with a column per month (Display columns by › Months);
 * a report for exactly one month works too. Returns { kind: 'turnover', clients, months: [{ month, turnover }] }.
 */
export function readProfitAndLoss(rows) {
  const text = (v) => (v == null ? '' : String(v)).trim();
  const first = (r) => text(r.find((v) => text(v) !== '') ?? '');
  if (!rows.slice(0, 6).some((r) => /profit (and|&) loss/i.test(first(r)))) throw new Error('This doesn’t look like a QuickBooks “Profit and Loss” report');
  const top = rows.slice(0, 5).map(first).filter(Boolean);
  const company = top.find((t) => !/profit (and|&) loss/i.test(t) && !/\d{4}/.test(t)) || '';
  const periodText = top.find((t) => /\d{4}/.test(t)) || '';
  const line = [/^total (for )?income$/i, /^total (for )?turnover$/i, /^total (for )?revenue$/i, /^total (for )?sales$/i]
    .map((re) => rows.findIndex((r) => re.test(first(r)))).find((i) => i >= 0) ?? -1;
  const incomeRow = rows.findIndex((r) => /^income$/i.test(first(r)));
  const headRow = rows.findIndex((r) => r.some((v) => columnMonth(v)));
  const months = [];
  if (headRow >= 0) {
    rows[headRow].forEach((h, i) => {
      const m = columnMonth(h);
      if (!m) return;
      const v = line >= 0 ? amount(rows[line][i]) : incomeRow >= 0 ? amount(rows[incomeRow][i]) : null;
      months.push({ month: m, turnover: Math.round((v ?? 0) * 100) / 100 });
    });
  } else {
    const m = oneMonth(periodText);
    if (!m) throw new Error('This Profit and Loss has one total for a longer period. Export it with a column per month (Display columns by › Months).');
    const r = line >= 0 ? rows[line] : incomeRow >= 0 ? rows[incomeRow] : [];
    const v = r.slice(1).map(amount).filter((x) => x != null).pop();
    months.push({ month: m, turnover: Math.round((v ?? 0) * 100) / 100 });
  }
  // In a report over many months, zeros before the first and after the last income usually mean the books
  // weren't kept yet (or aren't done yet), not "no turnover": leave those months empty.
  if (months.length > 1) {
    const firstIn = months.findIndex((m) => m.turnover !== 0);
    const lastIn = months.length - 1 - [...months].reverse().findIndex((m) => m.turnover !== 0);
    months.splice(0, months.length, ...(firstIn < 0 ? [] : months.slice(firstIn, lastIn + 1)));
  }
  if (!months.length) throw new Error('No income in this Profit and Loss');
  return { kind: 'turnover', clients: company ? [company] : [], months };
}

// ---- QuickBooks audit log (CSV: Date Changed, User, Event) → time worked in QuickBooks ----
const MONTH3 = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export const AUDIT_GAP = 15;   // minutes without an action that end a work session
export const AUDIT_EXTRA = 2;  // minutes added to every session (one action still takes time)

/**
 * Reads the audit log. Dates have no year ("7 Dec, 8:45 pm"); the log runs newest first, so the year is
 * worked out going down the list, starting from today's year. Returns every action with its time and user.
 */
export function readAuditLog(text, today = new Date()) {
  const rows = parseCSV(text);
  if (!rows.length) throw new Error('The file is empty');
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const iD = head.indexOf('date changed'), iU = head.indexOf('user'), iE = head.indexOf('event');
  if (iD < 0 || iU < 0) throw new Error('This doesn’t look like a QuickBooks audit log (missing Date Changed or User)');
  let year = today.getFullYear(), prev = null;
  const nowKey = (today.getMonth() + 1) * 100 + today.getDate();
  const actions = [];
  for (const r of rows.slice(1)) {
    const m = String(r[iD] || '').match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?(?:\s+(\d{4}))?,?\s+(\d{1,2}):(\d{2})\s*(am|pm)?/i);
    if (!m) continue;
    const day = Number(m[1]), mon = MONTH3.indexOf(m[2].toLowerCase()) + 1;
    if (!mon) continue;
    const key = mon * 100 + day;
    if (m[3]) year = Number(m[3]);
    else if (prev == null ? key > nowKey : key > prev) year--;
    prev = key;
    let hh = Number(m[4]) % 12; if ((m[6] || '').toLowerCase() === 'pm') hh += 12; if (!m[6]) hh = Number(m[4]);
    actions.push({ t: new Date(year, mon - 1, day, hh, Number(m[5])).getTime(), user: String(r[iU] || '').trim(), event: String(r[iE] || '').trim() });
  }
  if (!actions.length) throw new Error('No actions found in this audit log');
  actions.sort((a, b) => a.t - b.t);
  const mk = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  return { kind: 'audit', actions, users: [...new Set(actions.map((a) => a.user))], from: mk(actions[0].t), to: mk(actions[actions.length - 1].t) };
}

/** What kind of work a QuickBooks action is. null = says nothing about the work (signing in, report settings). */
export function auditService(event) {
  const e = String(event || '').toLowerCase();
  if (/signed (in|out)|memori[sz]ed report|report favourites|preferences|company settings|^viewed/.test(e)) return null;
  if (/\bvat\b|tax return|mtd|filed/.test(e)) return 'VAT';
  if (/\bcis\b|subcontractor/.test(e)) return 'CIS';
  if (/payroll|paycheque|payslip|pension|wage|salary|journal entry no\.? .*\d{4}-\d{2}/.test(e)) return 'Payroll';
  if (/year.?end|closing date|closed books|depreciation|accrual|prepayment/.test(e)) return 'Accounts';
  if (/expense|bill|payment|deposit|transfer|sales receipt|invoice|upload|attachment|bank|matched|categori|receipt|credit card|imported|csv|reconcil|exchange rate|journal|supplier|customer|refund|cheque|account|rule|product|item/.test(e)) return 'Bookkeeping';
  return 'Other';
}

/** Sessions per staff member, month and service. staff: names to count (everyone else is left out). */
export function auditTime(actions, staff) {
  const keep = new Set(staff);
  const by = {};
  for (const a of actions) if (keep.has(a.user)) (by[a.user] ||= []).push(a);
  const out = {};
  for (const [user, acts] of Object.entries(by)) {
    let start = acts[0].t, last = acts[0].t, kinds = {};
    const close = () => {
      const d = new Date(start);
      const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      // The session's service: what most of its actions were; a session of only sign-ins is "Other".
      const service = Object.entries(kinds).sort((a, b) => b[1] - a[1])[0]?.[0] || 'Other';
      const o = (out[`${month}|${user}|${service}`] ||= { month, staff: user, service, minutes: 0, sessions: 0 });
      o.minutes += (last - start) / 60000 + AUDIT_EXTRA; o.sessions++;
    };
    acts.forEach((a, i) => {
      if (i && (a.t - last) / 60000 > AUDIT_GAP) { close(); start = a.t; kinds = {}; }
      const k = auditService(a.event);
      if (k) kinds[k] = (kinds[k] || 0) + 1;
      last = a.t;
    });
    close();
  }
  return Object.values(out).map((o) => ({ ...o, minutes: Math.round(o.minutes * 10) / 10 })).sort((a, b) => a.month.localeCompare(b.month) || a.staff.localeCompare(b.staff) || a.service.localeCompare(b.service));
}

/** Match a company name from a file to a client in the list. */
export function matchClient(name, clients) {
  const key = (s) => norm(s).replace(/\b(ltd|limited|llp|plc)\b/g, '').replace(/\s+/g, '');
  const k = key(name);
  if (!k) return null;
  return clients.find((c) => key(c.name) === k) || null;
}
