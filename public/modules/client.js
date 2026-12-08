// Client page from the Client list: general information only.
import { api, h, toast, section, formDialog } from '../lib.js';
import { ENTITY } from './format.js';

export default {
  id: 'client',
  title: 'Client',
  section: 'Clients',
  parent: 'clients',
  hidden: true,
  needs: 'clients',
  async render(el, query) {
    const { client: c, can_monitor } = await api(`/api/clients/${encodeURIComponent(query.get('id'))}`);
    document.title = `${c.name} · Adamant Hub`;

    el.append(
      h('a.crumb', { href: '#/clients' }, 'Client list'),
      h('div.page-head', { style: 'margin-bottom:4px' },
        h('h1.page-title', c.name),
        can_monitor ? h('a.btn', { href: `#/monitor?id=${c.id}` }, 'Fees') : null),
      h('div.meta-line', c.type && h('span', c.type), c.entity && h('span', ENTITY[c.entity] || c.entity), c.status && h('span', c.status)),
    );

    const det = section({ key: 'client.details', title: 'Details' });
    const save = async (b) => {
      try { await api(`/api/clients/${c.id}`, { method: 'PUT', body: b }); Object.assign(c, b); toast('Saved'); } catch (e) { toast(e.message); }
    };
    // Every field is a box; changes save as soon as you leave the field.
    const text = (key, placeholder, type = 'text') => {
      const inp = h('input.input', { type, value: c[key] || '', placeholder, onchange: () => save({ [key]: inp.value.trim() }) });
      return inp;
    };
    const choice = (key, options) => h('select.input', { style: 'width:auto', onchange: (e) => save({ [key]: e.target.value }) },
      key === 'rate_type' ? null : h('option', { value: '' }, '—'), options.map(([v, label]) => h('option', { value: v, selected: c[key] === v }, label)));
    // Currencies: tick the ones the client works in; add others with "+ Other".
    const COMMON = ['GBP', 'EUR', 'USD'];
    let cur = (c.currencies || '').split(',').filter(Boolean);
    const curBox = h('div.currencies');
    const drawCur = () => {
      const all = [...new Set([...COMMON, ...cur])];
      curBox.replaceChildren(...all.map((code) => {
        const box = h('input', { type: 'checkbox', checked: cur.includes(code), onchange: () => {
          cur = box.checked ? [...cur, code] : cur.filter((x) => x !== code);
          save({ currencies: cur.join(',') });
        } });
        return h('label.check', box, code);
      }), h('a.add-cur', { href: '#', onclick: (e) => {
        e.preventDefault();
        const code = (prompt('Currency code, e.g. CHF') || '').trim().toUpperCase();
        if (!/^[A-Z]{3}$/.test(code) || cur.includes(code)) return;
        cur = [...cur, code];
        save({ currencies: cur.join(',') });
        drawCur();
      } }, '+ Other'));
    };
    drawCur();
    det.body.append(h('div.details',
      h('div.kv',
        h('span.k', 'Type'), choice('type', [['Company', 'Company'], ['Sole trader', 'Sole trader']]),
        h('span.k', 'Firm'), choice('entity', Object.entries(ENTITY)),
        h('span.k', 'Billing'), choice('billing', [['Monthly', 'Monthly'], ['Annual', 'Annual']]),
        h('span.k', 'Currencies'), curBox,
        h('span.k', 'Hourly rate'), choice('rate_type', [['standard', 'Standard rate'], ['discounted', 'Discounted rate']]),
        h('span.k', 'Year end'), h('select.input', { style: 'width:auto', title: 'The month the financial year ends; the client page counts its years by it',
          onchange: (e) => save({ year_end_month: e.target.value ? Number(e.target.value) : '' }) },
          h('option', { value: '' }, 'Not set (calendar year)'),
          ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
            .map((mn, i) => h('option', { value: i + 1, selected: Number(c.year_end_month) === i + 1 }, `End of ${mn}`))),
        h('span.k', 'Contract'), h('div.contract',
          choice('contract_status', [['signed', 'Signed'], ['not_signed', 'Not signed'], ['needs_update', 'Needs updating']]),
          h('input.input', { type: 'date', value: c.contract_date || '', title: 'Date signed', style: 'width:auto', onchange: (e) => save({ contract_date: e.target.value }) })),
        h('span.k', 'Works on it'), text('contact', 'Adamant staff member')),
      h('div.kv',
        h('span.k', 'Client contact'), text('contact_name', 'Name'),
        h('span.k', 'Email'), text('contact_email', 'name@company.com', 'email'),
        h('span.k', 'Phone'), text('contact_phone', 'Phone', 'tel')),
    ), h('p.note', 'Changes save as soon as you leave a field.'));
    el.append(det.el);
  },
};
