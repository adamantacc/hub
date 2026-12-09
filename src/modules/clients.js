// Clients: directory, client details, monitoring overview, client monitoring page, edits.
import { json, body } from '../lib/http.js';
import { need, can } from '../auth.js';
import { assess, periodMonths, monthsBack, monthRange, feeForMonth, chargeFor, round } from '../lib/stats.js';
import { shouldBe } from '../lib/fairfee.js';
import { priceBasics } from './prices.js';

const thisMonth = () => new Date().toISOString().slice(0, 7);

/** The client's hourly rate from the price list: standard or discounted. */
const rateFor = (c, prices) => (c.rate_type === 'discounted' ? prices.discounted : prices.standard);

/** Raw rows for one client (id) or all clients (no id), grouped per client. */
async function loadData(env, id) {
  const where = id ? 'WHERE client_id = ?' : '';
  const q = (sql) => (id ? env.DB.prepare(sql).bind(id) : env.DB.prepare(sql)).all().then((r) => r.results);
  const [fees, hours, figs, last, steps, qb] = await Promise.all([
    q(`SELECT * FROM fees ${where} ORDER BY from_date`),
    q(`SELECT client_id, substr(date,1,7) AS month, SUM(minutes)/60.0 AS h, SUM(CASE WHEN service = 'Unsorted' THEN minutes ELSE 0 END)/60.0 AS u, SUM(CASE WHEN service = 'Bookkeeping' THEN minutes ELSE 0 END)/60.0 AS b FROM time_entries ${where} GROUP BY client_id, month`),
    q(`SELECT * FROM monthly_figures ${where}`),
    q(`SELECT client_id, MAX(substr(date,1,7)) AS m FROM time_entries ${where} GROUP BY client_id`),
    q(`SELECT s.* FROM fee_steps s JOIN fees f ON f.id = s.fee_id ${where.replace('client_id', 'f.client_id')}`),
    q(`SELECT client_id, month, SUM(minutes)/60.0 AS h FROM qb_time ${where} GROUP BY client_id, month`),
  ]);
  const doneSteps = {};
  for (const r of steps) (doneSteps[r.fee_id] ||= {})[r.step] = r;
  const by = {};
  const get = (cid) => (by[cid] ||= { fees: [], hours: {}, loggedHours: {}, unsortedByMonth: {}, tx: {}, txManual: {}, hoursManual: {}, turnover: {}, turnoverImported: {}, qbHours: {}, bmBook: {}, bmOther: {}, bmNon: {}, qbCounted: {}, lastTimeMonth: null });
  for (const f of fees) {
    const g = get(f.client_id);
    g.fees.push(f);
    // A fee change typed in the month table needs two follow-up steps.
    if (f.steps) {
      g.stepsByFee ||= {};
      g.stepsByFee[f.id] = doneSteps[f.id] || {};
      for (const st of STEPS) if (!doneSteps[f.id]?.[st.key]) (g.openSteps ||= []).push({ fee_id: f.id, month: f.from_date.slice(0, 7), step: st.key });
    }
  }
  for (const r of hours) { const g = get(r.client_id); g.loggedHours[r.month] = r.h; g.bmBook[r.month] = r.b; g.unsortedByMonth[r.month] = r.u; }
  for (const r of figs) {
    const g = get(r.client_id);
    if (r.transactions != null) g.tx[r.month] = r.transactions;
    if (r.tx_manual) g.txManual[r.month] = true;
    if (r.bm_manual != null) { g.loggedHours[r.month] = r.bm_manual; g.bmBook[r.month] = 0; (g.bmTyped ||= {})[r.month] = true; } // typed BM time counts as other work
    if (r.qb_manual != null) { (g.qbTyped ||= {})[r.month] = r.qb_manual; }
    if (r.hours_manual != null) { g.hoursTyped ||= {}; g.hoursTyped[r.month] = r.hours_manual; g.hoursManual[r.month] = true; } // typed total wins
    if (r.turnover != null) g.turnover[r.month] = r.turnover;
    if (r.turnover != null && r.turnover_source) g.turnoverImported[r.month] = true;
  }
  // Total time = bookkeeping + Bright Manager's other work (emails, calls, payroll, accounts…).
  // Bookkeeping can be logged twice: in QuickBooks (audit log) and in Bright Manager (entries sorted as Bookkeeping).
  // It's counted once, taking the larger of the two for the month: time always runs a little under, so we never
  // cut it further. A total typed by hand wins.
  for (const r of qb) get(r.client_id).qbHours[r.month] = r.h;
  for (const g of Object.values(by)) {
    for (const [m, v] of Object.entries(g.qbTyped || {})) g.qbHours[m] = v; // typed QuickBooks time wins over the audit log
    const months = new Set([...Object.keys(g.loggedHours), ...Object.keys(g.qbHours), ...Object.keys(g.hoursTyped || {})]);
    for (const m of months) {
      const qbH = g.qbHours[m] || 0, bm = g.loggedHours[m] || 0, book = Math.min(bm, g.bmBook[m] || 0);
      g.bmNon[m] = bm - book;                                  // Bright Manager work other than bookkeeping
      g.qbCounted[m] = qbH >= book ? qbH : 0;                  // QuickBooks time used (when it's the larger)
      g.bmOther[m] = bm - (qbH >= book ? book : 0);            // Bright Manager time used
      const total = g.hoursTyped?.[m] ?? g.qbCounted[m] + g.bmOther[m];
      if (total) g.hours[m] = total;
    }
  }
  for (const r of last) get(r.client_id).lastTimeMonth = r.m;
  return (cid) => get(cid);
}

