// Price list: hourly rates, packages with what each includes, separate services, extras, software, one-off services. Everyone with Pricing sees it; owner and admin edit it.
import { json, body } from '../lib/http.js';
import { need } from '../auth.js';

/** The prices the hub calculates with. */
export async function priceBasics(env) {
  const rows = (await env.DB.prepare('SELECT key, price FROM price_items WHERE key IS NOT NULL').all()).results;
  const by = Object.fromEntries(rows.map((r) => [r.key, r.price]));
  return { standard: by.rate_standard ?? 100, discounted: by.rate_discounted ?? 75, minimum: by.minimum_fee ?? 120, software: by.software_qb ?? null,
    threshold: by.turnover_threshold ?? null, uplift: by.turnover_uplift ?? 0 };
}

const SECTIONS = ['rates', 'packages', 'included', 'separate', 'addons', 'software', 'oneoff'];
const DEFAULT_UNIT = { oneoff: 'one-off', separate: 'per month', included: 'per month' };
const NUMBERS = ['tx_from', 'tx_to', 'hours', 'employees', 'subcontractors'];

function lastComplete12() {
  const d = new Date(); const months = [];
  for (let i = 1; i <= 12; i++) { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)); months.push(x.toISOString().slice(0, 7)); }
  return [months[11], months[0]];
}

export function register(router) {
  router.add('GET', '/api/prices', async ({ env, person }) => {
    need(person, 'monitoring');
    const items = (await env.DB.prepare('SELECT * FROM price_items ORDER BY section, position, id').all()).results;
    // How many clients fit each package now: average transactions a month over the last 12 complete months.
    const [from, to] = lastComplete12();
    const avgs = (await env.DB.prepare(
      'SELECT client_id, AVG(transactions) AS a FROM monthly_figures WHERE month >= ? AND month <= ? AND transactions IS NOT NULL GROUP BY client_id'
    ).bind(from, to).all()).results;
    for (const p of items.filter((x) => x.section === 'packages')) {
      p.clients = avgs.filter((c) => Math.round(c.a) >= (p.tx_from ?? 0) && (p.tx_to == null || Math.round(c.a) <= p.tx_to)).length;
    }
    const includes = (await env.DB.prepare('SELECT package_id, service_id, value FROM package_includes').all()).results;
    return json({ items, includes, can_edit: person.sections.includes('settings'), period: { from, to }, clients_with_data: avgs.length });
  });

  router.add('POST', '/api/prices', async ({ request, env, person }) => {
    need(person, 'settings');
    const b = await body(request);
    if (!SECTIONS.includes(b.section) || !String(b.name || '').trim()) return json({ error: 'Enter a name' }, 400);
    const last = await env.DB.prepare('SELECT MAX(position) AS p FROM price_items WHERE section = ?').bind(b.section).first();
    const res = await env.DB.prepare('INSERT INTO price_items (section, name, unit, note, position) VALUES (?, ?, ?, ?, ?)')
      .bind(b.section, b.name.trim(), b.unit || DEFAULT_UNIT[b.section] || 'per month', b.note || null, (last?.p || 0) + 10).run();
    const id = res.meta?.last_row_id;
    // A new package starts with nothing ticked; a new service starts not included anywhere. Both are filled in on the page.
    return json({ ok: true, id });
  });

  // What a package includes: 'yes', 'no', or a limit (a number, or text like 'agreed').
  router.add('PUT', '/api/prices/includes', async ({ request, env, person }) => {
    need(person, 'settings');
    const b = await body(request);
    const value = String(b.value ?? '').trim();
    if (!b.package_id || !b.service_id || !value) return json({ error: 'Choose what is included' }, 400);
    if (value.length > 40) return json({ error: 'Keep the limit short' }, 400);
    await env.DB.prepare('INSERT INTO package_includes (package_id, service_id, value) VALUES (?, ?, ?) ON CONFLICT(package_id, service_id) DO UPDATE SET value = excluded.value')
      .bind(Number(b.package_id), Number(b.service_id), value).run();
    return json({ ok: true });
  });

  router.add('PUT', '/api/prices/:id', async ({ request, env, params, person }) => {
    need(person, 'settings');
    const b = await body(request);
    const item = await env.DB.prepare('SELECT * FROM price_items WHERE id = ?').bind(params.id).first();
    if (!item) return json({ error: 'Not found' }, 404);
    const sets = [], vals = [];
    if ('price' in b) {
      const v = b.price === '' || b.price == null ? null : Number(String(b.price).replace(/[£,\s]/g, ''));
      if (v != null && !(v >= 0)) return json({ error: 'Enter a price in £' }, 400);
      if (v == null && item.key) return json({ error: 'This price is needed by the hub' }, 400);
      sets.push('price = ?'); vals.push(v);
    }
    for (const k of NUMBERS) if (k in b) {
      const v = b[k] === '' || b[k] == null ? null : Number(b[k]);
      if (v != null && !(v >= 0)) return json({ error: 'Enter a number' }, 400);
      sets.push(`${k} = ?`); vals.push(v);
    }
    for (const k of ['name', 'unit', 'note', 'counted_from']) if (k in b) { sets.push(`${k} = ?`); vals.push(String(b[k] ?? '').trim() || null); }
    if (sets.length) await env.DB.prepare(`UPDATE price_items SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, item.id).run();
    return json({ ok: true });
  });

  router.add('DELETE', '/api/prices/:id', async ({ env, params, person }) => {
    need(person, 'settings');
    const item = await env.DB.prepare('SELECT * FROM price_items WHERE id = ?').bind(params.id).first();
    if (!item) return json({ error: 'Not found' }, 404);
    if (item.key) return json({ error: 'This line is needed by the hub' }, 400);
    await env.DB.prepare('DELETE FROM price_items WHERE id = ?').bind(item.id).run();
    await env.DB.prepare('DELETE FROM package_includes WHERE package_id = ? OR service_id = ?').bind(item.id, item.id).run();
    return json({ ok: true });
  });
}
