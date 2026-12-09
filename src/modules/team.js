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


const ratesOf = async (env) => Object.fromEntries((await env.DB.prepare('SELECT name, hourly FROM staff_rates').all()).results.map((r) => [r.name, r.hourly]));

export function register(router) {
  // ---- Team: everyone and their hourly cost, then a year month by month (each person's hours, total, timesheet value).
  //      People come from the timesheets (plus anyone added by hand), not from hub logins. Timesheet value is an
  //      estimate of the work recorded, not what anyone is paid. ----
  router.add('GET', '/api/team/year', async ({ env, person, url }) => {
    need(person, 'monitoring');
    const pay = seesPay(person);
    const rows = await timeRows(env, '2000-01', thisMonth());
    const saved = (await env.DB.prepare('SELECT name, hourly FROM staff_rates').all()).results;
    const rates = Object.fromEntries(saved.map((r) => [r.name, r.hourly]));
    const years = [...new Set(rows.map((r) => r.month.slice(0, 4)))].sort();
    const asked = url.searchParams.get('year');
    const year = years.includes(asked) ? asked : years[years.length - 1] || thisMonth().slice(0, 4);
    const inYear = rows.filter((r) => r.month.startsWith(year));
    // Everyone: in the timesheets this year, or added by hand. Most hours first; added people with no time last.
    const hours = {};
    for (const r of inYear) hours[r.person] = (hours[r.person] || 0) + r.hours;
    const names = [...new Set([...Object.keys(hours), ...saved.map((r) => r.name)])]
      .sort((a, b) => (hours[b] || 0) - (hours[a] || 0) || a.localeCompare(b));
    const allTime = new Set(rows.map((r) => r.person));
    const people = names.map((n) => ({ name: n, ...(pay ? { hourly: rates[n] ?? null } : {}), in_timesheets: allTime.has(n) }));
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).filter((m) => m <= thisMonth());
    const table = months.map((m) => {
      const here = inYear.filter((r) => r.month === m);
      const by = {};
      for (const r of here) by[r.person] = (by[r.person] || 0) + r.hours;
      const h = Object.values(by).reduce((a, b) => a + b, 0);
      const v = Object.entries(by).reduce((a, [n, x]) => a + (rates[n] != null ? x * rates[n] : 0), 0);
      return { month: m, people: Object.fromEntries(Object.entries(by).map(([n, x]) => [n, round(x, 1)])), hours: round(h, 1), ...(pay ? { value: Math.round(v) } : {}) };
    });
    const total = { hours: round(table.reduce((a, r) => a + r.hours, 0), 1), ...(pay ? { value: table.reduce((a, r) => a + r.value, 0) } : {}),
      people: Object.fromEntries(names.map((n) => [n, round(hours[n] || 0, 1)])) };
    const missing = pay ? Object.keys(hours).filter((n) => rates[n] == null) : [];
    return json({ sees_pay: pay, year, years, now: thisMonth(), people, months: table, total, rates_missing: missing });
  });

  // ---- Add someone by hand (before they've logged time) ----
  router.add('POST', '/api/team/person', async ({ request, env, person }) => {
    need(person, 'monitoring');
    if (!seesPay(person)) return json({ error: 'Only the owner and admins can add people here' }, 403);
    const name = String((await body(request)).name || '').trim().split(/\s+/)[0];
    if (!name) return json({ error: 'Enter a first name, as in the timesheets' }, 400);
    const n = name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
    await env.DB.prepare('INSERT OR IGNORE INTO staff_rates (name, hourly, updated_at, updated_by) VALUES (?, NULL, datetime(\'now\'), ?)').bind(n, person.email).run();
    return json({ ok: true, name: n });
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

  // ---- Hourly cost (owner and admins only) ----
  router.add('PUT', '/api/team/rate', async ({ request, env, person }) => {
    need(person, 'monitoring');
    if (!seesPay(person)) return json({ error: 'Only the owner and admins can change pay' }, 403);
    const b = await body(request);
    const name = String(b.name || '').trim();
    if (!name) return json({ error: 'Name missing' }, 400);
    const v = b.hourly === '' || b.hourly == null ? null : Number(b.hourly);
    if (v != null && !(v >= 0 && v < 1000)) return json({ error: 'Enter an hourly cost in pounds, e.g. 18.50' }, 400);
    await env.DB.prepare("INSERT INTO staff_rates (name, hourly, updated_at, updated_by) VALUES (?, ?, datetime('now'), ?) ON CONFLICT (name) DO UPDATE SET hourly = excluded.hourly, updated_at = excluded.updated_at, updated_by = excluded.updated_by")
      .bind(name, v, person.email).run();
    return json({ ok: true });
  });
}
