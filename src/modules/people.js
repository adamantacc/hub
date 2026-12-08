// Settings: who can use the hub and which sections they see. Owner and admin only.
import { json, body } from '../lib/http.js';
import { need, SECTIONS } from '../auth.js';

const ROLES = ['owner', 'admin', 'staff'];

export function register(router) {
  router.add('GET', '/api/people', async ({ env, person }) => {
    need(person, 'settings');
    const people = (await env.DB.prepare('SELECT * FROM people ORDER BY active DESC, name').all()).results
      .map((p) => ({ ...p, sections: JSON.parse(p.sections || '[]') }));
    const rate = await env.DB.prepare("SELECT value FROM settings WHERE key = 'charge_rate'").first();
    return json({ people, sections: SECTIONS, charge_rate: Number(rate?.value) || 75 });
  });

  router.add('POST', '/api/people', async ({ request, env, person }) => {
    need(person, 'settings');
    const b = await body(request);
    const email = String(b.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'Enter a valid email' }, 400);
    if (!String(b.name || '').trim()) return json({ error: 'Enter a name' }, 400);
    const exists = await env.DB.prepare('SELECT 1 FROM people WHERE email = ?').bind(email).first();
    if (exists) return json({ error: 'This person is already in the list' }, 400);
    await env.DB.prepare('INSERT INTO people (email, name, role, sections) VALUES (?, ?, ?, ?)')
      .bind(email, b.name.trim(), 'staff', '[]').run();
    return json({ ok: true });
  });

  router.add('PUT', '/api/people/:email', async ({ request, env, params, person }) => {
    need(person, 'settings');
    const b = await body(request);
    const target = await env.DB.prepare('SELECT * FROM people WHERE email = ?').bind(params.email).first();
    if (!target) return json({ error: 'Person not found' }, 404);
    // Only the owner can change the owner, and nobody can lock themselves out.
    if (target.role === 'owner' && person.role !== 'owner') return json({ error: 'Only the owner can change the owner' }, 403);
    if (target.email === person.email && ('role' in b || b.active === 0)) return json({ error: 'You can’t change your own role or switch yourself off' }, 400);
    if ('role' in b && !ROLES.includes(b.role)) return json({ error: 'Unknown role' }, 400);
    if (b.role === 'owner' && person.role !== 'owner') return json({ error: 'Only the owner can make someone owner' }, 403);
    const keys = SECTIONS.map((s) => s.key);
    const sets = [], vals = [];
    if ('role' in b) (sets.push('role = ?'), vals.push(b.role));
    if ('sections' in b) (sets.push('sections = ?'), vals.push(JSON.stringify((b.sections || []).filter((k) => keys.includes(k)))));
    if ('active' in b) (sets.push('active = ?'), vals.push(b.active ? 1 : 0));
    if ('name' in b && String(b.name).trim()) (sets.push('name = ?'), vals.push(String(b.name).trim()));
    if (sets.length) await env.DB.prepare(`UPDATE people SET ${sets.join(', ')} WHERE email = ?`).bind(...vals, params.email).run();
    // Later: ticking "Pricing" will also share that Drive file with the person.
    return json({ ok: true });
  });

  router.add('PUT', '/api/settings/charge-rate', async ({ request, env, person }) => {
    need(person, 'settings');
    const { value } = await body(request);
    const v = Number(value);
    if (!(v > 0)) return json({ error: 'Enter an hourly rate' }, 400);
    await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('charge_rate', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(String(v)).run();
    return json({ ok: true });
  });
}