export const STEPS = [{ key: 'inform', label: 'Inform client', done: 'Client informed' }, { key: 'invoice', label: 'Update invoicing', done: 'Invoicing updated' }];

/** Everything assess() needs for one client. */
const ctx = (c, d, months, prices) => ({ ...d, softwarePrice: prices?.software ?? null, unsortedHours: unsortedIn(d, months), review_until: c.review_until, review_note: c.review_note,
  currencies: c.currencies, contract_status: c.contract_status, openSteps: (d.openSteps || []).filter((x, i, all) => all.findIndex((y) => y.fee_id === x.fee_id) === i) });

const unsortedIn = (d, months) => months.reduce((a, m) => a + (d.unsortedByMonth[m] || 0), 0);

export function register(router) {
  // ---- Client list: short information only ----
  router.add('GET', '/api/clients', async ({ env, person }) => {
    need(person, 'clients');
    const clients = (await env.DB.prepare(
      'SELECT id, name, type, entity, billing, status, currencies, contract_status, contact, contact_name, contact_email, contact_phone FROM clients ORDER BY name'
    ).all()).results;
    return json({ clients });
  });

  // ---- Client details (general information) ----
  router.add('GET', '/api/clients/:id', async ({ env, params, person }) => {
    need(person, 'clients');
    const c = await env.DB.prepare(
      'SELECT id, name, type, entity, billing, status, currencies, contract_status, contract_date, rate_type, year_end_month, contact, contact_name, contact_email, contact_phone FROM clients WHERE id = ?'
    ).bind(params.id).first();
    if (!c) return json({ error: 'Client not found' }, 404);
    // The team, for "Works on it" (who gets the SUB form emails).
    const team = (await env.DB.prepare('SELECT name FROM people WHERE active = 1 ORDER BY name').all()).results.map((r) => r.name);
    return json({ client: c, team, can_monitor: can(person, 'monitoring') });
  });

  // ---- Monitoring overview: every client's figures and main flags, last 12 months ----
  router.add('GET', '/api/overview', async ({ env, person }) => {
    need(person, 'monitoring');
    const clients = (await env.DB.prepare("SELECT * FROM clients WHERE status = 'Active' ORDER BY name").all()).results;
    const prices = await priceBasics(env);
    const today = thisMonth();
    const months = periodMonths('last12', today);
    const data = await loadData(env);
    const out = clients.map((c) => {
      const d = data(c.id);
      const a = assess(ctx(c, d, months, prices), months, today, rateFor(c, prices));
      return {
        id: c.id, name: c.name, entity: c.entity, currencies: c.currencies,
        ...a.totals,
        transactions_change: a.change.transactions, turnover_change: a.change.turnover, hours_change: a.change.hours,
        health: a.health,
        actions: a.actions.map((x) => ({ level: x.level, text: x.text })), // the same points as the client card's To do
        data: a.data, // 'add' | 'ok'
        // Sort order for the status column: look now first.
        health_rank: { red: 0, amber: 1, actioned: 2, reviewed: 3, green: 4 }[a.health.level],
      };
    });
    return json({ clients: out, from: months[0], to: months[months.length - 1] });
  });

  // ---- Client monitoring page ----
  router.add('GET', '/api/clients/:id/monitor', async ({ env, params, person, url }) => {
    need(person, 'monitoring');
    const c = await env.DB.prepare('SELECT * FROM clients WHERE id = ?').bind(params.id).first();
    if (!c) return json({ error: 'Client not found' }, 404);
    const prices = await priceBasics(env);
    const today = thisMonth();
    const d = (await loadData(env, c.id))(c.id);

    // ---- Years: the client's financial year if a year end is set, otherwise calendar years ----
    // A year is named by the calendar year it starts in ("2025" = Jun 2025 – May 2026 for a May year end).
    const endM = Number(c.year_end_month) || 12;
    const fyStart = (m) => { const y = Number(m.slice(0, 4)), mo = Number(m.slice(5)); return String(endM === 12 || mo > endM ? y : y - 1); };
    const fyMonths = (start) => (endM === 12 ? monthRange(`${start}-01`, `${start}-12`)
      : monthRange(`${start}-${String(endM + 1).padStart(2, '0')}`, `${Number(start) + 1}-${String(endM).padStart(2, '0')}`));
    const fyLabel = (start) => (endM === 12 ? start : `${start}/${String(Number(start) + 1).slice(2)}`);
    const lastDone = monthsBack(today, 1);
    // Finished months of a period: 'last12' or a year (its finished months; the current year so far).
    const pm = (p) => {
      if (p === 'last12') return periodMonths('last12', today);
      const ms = fyMonths(p).filter((m) => m <= lastDone);
      return ms.length ? ms : [fyMonths(p)[0]];
    };
    const curStart = fyStart(today);
    const yearSet = new Set([...Object.keys(d.hours), ...Object.keys(d.tx), ...Object.keys(d.turnover)].map(fyStart));
    for (const f of d.fees) yearSet.add(fyStart(f.from_date.slice(0, 7)));
    yearSet.add(curStart);
    const first = Math.min(...[...yearSet].map(Number));
    const years = [];
    for (let y = Number(curStart); y >= first; y--) years.push(String(y)); // every year, even quiet ones
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const fy = {
      end_month: endM, financial: endM !== 12, span: `${MON[endM % 12]} – ${MON[endM - 1]}`,
      labels: Object.fromEntries([...years, String(Number(curStart) + 1)].map((y) => [y, fyLabel(y)])),
      ranges: Object.fromEntries([...years, String(Number(curStart) + 1)].map((y) => { const ms = fyMonths(y); return [y, [ms[0], ms[ms.length - 1]]]; })),
      current: curStart,
    };
    const asked = url.searchParams.get('period');
    // With a year end set, the page opens on the current financial year; otherwise on the last 12 months.
    const period = /^\d{4}$/.test(asked || '') ? asked : asked === 'last12' ? 'last12' : endM !== 12 ? curStart : 'last12';
    const months = pm(period);
    const a = assess(ctx(c, d, months, prices), months, today, rateFor(c, prices));
    // Action points always describe the client now (last 12 months), whatever period is shown.
    const last12 = periodMonths('last12', today);
    const now = period === 'last12' ? a : assess(ctx(c, d, last12, prices), last12, today, rateFor(c, prices));
    // The month table has its own period (?table=last12 | YYYY). With the last 12 months or the current year it also
    // shows the current month (in progress) and the next 3 months, where a new fee can be typed.
    // The month table always uses calendar years (Jan – Dec), whatever the client's financial year; it opens on
    // the current year. The current year also shows the month in progress and the rest of the year; next year shows
    // all 12 months, so a new fee can be typed in the month it starts. A thin line marks where each financial year ends.
    const calYear = today.slice(0, 4);
    const askedTable = url.searchParams.get('table');
    const table = /^\d{4}$/.test(askedTable || '') ? askedTable : askedTable === 'last12' ? 'last12' : calYear;
    const calMonths = (y) => monthRange(`${y}-01`, `${y}-12`);
    const baseMonths = table === 'last12' ? periodMonths('last12', today) : calMonths(table).filter((m) => table !== calYear || m < today);
    const showsNow = table === 'last12' || table === calYear;
    const tableMonths = table !== 'last12' && table > calYear ? calMonths(table)
      : showsNow ? [...baseMonths.filter((m) => m < today), today] : baseMonths;
    const futureMonths = table === calYear ? calMonths(table).filter((m) => m > today) : [];
    const calSet = new Set([...Object.keys(d.hours), ...Object.keys(d.tx), ...Object.keys(d.turnover)].map((m) => m.slice(0, 4)));
    for (const f of d.fees) calSet.add(f.from_date.slice(0, 4));
    calSet.add(calYear);
    const calYears = [];
    for (let y = Number(calYear); y >= Math.min(...[...calSet].map(Number)); y--) calYears.push(String(y));

    // Figures boxes: the current year's totals (finished months), compared with the same months a year earlier,
    // and one value per year for the small bars, from the first year with figures to this year.
    const curYear = curStart;
    const yMonths = fyMonths(curStart).filter((m) => m <= lastDone);
    const ya = assess(ctx(c, d, yMonths, prices), yMonths, today, rateFor(c, prices));
    const firstYear = Math.min(Number(curYear) - 4, ...years.map(Number));
    const yearList = [];
    for (let y = firstYear; y <= Number(curYear); y++) yearList.push(String(y));
    // (years here are financial-year starts when a year end is set)
    const sumYear = (obj, y) => { let t = 0, any = false; for (const [m, v] of Object.entries(obj)) if (fyStart(m) === y && m < today && v != null) { t += v; any = true; } return any ? t : null; };
    const nowFee = feeForMonth(d.fees, today);
    const feeAge = nowFee ? monthRange(nowFee.from_date.slice(0, 7), today).length - 1 : null;
    const yearly = {
      years: yearList,
      transactions: yearList.map((y) => sumYear(d.tx, y)),
      hours: yearList.map((y) => { const v = sumYear(d.hours, y); return v == null ? null : round(v, 1); }),
      hours_qb: yearList.map((y) => round(sumYear(d.qbCounted, y) || 0, 1)),
      hours_bm: yearList.map((y) => round(sumYear(d.bmOther, y) || 0, 1)),
      turnover: yearList.map((y) => { const v = sumYear(d.turnover, y); return v == null ? null : round(v, 0); }),
      // The monthly charge (fee + software) at the end of each year, or now for this year.
      charge: yearList.map((y) => chargeFor(feeForMonth(d.fees, y === curYear ? today : fyMonths(y)[11]))),
      now: {
        year: curYear, transactions: ya.totals.transactions, hours: ya.totals.hours, turnover: ya.totals.turnover, change: ya.change,
        // Which finished months of this year have each figure, so a part-year comparison can say so.
        finished: yMonths.length,
        cover: Object.fromEntries([['transactions', d.tx], ['hours', d.hours], ['turnover', d.turnover]].map(([k, obj]) => {
          const ms = yMonths.filter((m) => obj[m] != null && (k !== 'hours' || obj[m] > 0));
          return [k, { count: ms.length, from: ms[0] || null, to: ms[ms.length - 1] || null }];
        })),
        charge: chargeFor(nowFee), fee_since: nowFee?.from_date || null, fee_age_months: feeAge,
        hours_qb: round(yMonths.reduce((a, m) => a + (d.qbCounted[m] || 0), 0), 1),
        hours_bm: round(yMonths.reduce((a, m) => a + (d.bmOther[m] || 0), 0), 1),
        // Minutes in QuickBooks per transaction: only months that have both.
        min_per_tx: (() => { let t = 0, q = 0; for (const m of yMonths) if (d.tx[m] && d.qbHours[m]) { t += d.tx[m]; q += d.qbHours[m]; } return t >= 20 && q ? round((q * 60) / t, 1) : null; })(),
      },
    };

    // "Should be" fee: what our work costs at the client's rate, from its own time and figures (src/lib/fairfee.js).
    const sb = shouldBe({ d, fees: d.fees, rate: rateFor(c, prices), prices, lastDone });
    // Finished years: the should-be fee at each year's end. This year: the should-be fee now (the forecast).
    yearly.should = yearly.years.map((yy) => (yy === curYear ? (sb.now.charge ?? null) : sb.perYear(fyMonths(yy))));
    yearly.should_forecast = curYear;
    yearly.now.should = sb.now;

    // Chart: the figures period, month by month, for each measure (the page switches between them).
    const chart = {
      months,
      transactions: months.map((m) => d.tx[m] ?? null),
      hours: months.map((m) => (d.hours[m] ? round(d.hours[m], 1) : null)),
      turnover: months.map((m) => d.turnover[m] ?? null),
      charge: months.map((m) => chargeFor(feeForMonth(d.fees, m))),
    };

    // Sparklines: the period's months.
    const spark = {
      transactions: months.map((m) => d.tx[m] ?? null),
      turnover: months.map((m) => d.turnover[m] ?? null),
      hours: months.map((m) => round(d.hours[m] || 0, 1)),
      charge: months.map((m) => chargeFor(feeForMonth(d.fees, m))),
    };

    // Status at the end of each month's row.
    const dueBy = monthsBack(today, 4);
    function rowStatus(m, f, future) {
      if (f && f.from_date.slice(0, 7) === m && f.steps) {
        const done = d.stepsByFee?.[f.id] || {};
        return { kind: 'fee', fee_id: f.id, steps: STEPS.map((st) => ({ ...st, done_at: done[st.key]?.done_at || null, done_by: done[st.key]?.done_by || null })) };
      }
      if (f && f.from_date.slice(0, 7) === m && m > monthsBack(today, 24)) return { kind: 'note', text: 'Fee changed' };
      if (future || m === today) return null;
      const missing = [];
      if (d.tx[m] == null) missing.push('transactions');
      if (!(d.hours[m] > 0)) missing.push('hours');
      if (d.turnover[m] == null) missing.push('turnover');
      if (!missing.length) return { kind: 'ok' };
      return m <= dueBy ? { kind: 'add', missing } : { kind: 'wait', missing };
    }
    // Where each figure came from: 'imported' (QuickBooks / Bright Manager) or 'typed' (by hand).
    const rows = [...tableMonths, ...futureMonths].map((m) => {
      const f = feeForMonth(d.fees, m);
      const future = m > today;
      return {
        month: m,
        in_progress: m === today,
        future,
        transactions: future ? null : d.tx[m] ?? null,
        tx_source: d.tx[m] == null || future ? null : d.txManual[m] ? 'typed' : 'imported',
        hours: future ? null : round(d.hours[m] || 0, 2),
        hours_source: future ? null : d.hoursManual[m] ? 'typed' : d.loggedHours[m] || d.qbHours[m] ? 'imported' : null,
        logged_hours: round(d.loggedHours[m] || 0, 2),
        qb_hours: d.qbHours[m] ? round(d.qbHours[m], 2) : null,
        bm_counted: round(d.bmOther[m] || 0, 2), // Bright Manager time in the total
        qb_counted: round(d.qbCounted[m] || 0, 2), // QuickBooks time in the total (0 when Bright Manager's bookkeeping is larger)
        turnover: future ? null : d.turnover[m] ?? null,
        turnover_source: d.turnover[m] == null || future ? null : d.turnoverImported[m] ? 'imported' : 'typed',
        fee: f?.monthly ?? null,
        software: f?.software ?? null,
        charge: chargeFor(f),
        fee_set_here: !!f && f.from_date.slice(0, 7) === m, // a fee change starts this month
        status: rowStatus(m, f, future),
        fy_end: endM !== 12 && Number(m.slice(5)) === endM ? fyLabel(fyStart(m)) : null, // last month of a financial year
      };
    });

    // ---- Work breakdown: hours by service and by person for its own period (?work=last12 | YYYY), with the
    // same months a year earlier. Each month takes its split from whichever source has more time that month
    // (as Total time does), so the two sources are never added together and it matches the month table.
    const askedWork = url.searchParams.get('work');
    const workPeriod = /^\d{4}$/.test(askedWork || '') ? askedWork : askedWork === 'last12' ? 'last12' : period;
    const wMonths = pm(workPeriod);
    const wPrev = wMonths.map((m) => monthsBack(m, 12)); // the same months a year earlier
    const wFrom = wPrev[0], wTo = wMonths[wMonths.length - 1];
    const [bmRows, qbRows] = await Promise.all([
      env.DB.prepare('SELECT substr(date,1,7) AS month, service, staff, SUM(minutes) AS m FROM time_entries WHERE client_id = ? AND date >= ? AND date <= ? GROUP BY month, service, staff')
        .bind(c.id, `${wFrom}-01`, `${wTo}-31`).all().then((x) => x.results),
      env.DB.prepare('SELECT month, service, staff, SUM(minutes) AS m FROM qb_time WHERE client_id = ? AND month >= ? AND month <= ? GROUP BY month, service, staff')
        .bind(c.id, wFrom, wTo).all().then((x) => x.results),
    ]);
    // People by first name; names joined in Settings › Same person count as one.
    const aliases = JSON.parse((await env.DB.prepare("SELECT value FROM settings WHERE key = 'people_aliases'").first())?.value || '{}');
    const firstName = (n) => {
      const f = String(n || '').replace(/\(.*?\)/g, '').trim().split(/\s+/)[0] || 'Not recorded';
      return aliases[f.toLowerCase()] || f.charAt(0).toUpperCase() + f.slice(1).toLowerCase();
    };
    const split = (ms) => {
      const services = {}, people = {};
      let monthsBm = 0, monthsQb = 0;
      for (const m of ms) {
        const bmH = d.loggedHours[m] || 0, qbH = d.qbHours[m] || 0;
        if (!bmH && !qbH) continue;
        // Bookkeeping from whichever source has more that month (QuickBooks or Bright Manager), plus Bright Manager's other work.
        if (qbH) monthsQb++; if (bmH) monthsBm++;
        const qbWins = (d.qbCounted[m] || 0) > 0;
        const rowsHere = [...(qbWins ? qbRows.filter((r) => r.month === m).map((r) => ({ ...r, src: 'qb' })) : []), ...bmRows.filter((r) => r.month === m && !(qbWins && r.service === 'Bookkeeping'))];
        for (const x of rowsHere) {
          // Unsorted time says where it's from: QuickBooks (drop the audit log again to sort it) or Bright Manager (sort below).
          const raw = x.service || 'Unsorted';
          const h = x.m / 60, sv = raw === 'Unsorted' ? (x.src === 'qb' ? 'Unsorted QB' : 'Unsorted BM') : raw, p = firstName(x.staff);
          services[sv] = (services[sv] || 0) + h;
          people[p] = (people[p] || 0) + h;
        }
      }
      return { services, people, total: Object.values(services).reduce((a, b) => a + b, 0), monthsBm, monthsQb };
    };
    const cur = split(wMonths), prevSplit = split(wPrev);
    const list = (key) => [...new Set([...Object.keys(cur[key]), ...Object.keys(prevSplit[key])])]
      .map((k) => ({ name: k, hours: round(cur[key][k] || 0, 1), previous: round(prevSplit[key][k] || 0, 1) }))
      .filter((x) => x.hours > 0 || x.previous > 0).sort((a, b) => b.hours - a.hours || b.previous - a.previous);
    const work = {
      period: workPeriod, from: wMonths[0], to: wTo, prev_from: wPrev[0], prev_to: wPrev[wPrev.length - 1],
      services: list('services'), people: list('people'),
      total: round(cur.total, 1), previous_total: round(prevSplit.total, 1),
      months_bm: cur.monthsBm, months_qb: cur.monthsQb,
    };

    const svc = (await env.DB.prepare(
      'SELECT service, substr(date,1,7) AS month, SUM(minutes)/60.0 AS h FROM time_entries WHERE client_id = ? AND date >= ? GROUP BY service, month'
    ).bind(c.id, `${monthsBack(months[0], 12)}-01`).all()).results;
    const services = {};
    const serviceMonths = {}; // { month: { service: hours } } for the "By month" view
    for (const r of svc) {
      const s = (services[r.service] ||= { service: r.service, hours: 0, previous: 0 });
      if (months.includes(r.month)) s.hours += r.h;
      else if (months.includes(monthsBack(r.month, -12))) s.previous += r.h;
      (serviceMonths[r.month] ||= {})[r.service] = round(r.h, 1);
    }
    const entries = (await env.DB.prepare(
      'SELECT time_id, staff, date, minutes, description, service FROM time_entries WHERE client_id = ? AND date >= ? AND date <= ? ORDER BY date DESC'
    ).bind(c.id, `${[months[0], tableMonths[0]].sort()[0]}-01`, `${[months[months.length - 1], tableMonths[tableMonths.length - 1]].sort()[1]}-31`).all()).results;

    return json({
      client: c, rate: rateFor(c, prices), rate_type: c.rate_type, years, cal_years: calYears, next_cal_year: String(Number(calYear) + 1), next_year: String(Number(curStart) + 1), fy, period, table, from: months[0], to: months[months.length - 1],
      ...a, actions: now.actions, health: now.health, chart, spark, yearly, work, rows, fees: d.fees,
      services: Object.values(services).filter((s) => s.hours || s.previous)
        .map((s) => ({ ...s, hours: round(s.hours, 1), previous: round(s.previous, 1) })).sort((x, y) => y.hours - x.hours),
      service_months: tableMonths.map((m) => ({ month: m, so_far: m === today, hours: serviceMonths[m] || {}, previous: serviceMonths[monthsBack(m, 12)] || {} })),
      entries,
    });
  });

  // ---- Mark as reviewed: status stays green until the next review date ----
  router.add('POST', '/api/clients/:id/review', async ({ request, env, params, person }) => {
    need(person, 'monitoring');
    const b = await body(request);
    if (b.clear) {
      await env.DB.prepare('UPDATE clients SET review_until = NULL, review_note = NULL, reviewed_at = NULL, reviewed_by = NULL WHERE id = ?').bind(params.id).run();
      return json({ ok: true });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.until || '')) return json({ error: 'Pick the next review date' }, 400);
    await env.DB.prepare('UPDATE clients SET review_until = ?, review_note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?')
      .bind(b.until, (b.note || '').trim() || null, new Date().toISOString().slice(0, 10), person.name, params.id).run();
    return json({ ok: true });
  });

  // ---- New client (e.g. from an import whose company isn't in the list yet) ----
  router.add('POST', '/api/clients', async ({ request, env, person }) => {
    need(person, 'clients');
    const b = await body(request);
    const name = String(b.name || '').trim();
    if (!name) return json({ error: 'Enter the client name' }, 400);
    const last = await env.DB.prepare("SELECT id FROM clients WHERE id LIKE 'C%' ORDER BY CAST(substr(id,2) AS INTEGER) DESC LIMIT 1").first();
    const id = 'C' + String((Number(last?.id?.slice(1)) || 0) + 1).padStart(3, '0');
    await env.DB.prepare('INSERT INTO clients (id, name, type) VALUES (?, ?, ?)').bind(id, name, b.type || null).run();
    return json({ id, name });
  });

  // ---- Edit client fields ----
  router.add('PUT', '/api/clients/:id', async ({ request, env, params, person }) => {
    const b = await body(request);
    // Details: anyone with Clients access. Review fields: Monitoring only.
    const details = ['entity', 'billing', 'type', 'currencies', 'contract_status', 'contract_date', 'rate_type', 'year_end_month', 'contact', 'contact_name', 'contact_email', 'contact_phone'];
    const review = ['flags', 'notes'];
    need(person, 'clients');
    if (review.some((k) => k in b)) need(person, 'monitoring');
    const sets = [...details, ...review].filter((k) => k in b);
    if (!sets.length) return json({ ok: true });
    await env.DB.prepare(`UPDATE clients SET ${sets.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`)
      .bind(...sets.map((k) => (b[k] === '' ? null : b[k])), params.id).run();
    return json({ ok: true });
  });

  // ---- Fee change ----
  router.add('POST', '/api/clients/:id/fees', async ({ request, env, params, person }) => {
    need(person, 'monitoring');
    const b = await body(request);
    if (/^\d{4}-\d{2}$/.test(b.from_month || '')) b.from_date = `${b.from_month}-01`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.from_date || '') || !(Number(b.monthly) >= 0)) return json({ error: 'Pick the month and the monthly fee' }, 400);
    // A new change for the same month replaces the old one.
    await env.DB.prepare('DELETE FROM fees WHERE client_id = ? AND from_date = ?').bind(params.id, b.from_date).run();
    const cl = await env.DB.prepare('SELECT currencies FROM clients WHERE id = ?').bind(params.id).first();
    await env.DB.prepare('INSERT INTO fees (client_id, from_date, monthly, software, note, currencies) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(params.id, b.from_date, Number(b.monthly), Number(b.software) || 0, b.note || null, cl?.currencies || null).run();
    return json({ ok: true });
  });

  // ---- Cancel a planned (future) fee change ----
  router.add('DELETE', '/api/clients/:id/fees/:fee', async ({ env, params, person }) => {
    need(person, 'monitoring');
    const f = await env.DB.prepare('SELECT * FROM fees WHERE id = ? AND client_id = ?').bind(params.fee, params.id).first();
    if (!f) return json({ error: 'Not found' }, 404);
    if (f.from_date.slice(0, 7) <= thisMonth()) return json({ error: 'Only a planned change can be cancelled' }, 400);
    await env.DB.prepare('DELETE FROM fees WHERE id = ?').bind(f.id).run();
    return json({ ok: true });
  });

  // ---- Steps after a fee change: { fee_id, step: 'inform' | 'invoice', undo } ----
  router.add('POST', '/api/clients/:id/fee-steps', async ({ request, env, params, person }) => {
    need(person, 'monitoring');
    const b = await body(request);
    const f = await env.DB.prepare('SELECT id FROM fees WHERE id = ? AND client_id = ?').bind(b.fee_id, params.id).first();
    if (!f || !STEPS.some((s) => s.key === b.step)) return json({ error: 'Not found' }, 404);
    if (b.undo) await env.DB.prepare('DELETE FROM fee_steps WHERE fee_id = ? AND step = ?').bind(f.id, b.step).run();
    else await env.DB.prepare('INSERT OR REPLACE INTO fee_steps (fee_id, step, done_at, done_by) VALUES (?, ?, ?, ?)')
      .bind(f.id, b.step, new Date().toISOString().slice(0, 10), person.name).run();
    return json({ ok: true });
  });

  // ---- Sort a time entry into a service (optionally all entries with the same description) ----
  router.add('PUT', '/api/clients/:id/time', async ({ request, env, params, person }) => {
    need(person, 'monitoring');
    const b = await body(request);
    const service = String(b.service || '').trim();
    if (!service) return json({ error: 'Pick a service' }, 400);
    const e = await env.DB.prepare('SELECT * FROM time_entries WHERE time_id = ? AND client_id = ?').bind(String(b.time_id), params.id).first();
    if (!e) return json({ error: 'Entry not found' }, 404);
    let changed = 1;
    if (b.same_description) {
      const r = await env.DB.prepare("UPDATE time_entries SET service = ? WHERE client_id = ? AND description = ? AND service = 'Unsorted'").bind(service, params.id, e.description).run();
      changed = Math.max(1, r.meta?.changes || 0);
    }
    await env.DB.prepare('UPDATE time_entries SET service = ? WHERE time_id = ?').bind(service, e.time_id).run();
    return json({ ok: true, changed });
  });

  // ---- Figures typed in: { values: { 'YYYY-MM': { transactions?, hours?, turnover? } } } — '' clears ----
  router.add('PUT', '/api/clients/:id/months', async ({ request, env, params, person }) => {
    need(person, 'monitoring');
    const { values } = await body(request);
    if (!values || typeof values !== 'object') return json({ error: 'No values' }, 400);
    const num = (raw, label) => {
      if (raw === '' || raw == null) return null;
      const v = Number(String(raw).replace(/[£,\s]/g, ''));
      if (!Number.isFinite(v) || v < 0) throw Object.assign(new Error(`${label}: “${raw}” isn’t a number`), { status: 400 });
      return v;
    };
    const stmts = [];
    for (const [month, f] of Object.entries(values).sort(([x], [y]) => x.localeCompare(y))) {
      if (!/^\d{4}-\d{2}$/.test(month)) return json({ error: `Bad month ${month}` }, 400);
      stmts.push(env.DB.prepare('INSERT INTO monthly_figures (client_id, month) VALUES (?, ?) ON CONFLICT (client_id, month) DO NOTHING').bind(params.id, month));
      if ('turnover' in f) stmts.push(env.DB.prepare('UPDATE monthly_figures SET turnover = ?, turnover_source = NULL WHERE client_id = ? AND month = ?').bind(num(f.turnover, 'Turnover'), params.id, month));
      if ('transactions' in f) {
        const v = num(f.transactions, 'Transactions');
        stmts.push(env.DB.prepare('UPDATE monthly_figures SET transactions = ?, tx_manual = ? WHERE client_id = ? AND month = ?').bind(v == null ? null : Math.round(v), v == null ? 0 : 1, params.id, month));
      }
      if ('hours' in f) stmts.push(env.DB.prepare('UPDATE monthly_figures SET hours_manual = ? WHERE client_id = ? AND month = ?').bind(num(f.hours, 'Hours'), params.id, month));
      if ('bm_hours' in f) stmts.push(env.DB.prepare('UPDATE monthly_figures SET bm_manual = ? WHERE client_id = ? AND month = ?').bind(num(f.bm_hours, 'BM time'), params.id, month));
      if ('qb_hours' in f) stmts.push(env.DB.prepare('UPDATE monthly_figures SET qb_manual = ? WHERE client_id = ? AND month = ?').bind(num(f.qb_hours, 'QB time'), params.id, month));
      if ('fee' in f || 'software' in f) {
        // Applied straight away (not batched) so several months in one save build on each other.
        // Typing a fee in a month means: from this month on, the client is charged this.
        const fees = (await env.DB.prepare('SELECT * FROM fees WHERE client_id = ? ORDER BY from_date').bind(params.id).all()).results;
        const at = feeForMonth(fees, month);
        const startsHere = at && at.from_date.slice(0, 7) === month;
        const fee = 'fee' in f ? num(f.fee, 'Fee') : at?.monthly ?? null;
        const software = 'software' in f ? num(f.software, 'Software') : at?.software ?? 0;
        if (fee == null) {
          // Clearing the fee where a change starts removes that change (the earlier fee carries on).
          if (startsHere) await env.DB.prepare('DELETE FROM fees WHERE id = ?').bind(at.id).run();
        } else {
          const cl = await env.DB.prepare('SELECT currencies FROM clients WHERE id = ?').bind(params.id).first();
          // Inform client / Update invoicing only for a real change from this month on: not the first fee recorded
          // (that's what they already pay), not a change in the past (it has happened).
          const before = startsHere ? feeForMonth(fees.filter((x) => x.id !== at.id), month) : at;
          const needsSteps = before && month >= thisMonth() ? 1 : 0;
          if (startsHere) await env.DB.prepare('UPDATE fees SET monthly = ?, software = ?, currencies = ?, steps = ? WHERE id = ?').bind(fee, software || 0, cl?.currencies || null, needsSteps, at.id).run();
          else if (at && at.monthly === fee && (at.software || 0) === (software || 0)) { /* same as the month before: not a change */ }
          else await env.DB.prepare('INSERT INTO fees (client_id, from_date, monthly, software, currencies, steps) VALUES (?, ?, ?, ?, ?, ?)').bind(params.id, `${month}-01`, fee, software || 0, cl?.currencies || null, needsSteps).run();
        }
      }
    }
    if (stmts.length) await env.DB.batch(stmts);
    return json({ ok: true });
  });
}
