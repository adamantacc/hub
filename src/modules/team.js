// Business › Team: everyone who logs time (Bright Manager and QuickBooks), with their hourly cost to the firm.
// People come from the time data, not from hub users, so everyone who works on clients is here.
// Time follows the client pages' rule: bookkeeping is counted once per client and month, from whichever source
// has more (QuickBooks audit log or Bright Manager entries sorted as Bookkeeping); other Bright Manager work is added.
// Hourly costs are pay: only the owner and admins see or change them.
import { json, body } from '../lib/http.js';
import { need } from '../auth.js';
import { monthsBack, round } from '../lib/stats.js';

const thisMonth = () => new Date().toISOString().slice(0, 7);
const seesPay = (person) => person?.role === 'owner' || person?.role === 'admin';

async function aliasesOf(env) {
  const a = JSON.parse((await env.DB.prepare("SELECT value FROM settings WHERE key = 'people_aliases'").first())?.value || '{}');
  return (n) => {
    const f = String(n || '').replace(/\(.*?\)/g, '').trim().split(/\s+/)[0] || 'Not recorded';
    return a[f.toLowerCase()] || f.charAt(0).toUpperCase() + f.slice(1).toLowerCase();
  };
}

/** Time rows for months from..to, as { person, client_id, client, month, service, hours }. */
async function timeRows(env, from, to) {
  const firstName = await aliasesOf(env);
  const [bm, qb, names] = await Promise.all([
    env.DB.prepare('SELECT client_id, substr(date,1,7) AS month, service, staff, SUM(minutes) AS m FROM time_entries WHERE date >= ? AND date <= ? GROUP BY client_id, month, service, staff')
      .bind(`${from}-01`, `${to}-31`).all().then((x) => x.results),
    env.DB.prepare('SELECT client_id, month, service, staff, SUM(minutes) AS m FROM qb_time WHERE month >= ? AND month <= ? GROUP BY client_id, month, service, staff')
      .bind(from, to).all().then((x) => x.results),
    env.DB.prepare('SELECT id, name FROM clients').all().then((x) => Object.fromEntries(x.results.map((r) => [r.id, r.name]))),
  ]);
  const sum = (rows, keep) => { const o = {}; for (const r of rows) if (keep(r)) o[`${r.client_id}|${r.month}`] = (o[`${r.client_id}|${r.month}`] || 0) + r.m; return o; };
  const qbBy = sum(qb, () => true), bookBy = sum(bm, (r) => r.service === 'Bookkeeping');
  const qbWins = (k) => (qbBy[k] || 0) > 0 && (qbBy[k] || 0) >= (bookBy[k] || 0);
  const rows = [...qb.filter((r) => qbWins(`${r.client_id}|${r.month}`)), ...bm.filter((r) => !(r.service === 'Bookkeeping' && qbWins(`${r.client_id}|${r.month}`)))];
  return rows.map((r) => ({
    person: firstName(r.staff), client_id: r.client_id, client: names[r.client_id] || r.client_id,
    month: r.month, service: r.service || 'Unsorted', hours: r.m / 60,
  }));
}

/** The 12 finished months up to last month, plus this month so far. */
function window12() {
  const now = thisMonth();
  const end = monthsBack(now, 1);
  const months = [];
  for (let i = 11; i >= 0; i--) months.push(monthsBack(end, i));
  return { months, now, from: months[0], to: now };
}

const ratesOf = async (env) => Object.fromEntries((await env.DB.prepare('SELECT name, hourly FROM staff_rates').all()).results.map((r) => [r.name, r.hourly]));

