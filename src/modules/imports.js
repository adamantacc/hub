// Import: files are read in the browser; only the needed figures arrive here.
// Bright Manager's Full Description never leaves the browser.
import { json, body } from '../lib/http.js';
import { need } from '../auth.js';
import { classify } from '../../public/modules/parsers.js';

/** Sorts time still marked Unsorted with the current rules. Returns how many entries it sorted. */
export async function resortUnsorted(env) {
  const rules = (await env.DB.prepare('SELECT * FROM service_rules ORDER BY position').all()).results;
  const rows = (await env.DB.prepare("SELECT time_id, description FROM time_entries WHERE service = 'Unsorted'").all()).results;
  const stmt = env.DB.prepare('UPDATE time_entries SET service = ? WHERE time_id = ?');
  const updates = [];
  for (const r of rows) { const s = classify(r.description, rules); if (s) updates.push(stmt.bind(s, r.time_id)); }
  for (let i = 0; i < updates.length; i += 90) await env.DB.batch(updates.slice(i, i + 90));
  return { sorted: updates.length, left: rows.length - updates.length };
}

/** Where the original file will be kept in Drive (calendar-year folders). */
export function drivePath(clientName, year, fileName) {
  return ['Clients', clientName, String(year), fileName];
}

/** Standard file names so files are easy to find later. */
// "2026-01 QuickBooks.xlsx", or "2026-01–2026-12 Bright Manager.csv" for a file covering several months.
// Files sit straight in the client's year folder (the year the period starts); a new file for the same period replaces the old one.
export function standardName(kind, from, to, ext) {
  const period = from === to ? from : `${from}–${to}`;
  const label = { transactions: 'QuickBooks', turnover: 'Profit and Loss', audit: 'QuickBooks audit log' }[kind] || 'Bright Manager';
  return `${period} ${label}.${ext}`;
}

const nowISO = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

