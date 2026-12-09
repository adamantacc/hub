// Business › Price list: hourly rates, packages (a column each, ticks for what's included), separate services, extras, software, one-off services.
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
    const addBtnLabel = (sec, label, title) => (data.can_edit ? h('button.btn.small', { onclick: async (e) => {
      e.stopPropagation();
      const fields = [{ name: 'name', label: 'Name', full: true }];
      if (sec === 'included') fields.push({ name: 'note', label: 'Group', type: 'select', full: true, options: ['Bookkeeping and accounts', 'Company', 'People', 'Other'].map((g) => [g, g]) });
      const v = await formDialog({ title: title || label, submitLabel: 'Add', fields });
      if (!v?.name) return;
      try { await api('/api/prices', { method: 'POST', body: { section: sec, name: v.name, note: v.note } }); await reload(); } catch (err) { toast(err.message); }
    } }, label) : null);
    const addBtn = (sec, title) => addBtnLabel(sec, 'Add', title);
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

      // ---- Packages: one column per package, a row per service with what each package includes ----
      const pk = section({ key: 'prices.packages', title: 'Packages', tools: addBtn('packages', 'Add a package') });
      const packs = items('packages'), services = items('included');
      pk.count.textContent = packs.length;
      const GROUPS = ['Bookkeeping and accounts', 'Company', 'People', 'Other'];
      const groups = [...new Set([...GROUPS, ...services.map((x) => x.note || 'Other')])];
      const inc = (p, s) => data.includes.find((x) => x.package_id === p.id && x.service_id === s.id)?.value ?? 'no';
      const shown = (v) => (v === 'yes' ? h('span.inc-yes', '✓') : v === 'no' ? h('span.inc-no', '—') : h('span.inc-lim', /^\d+(\.\d+)?$/.test(v) ? `up to ${v}` : v));
      async function setInc(p, s, value) {
        try {
          await api('/api/prices/includes', { method: 'PUT', body: { package_id: p.id, service_id: s.id, value } });
          const row = data.includes.find((x) => x.package_id === p.id && x.service_id === s.id);
          if (row) row.value = value; else data.includes.push({ package_id: p.id, service_id: s.id, value });
          toast('Saved'); draw();
        } catch (e) { toast(e.message); }
      }
      // Click a cell: Included, Not included, or Up to a number.
      function cellMenu(td, p, s) {
        document.querySelector('.inc-menu')?.remove();
        const cur = inc(p, s);
        const limit = h('input.input.cell-num', { placeholder: 'e.g. 3', value: cur !== 'yes' && cur !== 'no' ? cur : '', style: 'width:78px',
          onkeydown: (e) => { if (e.key === 'Enter') { const v = e.target.value.trim(); if (v) { menu.remove(); setInc(p, s, v); } } } });
        const menu = h('div.inc-menu',
          h('button', { onclick: () => { menu.remove(); setInc(p, s, 'yes'); } }, h('span.inc-yes', '✓'), ' Included'),
          h('button', { onclick: () => { menu.remove(); setInc(p, s, 'no'); } }, h('span.inc-no', '—'), ' Not included'),
          h('div.inc-limit', 'Up to', limit, h('button.btn.small', { onclick: () => { const v = limit.value.trim(); if (v) { menu.remove(); setInc(p, s, v); } } }, 'Set')));
        td.append(menu);
        setTimeout(() => document.addEventListener('click', function off(e) { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('click', off); } }), 0);
      }
      const head = h('tr', h('th'), packs.map((p) => {
        const s = packagePrice(p, std), d = packagePrice(p, disc);
        return h('th.pk-col',
          h('div.pk-name', txt(p, 'name'), remove(p)),
          h('div.pk-band', num(p, 'tx_from', { redraw: true, width: '46px' }), h('span.muted', '–'), num(p, 'tx_to', { placeholder: 'no limit', redraw: true, width: '62px' })),
          h('div.pk-price', s == null ? h('span.muted', 'quoted') : gbp(s)),
          h('div.pk-small', d == null ? '\u00a0' : `${gbp(d)} discounted`),
          h('div.pk-small', h('span', 'Hours '), num(p, 'hours', { placeholder: 'quoted', redraw: true, width: '54px' })),
          h('div.pk-small', `${p.clients ?? 0} clients now`));
      }));
      const rows = [];
      for (const g of groups) {
        const list = services.filter((x) => (x.note || 'Other') === g);
        if (!list.length) continue;
        rows.push(h('tr.pk-group', h('td', { colspan: packs.length + 1 }, g)));
        for (const sv of list) rows.push(h('tr',
          h('td.pk-service', data.can_edit ? h('span.pk-svc-edit', txt(sv, 'name'), remove(sv)) : sv.name),
          packs.map((p) => {
            const td = h('td.pk-cell', shown(inc(p, sv)));
            if (data.can_edit) { td.classList.add('editable'); td.onclick = (e) => { if (!e.target.closest('.inc-menu')) cellMenu(td, p, sv); }; }
            return td;
          })));
      }
      pk.body.append(
        h('p.note.pl-hint', data.can_edit ? 'A column per package, chosen by transactions a month. Click a cell to set Included, Not included, or a limit (up to N).' : 'A column per package, chosen by transactions a month.'),
        h('div.table-wrap', h('table.pricelist.pk-matrix', h('thead', head), h('tbody', rows))),
        data.can_edit ? h('div', { style: 'margin-top:8px' }, addBtnLabel('included', 'Add a service', 'Add a service to the packages')) : null,
        h('p.note', { style: 'margin-top:8px' },
          `Price = hours × rate (standard ${gbp(std)}/h, discounted ${gbp(disc)}/h), never below the ${gbp(min)} minimum. `,
          `Clients now: by average transactions a month, ${monthName(data.period.from)} – ${monthName(data.period.to)} (${data.clients_with_data} clients with figures).`));
      body.append(pk.el);

      // ---- Separate services: each service's own price when ordered without a package ----
      const sp = section({ key: 'prices.separate', title: 'Separate services', tools: addBtn('separate', 'Add a service') });
      sp.count.textContent = items('separate').length;
      sp.body.append(h('p.note.pl-hint', 'The price of each service when a client orders it on its own, without a package.'),
        table([['Service'], ['Price', 'r'], ['Per'], ['Note'], ['']], items('separate').map((it) => h('tr',
          h('td.pl-name', txt(it, 'name')), h('td.r.pl-price', price(it)), h('td', pick(it, 'unit', UNITS)), h('td', txt(it, 'note', 'Note')), h('td.actions', remove(it))))));
      body.append(sp.el);

      // ---- Monthly add-ons ----
      const ad = section({ key: 'prices.addons', title: 'Extras on top of a package', tools: addBtn('addons', 'Add an extra') });
      ad.count.textContent = items('addons').length;
      ad.body.append(h('p.note.pl-hint', 'Charged every month on top of the package, beyond its limits. Only for things the hub can count by itself.'),
        table([['Extra'], ['Price', 'r'], ['Per'], ['Counted from'], ['']], items('addons').map((it) => h('tr',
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