export function register(router) {
  // ---- Team by month: each person's hours and timesheet value (hours × hourly cost) for one month,
  //      the same for the months around it, and every year. Timesheet value is an estimate of the work
  //      recorded, not what anyone is paid. ----
  router.add('GET', '/api/team/months', async ({ env, person, url }) => {
    need(person, 'monitoring');
    const pay = seesPay(person);
    const rows = await timeRows(env, '2000-01', thisMonth());
    const rates = pay ? await ratesOf(env) : {};
    const value = (r) => (pay && rates[r.person] != null ? r.hours * rates[r.person] : 0);
    const byMonth = {}, byYear = {}, people = {};
    for (const r of rows) {
      const m = (byMonth[r.month] ||= { hours: 0, value: 0, people: {} });
      m.hours += r.hours; m.value += value(r);
      const p = (m.people[r.person] ||= { hours: 0, clients: new Set() });
      p.hours += r.hours; p.clients.add(r.client_id);
      const y = (byYear[r.month.slice(0, 4)] ||= { hours: 0, value: 0 });
      y.hours += r.hours; y.value += value(r);
      people[r.person] = true;
    }
    const months = Object.keys(byMonth).sort();
    const asked = url.searchParams.get('month');
    const lastDone = monthsBack(thisMonth(), 1);
    const month = asked && /^\d{4}-\d{2}$/.test(asked) ? asked : lastDone;
    const one = (m) => { const x = byMonth[m]; return { month: m, hours: round(x?.hours || 0, 1), value: pay ? Math.round(x?.value || 0) : undefined }; };
    const last12 = Array.from({ length: 12 }, (_, i) => monthsBack(lastDone, 11 - i));
    const sum12 = last12.reduce((a, m) => ({ hours: a.hours + (byMonth[m]?.hours || 0), value: a.value + (byMonth[m]?.value || 0) }), { hours: 0, value: 0 });
    const sel = byMonth[month]?.people || {};
    const table = Object.entries(sel).map(([name, x]) => ({
      name, hours: round(x.hours, 1), clients: x.clients.size,
      ...(pay ? { hourly: rates[name] ?? null, value: rates[name] == null ? null : Math.round(x.hours * rates[name]) } : {}),
    })).sort((a, b) => b.hours - a.hours);
    const missing = pay ? Object.keys(people).filter((n) => rates[n] == null) : [];
    return json({
      sees_pay: pay, month, first: months[0] || month, last: thisMonth(), now: thisMonth(),
      selected: one(month), previous: one(monthsBack(month, 1)),
      average: { hours: round(sum12.hours / 12, 1), value: pay ? Math.round(sum12.value / 12) : undefined, from: last12[0], to: lastDone },
      table,
      years: Object.entries(byYear).sort().map(([y, x]) => ({ year: y, hours: round(x.hours, 1), value: pay ? Math.round(x.value) : undefined })),
      rates_missing: missing,
    });
  });

  // ---- Business overview: what clients pay against the timesheet value of the work for them ----
  router.add('GET', '/api/business', async ({ env, person }) => {
    need(person, 'monitoring');
    if (!seesPay(person)) return json({ error: 'Only the owner and admins see this' }, 403);
    const lastDone = monthsBack(thisMonth(), 1);
    const from = monthsBack(lastDone, 11);
    const [rows, rates, clients, fees] = await Promise.all([
      timeRows(env, from, lastDone), ratesOf(env),
      env.DB.prepare("SELECT id, name FROM clients WHERE status = 'Active'").all().then((x) => x.results),
      env.DB.prepare('SELECT client_id, from_date, monthly, software FROM fees ORDER BY from_date').all().then((x) => x.results),
    ]);
    const feeNow = {};
    for (const f of fees) if (f.from_date.slice(0, 7) <= thisMonth()) feeNow[f.client_id] = f;
    const by = {};
    for (const r of rows) {
      const c = (by[r.client_id] ||= { hours: 0, value: 0, unpriced: 0 });
      c.hours += r.hours;
      if (rates[r.person] != null) c.value += r.hours * rates[r.person]; else c.unpriced += r.hours;
    }
    const list = clients.map((c) => {
      const t = by[c.id] || { hours: 0, value: 0, unpriced: 0 };
      const fee = feeNow[c.id] ? feeNow[c.id].monthly : null;
      const value = t.value / 12;
      return { id: c.id, name: c.name, fee, hours: round(t.hours / 12, 1), value: Math.round(value), left: fee == null ? null : Math.round(fee - value), unpriced: round(t.unpriced / 12, 1) };
    }).filter((c) => c.fee != null || c.hours > 0);
    // Totals compare like with like: fees against the work for the clients that have a fee. Clients with no fee recorded yet
    // are shown on their own, so a missing fee doesn't look like a loss.
    const withFee = list.filter((c) => c.fee != null), noFee = list.filter((c) => c.fee == null);
    const tot = withFee.reduce((a, c) => ({ fee: a.fee + c.fee, value: a.value + c.value, hours: a.hours + c.hours }), { fee: 0, value: 0, hours: 0 });
    const nf = noFee.reduce((a, c) => ({ value: a.value + c.value, hours: a.hours + c.hours }), { value: 0, hours: 0 });
    return json({
      from, to: lastDone, clients: list,
      total: { fee: Math.round(tot.fee), value: Math.round(tot.value), hours: round(tot.hours, 1), left: Math.round(tot.fee - tot.value) },
      no_fee: { clients: noFee.length, value: Math.round(nf.value), hours: round(nf.hours, 1) },
      clients_with_fee: withFee.length, clients_total: list.length,
      rates_missing: [...new Set(rows.filter((r) => rates[r.person] == null).map((r) => r.person))],
    });
  });

  // ---- Everyone: hours this month and over the last 12 months, clients, hourly cost ----
  router.add('GET', '/api/team', async ({ env, person }) => {
    need(person, 'monitoring');
    const w = window12();
    const rows = await timeRows(env, w.from, w.to);
    const rates = Object.fromEntries((await env.DB.prepare('SELECT name, hourly FROM staff_rates').all()).results.map((r) => [r.name, r.hourly]));
    const by = {};
    for (const r of rows) {
      const p = (by[r.person] ||= { name: r.person, month: 0, year: 0, clients: new Set() });
      if (r.month === w.now) p.month += r.hours;
      else { p.year += r.hours; p.clients.add(r.client_id); }
    }
    const pay = seesPay(person);
    const people = Object.values(by).map((p) => {
      const rate = pay ? rates[p.name] ?? null : undefined;
      return {
        name: p.name, hours_month: round(p.month, 1), hours_year: round(p.year, 1), clients: p.clients.size,
        ...(pay ? { hourly: rate, cost_year: rate == null ? null : Math.round(rate * p.year) } : {}),
      };
    }).filter((p) => p.hours_year > 0 || p.hours_month > 0).sort((a, b) => b.hours_year - a.hours_year);
    return json({ people, months: w.months, now: w.now, sees_pay: pay });
  });

  // ---- One person: hours per month, by client, by service ----
  router.add('GET', '/api/team/:name', async ({ env, params, person }) => {
    need(person, 'monitoring');
    const name = decodeURIComponent(params.name);
    const w = window12();
    const rows = (await timeRows(env, w.from, w.to)).filter((r) => r.person === name && r.month !== w.now);
    const perMonth = Object.fromEntries(w.months.map((m) => [m, 0]));
    const clients = {}, services = {};
    for (const r of rows) {
      perMonth[r.month] = (perMonth[r.month] || 0) + r.hours;
      const c = (clients[r.client_id] ||= { id: r.client_id, name: r.client, hours: 0 });
      c.hours += r.hours;
      services[r.service] = (services[r.service] || 0) + r.hours;
    }
    const pay = seesPay(person);
    const rate = pay ? (await env.DB.prepare('SELECT hourly FROM staff_rates WHERE name = ?').bind(name).first())?.hourly ?? null : null;
    const cost = (h) => (pay && rate != null ? Math.round(h * rate) : undefined);
    return json({
      name, months: w.months, sees_pay: pay, hourly: pay ? rate : undefined,
      hours: w.months.map((m) => round(perMonth[m], 1)),
      clients: Object.values(clients).map((c) => ({ ...c, hours: round(c.hours, 1), per_month: round(c.hours / 12, 1), cost: cost(c.hours) }))
        .sort((a, b) => b.hours - a.hours),
      services: Object.entries(services).map(([s, h]) => ({ name: s, hours: round(h, 1), cost: cost(h) })).sort((a, b) => b.hours - a.hours),
    });
  });

  // ---- Hourly cost (owner and admins only) ----
  router.add('PUT', '/api/team/rate', async ({ request, env, person }) => {
    need(person, 'monitoring');
    if (!seesPay(person)) return json({ error: 'Only the owner and admins can change pay' }, 403);
    const b = await body(request);
    const name = String(b.name || '').trim();
    if (!name) return json({ error: 'Name missing' }, 400);
    const v = b.hourly === '' || b.hourly == null ? null : Number(b.hourly);
    if (v != null && !(v >= 0 && v < 1000)) return json({ error: 'Enter an hourly cost in pounds, e.g. 18.50' }, 400);
    if (v == null) await env.DB.prepare('DELETE FROM staff_rates WHERE name = ?').bind(name).run();
    else await env.DB.prepare("INSERT INTO staff_rates (name, hourly, updated_at, updated_by) VALUES (?, ?, datetime('now'), ?) ON CONFLICT (name) DO UPDATE SET hourly = excluded.hourly, updated_at = excluded.updated_at, updated_by = excluded.updated_by")
      .bind(name, v, person.email).run();
    return json({ ok: true });
  });
}
