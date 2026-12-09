// Business › Price list: hourly rates, packages, monthly add-ons, software, one-off services.
// Owner and admin can edit; everything saves as you type. Package prices are worked out from the hours and the rates.
import { api, h, toast, section, formDialog } from '../lib.js';
import { monthName } from './format.js';

const UNITS = ['per hour', 'per month', 'per quarter', 'per year', 'per person a month', 'per run', 'one-off'];
const COUNTED = ['QuickBooks payments', 'Client details', 'Agreed with client'];
const gbp = (v) => `£${Number(v).toLocaleString('en-GB', { maximumFractionDigits: 0 })}`;

export default {
  id: 'prices',
  title: 'Price list',
  section: 'Business',
  needs: 'monitoring',
  async render(el) {
    let data = await api('/api/prices');
    el.append(h('div.page-head', h('h1.page-title', 'Price list')),
      h('p.sub', data.can_edit ? 'Draft prices from the pricing proposal. Change anything and it saves straight away.' : 'Only the owner and admin can change prices.'));
    const body = h('div');
    el.append(body);

    const reload = async () => { data = await api('/api/prices'); draw(); };
    async function save(item, field, value, redraw) {
      try { await api(`/api/prices/${item.id}`, { method: 'PUT', body: { [field]: value } }); item[field] = value === '' ? null : value; toast('Saved'); if (redraw) draw(); }
      catch (e) { toast(e.message); await reload(); }
    }
    const items = (sec) => data.items.filter((x) => x.section === sec);
    const byKey = (k) => data.items.find((x) => x.key === k)?.price;

    // Small editing helpers. Read-only people see plain text.
    const num = (it, field, { placeholder = '—', redraw = false, width } = {}) => data.can_edit
      ? h('input.input.cell-num', { value: it[field] ?? '', placeholder, inputmode: 'decimal', style: width ? `width:${width}` : null, onchange: (e) => save(it, field, e.target.value, redraw) })
      : h('span', it[field] ?? '—');
    const txt = (it, field, placeholder = '') => data.can_edit && !(field === 'name' && it.key)
      ? h('input.input.pl-note', { value: it[field] || '', placeholder, onchange: (e) => save(it, field, e.target.value) })
      : h('span', it[field] || '');
    const pick = (it, field, options) => data.can_edit
      ? h('select.input.pl-unit', { onchange: (e) => save(it, field, e.target.value) },
          [...new Set([...options, it[field]].filter(Boolean))].map((u) => h('option', { value: u, selected: u === it[field] }, u)))
      : h('span.cat', it[field] || '');
    const price = (it) => it.unit === '%' ? (data.can_edit
      ? h('span.pl-price-in', h('input.input.cell-num', { value: it.price ?? '', inputmode: 'decimal', onchange: (e) => save(it, 'price', e.target.value, true) }), h('span.pl-pound', { style: 'margin:0 0 0 6px' }, '%'))
      : h('span', `${it.price ?? '—'}%`)) : data.can_edit
      ? h('span.pl-price-in', h('span.pl-pound', '£'), h('input.input.cell-num', { value: it.price ?? '', placeholder: 'to be set', inputmode: 'decimal', onchange: (e) => save(it, 'price', e.target.value, it.section === 'rates') }))
      : h('span', it.price == null ? h('span.muted', 'to be set') : gbp(it.price));
    const remove = (it) => (data.can_edit && !it.key ? h('button.icon-btn.del', { title: 'Remove', onclick: async () => {
      if (!confirm(`Remove ${it.name}?`)) return;
      try { await api(`/api/prices/${it.id}`, { method: 'DELETE' }); await reload(); } catch (e) { toast(e.message); }
    } }, '×') : null);
    const addBtn = (sec, label) => (data.can_edit ? h('button.btn.small', { onclick: async () => {
      const v = await formDialog({ title: label, submitLabel: 'Add', fields: [{ name: 'name', label: 'Name', full: true }] });
      if (!v?.name) return;
      try { await api('/api/prices', { method: 'POST', body: { section: sec, name: v.name } }); await reload(); } catch (e) { toast(e.message); }
    } }, 'Add') : null);
    const table = (head, rows) => h('div.table-wrap', h('table.pricelist', h('thead', h('tr', head.map(([t, c]) => h(c ? `th.${c}` : 'th', t)))), h('tbody', rows)));

    draw();

    function draw() {
      body.replaceChildren();
      const std = byKey('rate_standard') ?? 100, disc = byKey('rate_discounted') ?? 75, min = byKey('minimum_fee') ?? 120;
      const packagePrice = (p, rate) => (p.hours == null ? null : Math.max(min, Math.round(p.hours * rate)));

      // ---- Hourly rates ----
      const r = section({ key: 'prices.rates', title: 'Hourly rates' });
      r.body.append(h('p.note.pl-hint', 'Each client is on the standard or the discounted rate (set in the client’s Details). The should-be fee on each client card is the client’s hours × its rate, plus the turnover uplift for clients at or above the threshold.'),
        table([['Rate'], ['Price', 'r'], ['Per'], ['Note']], items('rates').map((it) => h('tr',
          h('td.pl-name', it.name), h('td.r.pl-price', price(it)), h('td', it.key?.startsWith('turnover_') ? h('span.cat', it.unit === '%' ? 'on top' : it.unit) : pick(it, 'unit', UNITS)), h('td', txt(it, 'note', 'Note'))))));
      body.append(r.el);

      // ---- Packages ----
      const pk = section({ key: 'prices.packages', title: 'Packages', tools: addBtn('packages', 'Add a package') });
      const packs = items('packages');
      pk.count.textContent = packs.length;
      pk.body.append(
        h('p.note.pl-hint', 'Monthly, chosen by transactions a month. Everything regular is included: bookkeeping, payroll with pension auto-enrolment, CIS returns and subcontractor checks, VAT returns where registered, year-end accounts and Corporation Tax, confirmation statement, small secretarial changes.'),
        table([['Package'], ['Transactions a month'], ['Hours', 'r'], [`Standard (${gbp(std)}/h)`, 'r'], [`Discounted (${gbp(disc)}/h)`, 'r'], ['Employees', 'r'], ['Subcontractors', 'r'], ['Clients now', 'r'], ['']],
          packs.map((p) => {
            const s = packagePrice(p, std), d = packagePrice(p, disc);
            return h('tr',
              h('td.pl-name', txt(p, 'name')),
              h('td', h('span.pl-band', num(p, 'tx_from', { redraw: true, width: '64px' }), h('span.muted', '–'), num(p, 'tx_to', { placeholder: 'no limit', redraw: true, width: '78px' }))),
              h('td.r', num(p, 'hours', { placeholder: 'quoted', redraw: true, width: '72px' })),
              h('td.r.pl-calc', s == null ? h('span.muted', 'quoted') : gbp(s)),
              h('td.r.pl-calc', d == null ? h('span.muted', 'quoted') : gbp(d)),
              h('td.r', num(p, 'employees', { placeholder: 'agreed', width: '64px' })),
              h('td.r', num(p, 'subcontractors', { placeholder: 'agreed', width: '64px' })),
              h('td.r.muted', String(p.clients ?? 0)),
              h('td.actions', remove(p)));
          })),
        h('p.note', { style: 'margin-top:8px' },
          `Price = hours × rate, never below the ${gbp(min)} minimum. Change the hours and the prices update. `,
          `Clients now: by average transactions a month, ${monthName(data.period.from)} – ${monthName(data.period.to)} (${data.clients_with_data} clients with figures).`));
      body.append(pk.el);

      // ---- Monthly add-ons ----
      const ad = section({ key: 'prices.addons', title: 'Monthly add-ons', tools: addBtn('addons', 'Add an add-on') });
      ad.count.textContent = items('addons').length;
      ad.body.append(h('p.note.pl-hint', 'Only for things the hub can count by itself, so nobody tracks them by hand.'),
        table([['Add-on'], ['Price', 'r'], ['Per'], ['Counted from'], ['']], items('addons').map((it) => h('tr',
          h('td.pl-name', txt(it, 'name')), h('td.r.pl-price', price(it)), h('td', pick(it, 'unit', UNITS)), h('td', pick(it, 'counted_from', COUNTED)), h('td.actions', remove(it))))));
      body.append(ad.el);

      // ---- Software ----
      const sw = section({ key: 'prices.software', title: 'Software' });
      sw.body.append(h('p.note.pl-hint', 'Its own line on the invoice, when Adamant pays for the software. If this goes up, clients paying less get a To do.'),
        table([['Software'], ['Price', 'r'], ['Per'], ['Note']], items('software').map((it) => h('tr',
          h('td.pl-name', it.name), h('td.r.pl-price', price(it)), h('td', it.key?.startsWith('turnover_') ? h('span.cat', it.unit === '%' ? 'on top' : it.unit) : pick(it, 'unit', UNITS)), h('td', txt(it, 'note', 'Note'))))));
      body.append(sw.el);

      // ---- One-off services ----
      const oo = section({ key: 'prices.oneoff', title: 'One-off services', tools: addBtn('oneoff', 'Add a service') });
      oo.count.textContent = items('oneoff').length;
      oo.body.append(h('p.note.pl-hint', 'Separate pieces of work only. Small changes stay included in the package.'),
        table([['Service'], ['Price', 'r'], ['Per'], ['Note'], ['']], items('oneoff').map((it) => h('tr',
          h('td.pl-name', txt(it, 'name')), h('td.r.pl-price', price(it)), h('td', pick(it, 'unit', UNITS)), h('td', txt(it, 'note', 'Note')), h('td.actions', remove(it))))));
      body.append(oo.el);
    }
  },
};
