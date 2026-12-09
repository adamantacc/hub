// Business › Overview: what clients pay against the timesheet value of the work for them (hours × hourly cost).
// Timesheet value is a rough figure for the work recorded, not what anyone is paid. Owner and admins only.
import { api, h } from '../lib.js';
import { money, num, monthName, clientName } from './format.js';

export default {
  id: 'business',
  title: 'Overview',
  section: 'Business',
  needs: 'monitoring',
  async render(el) {
    el.append(h('div.page-head', h('h1.page-title', 'Business overview')));
    let d;
    try { d = await api('/api/business'); } catch (e) { el.append(h('p.empty', e.message)); return; }
    const t = d.total;
    const share = t.fee ? Math.round((100 * t.left) / t.fee) : null;
    el.append(
      h('p.note', `A month, excluding VAT. Fees: what clients pay now. Timesheet value: their hours over ${monthName(d.from)} – ${monthName(d.to)} × each person’s hourly cost, as a monthly average. Timesheets run a little under, so the work costs at least this.`),
      h('div.kpis.team-kpis',
        h('div.kpi', h('div.kpi-label', 'Fees'), h('div.kpi-value', money(t.fee)), h('div.kpi-sub', `${d.clients_with_fee} ${d.clients_with_fee === 1 ? 'client' : 'clients'} with a fee`)),
        h('div.kpi', h('div.kpi-label', 'Timesheet value'), h('div.kpi-value', money(t.value)), h('div.kpi-sub', `${num(t.hours, 0)} h a month, same clients`)),
        h('div.kpi', h('div.kpi-label', 'Left after the work'), h('div.kpi-value', { class: t.left < 0 ? 'bad' : null }, money(t.left)), h('div.kpi-sub', share == null ? '' : `${share}% of fees`))));
    if (d.no_fee.clients) el.append(h('p.note', `Not in the totals: ${d.no_fee.clients} clients with time but no fee recorded yet — ${num(d.no_fee.hours, 1)} h a month, ${money(d.no_fee.value)} of timesheet value. Add their fees on the client cards.`));
    if (d.rates_missing.length) el.append(h('p.note', `No hourly cost yet for ${d.rates_missing.join(', ')}: add it in Team. Until then their time isn’t counted here.`));

    // Every client: fee, hours and timesheet value a month, and what's left. Least left first.
    const rows = [...d.clients].sort((a, b) => (a.left ?? -1e9) - (b.left ?? -1e9));
    el.append(h('div.table-wrap', { style: 'margin-top:18px' }, h('table',
      h('thead', h('tr', h('th', 'Client'), h('th.r', 'Fee a month'), h('th.r', 'Hours a month'), h('th.r', 'Timesheet value'), h('th.r', 'Left'))),
      h('tbody', rows.map((c) => h('tr.row-link', { onclick: () => (location.hash = `#/monitor?id=${c.id}`) },
        h('td.client-name', clientName(c.name)),
        h('td.r', c.fee == null ? h('span.muted', 'no fee') : money(c.fee)),
        h('td.r', `${num(c.hours, 1)} h`),
        h('td.r', money(c.value)),
        h('td.r', c.left == null ? h('span.muted', '—') : h('span', { class: c.left < 0 ? 'neg' : null }, money(c.left)))))))));
  },
};
