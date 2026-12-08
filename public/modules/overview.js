// Pricing › Client fees: every client for the last 12 months, with one health status each.
import { api, h, store, sortRows } from '../lib.js';
import { money, num, pct, monthName, ENTITY } from './format.js';

export const HEALTH = {
  red: 'Raise fee', amber: 'Check fee', green: 'Fee OK', actioned: 'New fee agreed', reviewed: 'Fee kept',
};

export default {
  id: 'overview',
  title: 'Client fees',
  section: 'Pricing',
  needs: 'monitoring',
  async render(el) {
    const data = await api('/api/overview');
    const state = store.get('overview.v3', { q: '', entity: '', health: '', sort: 'health_rank', dir: 'asc' });
    const save = () => store.set('overview.v3', state);

    el.append(h('div.page-head', h('h1.page-title', 'Client fees', h('span.title-count', String(data.clients.length)))));
    const search = h('input.input.search', { placeholder: 'Search clients', value: state.q, oninput: () => ((state.q = search.value), save(), draw()) });
    const entity = h('select.input', { onchange: () => ((state.entity = entity.value), save(), draw()) },
      h('option', { value: '' }, 'Both firms'),
      Object.entries(ENTITY).map(([k, v]) => h('option', { value: k, selected: state.entity === k }, v)));
    const health = h('select.input', { onchange: () => ((state.health = health.value), save(), draw()) },
      h('option', { value: '' }, 'Any fee status'),
      Object.entries(HEALTH).map(([k, v]) => h('option', { value: k, selected: state.health === k }, v)));
    const counts = h('div.health-counts');
    el.append(h('div.toolbar', search, entity, health, counts));
    const wrap = h('div.table-wrap');
    el.append(wrap);

    const cols = [
      ['name', 'Client'], ['transactions', 'Transactions', 'r'], ['hours', 'Time spent', 'r'], ['turnover', 'Turnover', 'r'],
      ['charge', 'Charged / month', 'r'], ['health_rank', 'Fee'], ['data', 'Data'],
    ];
    const withChange = (value, change) => h('span', value, change == null ? null : h('span.chg', ` ${pct(change)}`));
    const by = {};
    for (const c of data.clients) by[c.health.level] = (by[c.health.level] || 0) + 1;
    counts.append(...['red', 'amber', 'green'].filter((k) => by[k]).map((k) => h(`span.dot-count.${k}`, `${HEALTH[k]}: ${by[k]}`)));

    function draw() {
      const q = state.q.trim().toLowerCase();
      let rows = data.clients.filter((c) => (!q || c.name.toLowerCase().includes(q)) && (!state.entity || c.entity === state.entity) && (!state.health || c.health.level === state.health));
      rows = sortRows(rows, state.sort, state.dir);
      const head = h('tr', cols.map(([k, label, cls]) => h('th.sortable', {
        class: [cls, state.sort === k && 'on'].filter(Boolean).join(' ') || null,
        onclick: () => { state.dir = state.sort === k && state.dir === 'asc' ? 'desc' : 'asc'; state.sort = k; save(); draw(); },
      }, label)));
      const body = rows.map((c) => h('tr.row-link', { onclick: () => (location.hash = `#/monitor?id=${c.id}`) },
        h('td.client-name', c.name),
        h('td.r', c.transactions == null ? '—' : withChange(num(c.transactions), c.transactions_change)),
        h('td.r', withChange(`${num(c.hours, 1)} h`, c.hours_change)),
        h('td.r', c.turnover == null ? '—' : withChange(money(c.turnover), c.turnover_change)),
        h('td.r', c.charge == null ? '—' : money(c.charge)),
        h('td', h(`span.health.${c.health.level}`, { title: c.health.reasons.join('\n') || 'The fee is right for the work' }, c.health.label)),
        h('td.data-cell', c.data === 'add' ? h('span.add-data', 'Add data') : h('span.complete', 'Up to date'))));
      wrap.replaceChildren(rows.length ? h('table', h('thead', head), h('tbody', body)) : h('p.empty', 'No clients match.'));
    }
    draw();
  },
};
