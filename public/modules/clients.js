// Client list: the directory. Short information about every client; click to open the client page.
import { api, h, store, sortRows } from '../lib.js';
import { ENTITY } from './format.js';

export default {
  id: 'clients',
  title: 'Client list',
  section: 'Clients',
  needs: 'clients',
  async render(el) {
    const data = await api('/api/clients');
    const state = store.get('clients.list', { q: '', entity: '', sort: 'name', dir: 'asc' });
    const save = () => store.set('clients.list', state);

    el.append(h('div.page-head', h('h1.page-title', 'Clients', h('span.title-count', String(data.clients.length)))));
    const search = h('input.input.search', { placeholder: 'Search name or contact', value: state.q, oninput: () => ((state.q = search.value), save(), draw()) });
    const entity = h('select.input', { onchange: () => ((state.entity = entity.value), save(), draw()) },
      h('option', { value: '' }, 'Both firms'),
      Object.entries(ENTITY).map(([k, v]) => h('option', { value: k, selected: state.entity === k }, v)));
    el.append(h('div.toolbar', search, entity));
    const wrap = h('div.table-wrap');
    el.append(wrap);

    const cols = [['name', 'Client'], ['type', 'Type'], ['entity', 'Firm'], ['billing', 'Billing'], ['currencies', 'Currencies'], ['contact', 'Works on it'], ['contact_name', 'Client contact'], ['status', 'Status']];

    function draw() {
      const q = state.q.trim().toLowerCase();
      let rows = data.clients.filter((c) =>
        (!q || [c.name, c.contact_name, c.contact_email].some((v) => (v || '').toLowerCase().includes(q))) &&
        (!state.entity || c.entity === state.entity));
      rows = sortRows(rows, state.sort, state.dir);
      const head = h('tr', cols.map(([k, label]) => h('th.sortable', {
        class: state.sort === k ? 'on' : null,
        onclick: () => { state.dir = state.sort === k && state.dir === 'asc' ? 'desc' : 'asc'; state.sort = k; save(); draw(); },
      }, label)));
      const body = rows.map((c) => h('tr.row-link', { onclick: () => (location.hash = `#/client?id=${c.id}`) },
        h('td.client-name', c.name),
        h('td.cat', c.type || '—'),
        h('td.cat', { title: ENTITY[c.entity] || '' }, c.entity || '—'),
        h('td.cat', c.billing || '—'),
        h('td.cat', c.currencies ? c.currencies.split(',').join(' · ') : '—'),
        h('td.cat', c.contact || '—'),
        h('td', c.contact_name || h('span.muted', '—'), c.contact_email ? h('div.person-email', c.contact_email) : null),
        h('td', c.status === 'Active' ? h('span.tag.mint', 'Active') : h('span.tag.grey', c.status || '—'))));
      wrap.replaceChildren(rows.length ? h('table', h('thead', head), h('tbody', body)) : h('p.empty', 'No clients match.'));
    }
    draw();
  },
};