// Each import is logged first; its figures are tagged "import <id>" so Undo removes exactly that file's figures.
async function startLog(env, row) {
  const r = await env.DB.prepare('INSERT INTO import_log (at, person, client_id, kind, period, file_name, drive_path, result, created_client) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(nowISO(), row.person, row.client_id, row.kind, row.period, row.file_name, row.drive_path, '', row.created_client ? 1 : 0).run();
  return r.meta.last_row_id;
}
const finishLog = (env, id, result) => env.DB.prepare('UPDATE import_log SET result = ? WHERE id = ?').bind(result, id).run();

export function register(router) {
  router.add('GET', '/api/import/setup', async ({ env, person }) => {
    need(person, 'monitoring');
    const rules = (await env.DB.prepare('SELECT * FROM service_rules ORDER BY position').all()).results;
    return json({ rules });
  });

  // ---- Bright Manager time ----
  router.add('POST', '/api/import/time', async ({ request, env, person }) => {
    need(person, 'monitoring');
    const b = await body(request);
    const client = await env.DB.prepare('SELECT id, name FROM clients WHERE id = ?').bind(b.client_id).first();
    if (!client) return json({ error: 'Pick a client first' }, 400);
    const entries = Array.isArray(b.entries) ? b.entries : [];
    if (!entries.length) return json({ error: 'No time entries in the file' }, 400);

    // A Bright Manager timelogs export is the full record for its dates: it replaces the time already in the hub
    // for those dates (earlier exports use other IDs, so keeping both would count the same work twice). Asks first.
    let replaced = 0;
    if (b.replace_range && b.period_from && b.period_to) {
      const old = await env.DB.prepare("SELECT COUNT(*) AS n, SUM(minutes) AS m FROM time_entries WHERE client_id = ? AND date >= ? AND date <= ? AND time_id NOT LIKE 'bm-%'")
        .bind(client.id, b.period_from, b.period_to).first();
      if (old.n && !b.confirm) return json({ needs_confirm: true, existing: old.n, hours: Math.round((old.m || 0) / 6) / 10 });
      if (old.n) {
        const del = await env.DB.prepare("DELETE FROM time_entries WHERE client_id = ? AND date >= ? AND date <= ? AND time_id NOT LIKE 'bm-%'").bind(client.id, b.period_from, b.period_to).run();
        replaced = del.meta?.changes || 0;
      }
    }

    const existing = new Set();
    for (let i = 0; i < entries.length; i += 90) {
      const ids = entries.slice(i, i + 90).map((e) => String(e.time_id));
      const rows = (await env.DB.prepare(`SELECT time_id FROM time_entries WHERE time_id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all()).results;
      rows.forEach((r) => existing.add(r.time_id));
    }
    const fresh = entries.filter((e) => !existing.has(String(e.time_id)));
    const stmt = env.DB.prepare(
      'INSERT INTO time_entries (time_id, client_id, staff, date, minutes, rate, description, service, time_type, source_file) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const from = (b.period_from || '').slice(0, 7), to = (b.period_to || '').slice(0, 7);
    const fileName = standardName('time', from, to, 'csv');
    const path = drivePath(client.name, from.slice(0, 4), fileName);
    const logId = await startLog(env, { person: person.email, client_id: client.id, kind: 'time', period: `${b.period_from} – ${b.period_to}`, file_name: b.file_name, drive_path: path.join(' › ') });
    const tag = `import ${logId}`;
    for (let i = 0; i < fresh.length; i += 50) {
      await env.DB.batch(fresh.slice(i, i + 50).map((e) => stmt.bind(
        String(e.time_id), client.id, e.staff || null, e.date, Number(e.minutes) || 0, Number(e.rate) || null,
        (e.description || '').slice(0, 300), e.service || 'Unsorted', e.time_type || null, tag)));
    }
    const result = `${fresh.length} added, ${entries.length - fresh.length} already in the hub` + (replaced ? `, ${replaced} earlier entries replaced` : '');
    await finishLog(env, logId, result);
    const months = [...new Set(fresh.map((e) => e.date.slice(0, 7)))].sort();
    return json({ added: fresh.length, skipped: entries.length - fresh.length, drive_path: path, result, months, log_id: logId });
  });

  // ---- QuickBooks transaction list: one or many months ----
  // body: { client_id, file_name, months: [{ month, transactions, people_paid }], replace }
  router.add('POST', '/api/import/transactions', async ({ request, env, person }) => {
    need(person, 'monitoring');
    const b = await body(request);
    const client = await env.DB.prepare('SELECT id, name FROM clients WHERE id = ?').bind(b.client_id).first();
    if (!client) return json({ error: 'Client not found' }, 400);
    const months = (Array.isArray(b.months) ? b.months : []).filter((m) => /^\d{4}-\d{2}$/.test(m.month || ''));
    if (!months.length) return json({ error: 'No months found in the file' }, 400);
    months.sort((x, y) => x.month.localeCompare(y.month));
    const from = months[0].month, to = months[months.length - 1].month;

    const existing = (await env.DB.prepare(
      'SELECT month, transactions, tx_manual FROM monthly_figures WHERE client_id = ? AND month >= ? AND month <= ? AND transactions IS NOT NULL'
    ).bind(client.id, from, to).all()).results;
    const clash = existing.filter((e) => months.some((m) => m.month === e.month && Number(m.transactions) !== e.transactions));
    const typed = clash.filter((e) => e.tx_manual).length;
    if (clash.length && !b.replace) return json({ needs_confirm: true, clash: clash.map((e) => e.month), typed });

    const ext = (b.file_name || '').split('.').pop() || 'xlsx';
    const period = from === to ? from : `${from} to ${to}`;
    const fileName = standardName('transactions', from, to, ext);
    const path = drivePath(client.name, from.slice(0, 4), fileName);
    const logId = await startLog(env, { person: person.email, client_id: client.id, kind: 'transactions', period, file_name: b.file_name, drive_path: path.join(' › ') });
    const tag = `import ${logId}`;
    const stmt = env.DB.prepare(
      `INSERT INTO monthly_figures (client_id, month, transactions, people_paid, source_file) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (client_id, month) DO UPDATE SET transactions = excluded.transactions, people_paid = excluded.people_paid, source_file = excluded.source_file, tx_manual = 0`
    );
    for (let i = 0; i < months.length; i += 50) {
      await env.DB.batch(months.slice(i, i + 50).map((m) => stmt.bind(client.id, m.month, Number(m.transactions) || 0, Number(m.people_paid) || 0, tag)));
    }
    const total = months.reduce((a, m) => a + (Number(m.transactions) || 0), 0);
    const result = months.length === 1
      ? `${total} transactions`
      : `${months.length} months, ${total} transactions` + (clash.length ? ` (${clash.length} months replaced)` : '');
    await finishLog(env, logId, result);
    return json({ ok: true, drive_path: path, result, months: months.map((m) => m.month), log_id: logId });
  });

  // ---- QuickBooks Profit and Loss: turnover for one or many months ----
  // body: { client_id, file_name, months: [{ month, turnover }], replace }
  router.add('POST', '/api/import/turnover', async ({ request, env, person }) => {
    need(person, 'monitoring');
    const b = await body(request);
    const client = await env.DB.prepare('SELECT id, name FROM clients WHERE id = ?').bind(b.client_id).first();
    if (!client) return json({ error: 'Client not found' }, 400);
    const months = (Array.isArray(b.months) ? b.months : []).filter((m) => /^\d{4}-\d{2}$/.test(m.month || '') && Number.isFinite(Number(m.turnover)));
    if (!months.length) return json({ error: 'No months found in the file' }, 400);
    months.sort((x, y) => x.month.localeCompare(y.month));
    const from = months[0].month, to = months[months.length - 1].month;
    const existing = (await env.DB.prepare('SELECT month, turnover FROM monthly_figures WHERE client_id = ? AND month >= ? AND month <= ? AND turnover IS NOT NULL')
      .bind(client.id, from, to).all()).results;
    const clash = existing.filter((e) => months.some((m) => m.month === e.month && Math.abs(Number(m.turnover) - e.turnover) >= 0.01));
    if (clash.length && !b.replace) return json({ needs_confirm: true, clash: clash.map((e) => e.month) });

    const ext = (b.file_name || '').split('.').pop() || 'xlsx';
    const fileName = standardName('turnover', from, to, ext);
    const path = drivePath(client.name, from.slice(0, 4), fileName);
    const period = from === to ? from : `${from} to ${to}`;
    const logId = await startLog(env, { person: person.email, client_id: client.id, kind: 'turnover', period, file_name: b.file_name, drive_path: path.join(' › ') });
    const tag = `import ${logId}`;
    const stmts = months.flatMap((m) => [
      env.DB.prepare('INSERT INTO monthly_figures (client_id, month) VALUES (?, ?) ON CONFLICT (client_id, month) DO NOTHING').bind(client.id, m.month),
      env.DB.prepare('UPDATE monthly_figures SET turnover = ?, turnover_source = ? WHERE client_id = ? AND month = ?').bind(Number(m.turnover), tag, client.id, m.month),
    ]);
    for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));
    const result = `turnover for ${months.length} ${months.length === 1 ? 'month' : 'months'}` + (clash.length ? ` (${clash.length} replaced)` : '');
    await finishLog(env, logId, result);
    return json({ ok: true, drive_path: path, result, months: months.map((m) => m.month), log_id: logId });
  });

  // ---- QuickBooks audit log: time worked in QuickBooks (worked out in the browser) ----
  // Who counts as staff: one list for all clients, kept in settings.
  const getList = async (env, key) => JSON.parse((await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first())?.value || '[]');
  router.add('GET', '/api/import/qb-users', async ({ env, person }) => {
    need(person, 'monitoring');
    return json({ staff: await getList(env, 'qb_staff'), ignore: await getList(env, 'qb_ignore') });
  });
  router.add('POST', '/api/import/qb-users', async ({ request, env, person }) => {
    need(person, 'monitoring');
    const b = await body(request);
    const staff = new Set(await getList(env, 'qb_staff')), ignore = new Set(await getList(env, 'qb_ignore'));
    for (const n of b.staff || []) { staff.add(String(n)); ignore.delete(String(n)); }
    for (const n of b.ignore || []) { ignore.add(String(n)); staff.delete(String(n)); }
    await env.DB.batch([
      env.DB.prepare("INSERT INTO settings (key, value) VALUES ('qb_staff', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(JSON.stringify([...staff].sort())),
      env.DB.prepare("INSERT INTO settings (key, value) VALUES ('qb_ignore', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(JSON.stringify([...ignore].sort())),
    ]);
    return json({ ok: true });
  });
  // body: { client_id, file_name, from, to, rows: [{ month, staff, minutes, sessions }] }
  // The log is complete for its period, so it replaces any QuickBooks time already saved for those months.
  router.add('POST', '/api/import/audit', async ({ request, env, person }) => {
    need(person, 'monitoring');
    const b = await body(request);
    const client = await env.DB.prepare('SELECT id, name FROM clients WHERE id = ?').bind(b.client_id).first();
    if (!client) return json({ error: 'Client not found' }, 400);
    const from = String(b.from || ''), to = String(b.to || '');
    if (!/^\d{4}-\d{2}$/.test(from) || !/^\d{4}-\d{2}$/.test(to)) return json({ error: 'No period in the audit log' }, 400);
    const rows = (Array.isArray(b.rows) ? b.rows : []).filter((r) => /^\d{4}-\d{2}$/.test(r.month || '') && r.staff && Number(r.minutes) >= 0);
    const fileName = standardName('audit', from, to, 'csv');
    const path = drivePath(client.name, from.slice(0, 4), fileName);
    const logId = await startLog(env, { person: person.email, client_id: client.id, kind: 'audit', period: from === to ? from : `${from} to ${to}`, file_name: b.file_name, drive_path: path.join(' › ') });
    const tag = `import ${logId}`;
    const stmts = [env.DB.prepare('DELETE FROM qb_time WHERE client_id = ? AND month >= ? AND month <= ?').bind(client.id, from, to),
      ...rows.map((r) => env.DB.prepare('INSERT INTO qb_time (client_id, month, staff, service, minutes, sessions, source) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(client.id, r.month, String(r.staff), String(r.service || 'Unsorted'), Number(r.minutes), Math.round(Number(r.sessions)) || 0, tag))];
    for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));
    const hours = rows.reduce((a, r) => a + Number(r.minutes), 0) / 60;
    const staff = [...new Set(rows.map((r) => r.staff))];
    const result = `${Math.round(hours * 10) / 10} h in QuickBooks by ${staff.length} ${staff.length === 1 ? 'person' : 'people'}`;
    await finishLog(env, logId, result);
    return json({ ok: true, drive_path: path, result, months: [...new Set(rows.map((r) => r.month))].sort(), log_id: logId });
  });

  // ---- Same person, different names (Settings): { "tatsiana": "Tatyana", … } by first name ----
  router.add('GET', '/api/people-aliases', async ({ env, person }) => {
    need(person, 'monitoring');
    return json({ aliases: JSON.parse((await env.DB.prepare("SELECT value FROM settings WHERE key = 'people_aliases'").first())?.value || '{}') });
  });
  router.add('PUT', '/api/people-aliases', async ({ request, env, person }) => {
    need(person, 'settings');
    const b = await body(request);
    const out = {};
    for (const x of Array.isArray(b.aliases) ? b.aliases : []) {
      const from = String(x.from || '').trim().split(/\s+/)[0].toLowerCase(), to = String(x.to || '').trim();
      if (from && to) out[from] = to;
    }
    await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('people_aliases', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(out)).run();
    return json({ ok: true });
  });

  // ---- Bulk import of earlier files (made by tools/bulk-import.mjs on someone's computer) ----
  // Step 1: which companies are already in the hub? body: { companies: [{ name, other_names }] }
  router.add('POST', '/api/import/bulk/check', async ({ request, env, person }) => {
    need(person, 'settings');
    const b = await body(request);
    const clients = (await env.DB.prepare('SELECT id, name FROM clients').all()).results;
    const k = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(ltd|limited|llp|plc|uk)\b/g, '').replace(/\s+/g, '');
    const byKey = new Map(clients.map((c) => [k(c.name), c]));
    const matches = (b.companies || []).map((co) => {
      const hit = [co.name, ...(co.other_names || [])].map((n) => byKey.get(k(n))).find(Boolean);
      return hit ? { id: hit.id, name: hit.name } : null;
    });
    return json({ matches });
  });

  // Step 2: one company at a time. body: { company: { name, months: { 'YYYY-MM': { transactions, people_paid, turnover } }, time_entries }, client_id? }
  // Only empty months are filled: nothing already in the hub (imported or typed) is overwritten.
  router.add('POST', '/api/import/bulk/company', async ({ request, env, person }) => {
    need(person, 'settings');
    const { company, client_id } = await body(request);
    const name = String(company?.name || '').trim();
    if (!name) return json({ error: 'Company without a name' }, 400);
    let client = client_id ? await env.DB.prepare('SELECT id, name FROM clients WHERE id = ?').bind(client_id).first() : null;
    let created = false;
    if (!client) {
      const last = await env.DB.prepare("SELECT id FROM clients WHERE id LIKE 'C%' ORDER BY CAST(substr(id,2) AS INTEGER) DESC LIMIT 1").first();
      client = { id: 'C' + String((Number(last?.id?.slice(1)) || 0) + 1).padStart(3, '0'), name };
      await env.DB.prepare('INSERT INTO clients (id, name) VALUES (?, ?)').bind(client.id, name).run();
      created = true;
    }
    const months = Object.entries(company.months || {}).filter(([m]) => /^\d{4}-\d{2}$/.test(m)).sort(([a], [b]) => a.localeCompare(b));
    const entries = (company.time_entries || []).filter((e) => e.time_id && /^\d{4}-\d{2}-\d{2}$/.test(e.date || ''));
    const allMonths = [...months.map(([m]) => m), ...entries.map((e) => e.date.slice(0, 7))].sort();
    const period = allMonths.length ? (allMonths[0] === allMonths[allMonths.length - 1] ? allMonths[0] : `${allMonths[0]} to ${allMonths[allMonths.length - 1]}`) : '';
    const logId = await startLog(env, { person: person.email, client_id: client.id, kind: 'bulk', period, file_name: 'hub-import.json', drive_path: '', created_client: created });
    const tag = `import ${logId}`;

    let tx = 0, to = 0, te = 0;
    const stmts = [];
    for (const [m, f] of months) {
      stmts.push(env.DB.prepare('INSERT INTO monthly_figures (client_id, month) VALUES (?, ?) ON CONFLICT (client_id, month) DO NOTHING').bind(client.id, m));
      if (f.transactions != null) stmts.push(['tx', env.DB.prepare('UPDATE monthly_figures SET transactions = ?, people_paid = ?, source_file = ? WHERE client_id = ? AND month = ? AND transactions IS NULL')
        .bind(Math.round(Number(f.transactions)) || 0, Math.round(Number(f.people_paid)) || 0, tag, client.id, m)]);
      if (f.turnover != null) stmts.push(['to', env.DB.prepare('UPDATE monthly_figures SET turnover = ?, turnover_source = ? WHERE client_id = ? AND month = ? AND turnover IS NULL')
        .bind(Number(f.turnover) || 0, tag, client.id, m)]);
    }
    const ins = env.DB.prepare('INSERT OR IGNORE INTO time_entries (time_id, client_id, staff, date, minutes, rate, description, service, time_type, source_file) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const e of entries) stmts.push(['te', ins.bind(String(e.time_id), client.id, e.staff || null, e.date, Number(e.minutes) || 0, Number(e.rate) || null,
      String(e.description || '').slice(0, 300), e.service || 'Unsorted', e.time_type || null, tag)]);
    for (let i = 0; i < stmts.length; i += 90) {
      const chunk = stmts.slice(i, i + 90);
      const rs = await env.DB.batch(chunk.map((x) => (Array.isArray(x) ? x[1] : x)));
      chunk.forEach((x, j) => {
        if (!Array.isArray(x)) return;
        const n = rs[j].meta?.changes || 0;
        if (x[0] === 'tx') tx += n; else if (x[0] === 'to') to += n; else te += n;
      });
    }
    const pl = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const parts = [tx && pl(tx, 'month of transactions', 'months of transactions'), to && pl(to, 'month of turnover', 'months of turnover'), te && pl(te, 'time entry', 'time entries')].filter(Boolean);
    const result = (parts.join(', ') || 'nothing new') + (created ? ' · new client' : '');
    await finishLog(env, logId, result);
    return json({ ok: true, client_id: client.id, created, result, log_id: logId });
  });

  // ---- Undo an import: removes exactly what that file added; figures typed by hand stay ----
  router.add('POST', '/api/clients/:id/imports/:log/undo', async ({ env, params, person }) => {
    need(person, 'monitoring');
    const l = await env.DB.prepare('SELECT * FROM import_log WHERE id = ? AND client_id = ?').bind(params.log, params.id).first();
    if (!l) return json({ error: 'Import not found' }, 404);
    if (l.undone_at) return json({ error: 'Already undone' }, 400);
    const tag = `import ${l.id}`;
    const fileName = (l.drive_path || '').split(' › ').pop(); // imports made before tagging
    let removed = 0;
    if (l.kind === 'audit') {
      const x = await env.DB.prepare('DELETE FROM qb_time WHERE client_id = ? AND source = ?').bind(params.id, tag).run();
      removed = x.meta?.changes || 0;
    } else if (l.kind === 'turnover') {
      const x = await env.DB.prepare('UPDATE monthly_figures SET turnover = NULL, turnover_source = NULL WHERE client_id = ? AND turnover_source = ?').bind(params.id, tag).run();
      removed = x.meta?.changes || 0;
    } else if (l.kind === 'bulk') {
      const rs = await env.DB.batch([
        env.DB.prepare('UPDATE monthly_figures SET transactions = NULL, people_paid = NULL, source_file = NULL WHERE client_id = ? AND source_file = ? AND tx_manual = 0').bind(params.id, tag),
        env.DB.prepare('UPDATE monthly_figures SET turnover = NULL, turnover_source = NULL WHERE client_id = ? AND turnover_source = ?').bind(params.id, tag),
        env.DB.prepare('DELETE FROM time_entries WHERE client_id = ? AND source_file = ?').bind(params.id, tag),
      ]);
      removed = rs.reduce((a, x) => a + (x.meta?.changes || 0), 0);
      // A client this import added goes too, if nothing else has been added to it since.
      if (l.created_client) {
        const left = await env.DB.prepare(`SELECT
            (SELECT COUNT(*) FROM monthly_figures WHERE client_id = ?1 AND (transactions IS NOT NULL OR turnover IS NOT NULL OR hours_manual IS NOT NULL)) +
            (SELECT COUNT(*) FROM time_entries WHERE client_id = ?1) + (SELECT COUNT(*) FROM fees WHERE client_id = ?1) AS n`).bind(params.id).first();
        if (!left.n) {
          await env.DB.batch([
            env.DB.prepare('DELETE FROM monthly_figures WHERE client_id = ?').bind(params.id),
            env.DB.prepare('UPDATE import_log SET undone_at = ? WHERE id = ?').bind(new Date().toISOString().slice(0, 10), l.id),
            env.DB.prepare('DELETE FROM clients WHERE id = ?').bind(params.id),
          ]);
          return json({ ok: true, removed, client_removed: true });
        }
      }
    } else if (l.kind === 'time') {
      const r = await env.DB.prepare('DELETE FROM time_entries WHERE client_id = ? AND source_file IN (?, ?)').bind(params.id, tag, fileName).run();
      removed = r.meta?.changes || 0;
    } else {
      const r = await env.DB.prepare('UPDATE monthly_figures SET transactions = NULL, people_paid = NULL, source_file = NULL WHERE client_id = ? AND source_file IN (?, ?) AND tx_manual = 0')
        .bind(params.id, tag, fileName).run();
      removed = r.meta?.changes || 0;
    }
    await env.DB.prepare('UPDATE import_log SET undone_at = ? WHERE id = ?').bind(new Date().toISOString().slice(0, 10), l.id).run();
    return json({ ok: true, removed });
  });

  // Imports for one client (shown on the client page).
  router.add('GET', '/api/clients/:id/imports', async ({ env, person, params }) => {
    need(person, 'monitoring');
    const rows = (await env.DB.prepare(
      `SELECT l.*, p.name AS person_name FROM import_log l LEFT JOIN people p ON p.email = l.person
       WHERE l.client_id = ? ORDER BY l.id DESC LIMIT 200`
    ).bind(params.id).all()).results;
    return json({ log: rows });
  });

  // ---- Service rules (sorting time into services) ----
  router.add('PUT', '/api/rules', async ({ request, env, person }) => {
    need(person, 'settings');
    const { rules } = await body(request);
    if (!Array.isArray(rules)) return json({ error: 'No rules' }, 400);
    const clean = rules.map((r, i) => ({ position: (i + 1) * 10, pattern: String(r.pattern || '').trim(), service: String(r.service || '').trim() }))
      .filter((r) => r.pattern && r.service);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM service_rules'),
      ...clean.map((r) => env.DB.prepare('INSERT INTO service_rules (position, pattern, service) VALUES (?, ?, ?)').bind(r.position, r.pattern, r.service)),
    ]);
    // New rules apply straight away to time that is still Unsorted (no need to drop the files again).
    return json({ ok: true, ...(await resortUnsorted(env)) });
  });
}
