// Clients: one list. Each row is the client's name and, for people with fee access, its status: every point
// from the client card's To do, or "All good". Click a row to open the client card.
import { api, h, store } from '../lib.js';
import { ENTITY, clientName } from './format.js';
import { canSee } from '../app.js';

// Status tags: every point from the client card's To do, coloured the same way, plus a new or kept fee.
const LEVEL = { red: 'red', amber: 'amber', blue: 'blue', grey: 'grey', note: 'grey' };
const SHORT = { 'Add the current fee in the month table': 'Add fee' };

export default {
  id: 'clients',
  title: 'Clients',
  section: '',
  needs: 'clients',
  async render(el) {
    const fees = canSee('monitoring');
    const [data, ov] = await Promise.all([api('/api/clients'), fees ? api('/api/overview') : null]);
    const status = Object.fromEntries((ov?.clients || []).map((c) => [c.id, c]));
    const tagsOf = (c) => {
      const s = status[c.id];
      if (!s) return [];
      const out = [];
      if (s.health.level === 'actioned' || s.health.level === 'reviewed') out.push({ cls: s.health.level === 'actioned' ? 'blue' : 'grey', text: s.health.label, title: s.health.reasons.join('\n') });
      for (const a of s.actions || []) out.push({ cls: LEVEL[a.level] || 'grey', text: SHORT[a.text] || a.text });
      return out;
    };
    const rows0 = data.clients.map((c) => ({ ...c, tags: tagsOf(c) }));

    const state = store.get('clients.v2', { q: '', entity: '', show: '' });
    const save = () => store.set('clients.v2', state);
    const title = h('span.title-count');
    el.append(h('div.page-head', h('h1.page-title', 'Clients', title)));
    const search = h('input.input.search', { placeholder: 'Search clients', value: state.q, oninput: () => ((state.q = search.value), save(), draw()) });
    const entity = h('select.input', { onchange: () => ((state.entity = entity.value), save(), draw()) },
      h('option', { value: '' }, 'Both firms'),
      Object.entries(ENTITY).map(([k, v]) => h('option', { value: k, selected: state.entity === k }, v)));
    const show = fees ? h('select.input', { onchange: () => ((state.show = show.value), save(), draw()) },
      h('option', { value: '' }, 'All clients'),
      h('option', { value: 'attention', selected: state.show === 'attention' }, 'Needs attention'),
      h('option', { value: 'good', selected: state.show === 'good' }, 'All good')) : null;
    el.append(h('div.toolbar', search, entity, show));
    const wrap = h('div.table-wrap');
    el.append(wrap);

    function draw() {
      const q = state.q.trim().toLowerCase();
      const rows = rows0.filter((c) =>
        (!q || [c.name, c.contact_name, c.contact_email].some((v) => (v || '').toLowerCase().includes(q))) &&
        (!state.entity || c.entity === state.entity) &&
        (state.show !== 'attention' || c.tags.length) &&
        (state.show !== 'good' || (!c.tags.length && status[c.id])))
        .sort((a, b) => clientName(a.name).localeCompare(clientName(b.name)));
      title.textContent = String(rows.length);
      // Row: the client's name, then its status right next to it: every point that needs doing, or "All good".
      const head = h('tr', h('th', 'Client'), fees ? h('th', 'Status') : null);
      const body = rows.map((c) => h('tr.row-link', { onclick: () => (location.hash = `#/${fees ? 'monitor' : 'client'}?id=${c.id}`) },
        h('td.client-name', clientName(c.name), c.status && c.status !== 'Active' ? h('span.muted', ` · ${c.status}`) : null),
        fees ? h('td.client-tags', c.tags.length
          ? c.tags.map((t) => h(`span.flag.todo-tag.${t.cls}`, { title: t.title || null }, t.text))
          : status[c.id] ? h('span.flag.todo-tag.green', { title: 'The fee fits the work and everything is up to date' }, 'All good') : null) : null));
      wrap.replaceChildren(rows.length ? h('table.client-list', h('thead', head), h('tbody', body)) : h('p.empty', 'No clients match.'));
    }
    draw();
  },
};
