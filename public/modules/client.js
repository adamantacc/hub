// Client details: what the forms and the rest of the hub need (contacts, who works on the client, year end, contract).
// The full client record lives in Bright Manager; this is only what the hub uses.
// Shown folded at the top of the client page; people without fee access see it on its own page.
import { api, h, toast, section } from '../lib.js';
import { ENTITY, clientName } from './format.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** One line for the folded Details: contact, email, who works on it, year end. */
export function detailsSummary(c) {
  return [c.contact_name, c.contact_email, c.contact && `Works on it: ${c.contact}`, c.year_end_month ? `Year end ${MONTHS[c.year_end_month - 1]}` : null]
    .filter(Boolean).join(' · ') || 'Add contact details';
}

/** The details fields. Each change saves as soon as you leave the field; onChange(c) runs after. */
export function detailsForm(c, team, onChange = () => {}) {
  const save = async (b) => {
    try { await api(`/api/clients/${c.id}`, { method: 'PUT', body: b }); Object.assign(c, b); toast('Saved'); onChange(c); } catch (e) { toast(e.message); }
  };
  const text = (key, placeholder, type = 'text') => {
    const inp = h('input.input', { type, value: c[key] || '', placeholder, onchange: () => save({ [key]: inp.value.trim() }) });
    return inp;
  };
  const choice = (key, options) => h('select.input', { style: 'width:auto', onchange: (e) => save({ [key]: e.target.value }) },
    key === 'rate_type' ? null : h('option', { value: '' }, '—'), options.map(([v, label]) => h('option', { value: v, selected: c[key] === v }, label)));
  // Works on it: someone from the team (the SUB form emails go to them). An older typed name stays listed.
  const people = [...new Set([...(team || []), ...(c.contact ? [c.contact] : [])])];
  const worksOn = choice('contact', people.map((n) => [n, n]));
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
  return h('div',
    h('div.details',
      h('div.kv',
        h('span.k', 'Contact name'), text('contact_name', 'First name and surname'),
        h('span.k', 'Email'), text('contact_email', 'name@company.com', 'email'),
        h('span.k', 'Phone'), text('contact_phone', 'Phone', 'tel'),
        h('span.k', 'Works on it'), worksOn),
      h('div.kv',
        h('span.k', 'Firm'), choice('entity', Object.entries(ENTITY)),
        h('span.k', 'Type'), choice('type', [['Company', 'Company'], ['Sole trader', 'Sole trader']]),
        h('span.k', 'Billing'), choice('billing', [['Monthly', 'Monthly'], ['Annual', 'Annual']]),
        h('span.k', 'Currencies'), curBox,
        h('span.k', 'Hourly rate'), choice('rate_type', [['standard', 'Standard rate'], ['discounted', 'Discounted rate']]),
        h('span.k', 'Year end'), h('select.input', { style: 'width:auto', title: 'The month the financial year ends; the client page counts its years by it',
          onchange: (e) => save({ year_end_month: e.target.value ? Number(e.target.value) : '' }) },
          h('option', { value: '' }, 'Not set (calendar year)'),
          MONTHS.map((mn, i) => h('option', { value: i + 1, selected: Number(c.year_end_month) === i + 1 }, `End of ${mn}`))),
        h('span.k', 'Contract'), h('div.contract',
          choice('contract_status', [['signed', 'Signed'], ['not_signed', 'Not signed'], ['needs_update', 'Needs updating']]),
          h('input.input', { type: 'date', value: c.contract_date || '', title: 'Date signed', style: 'width:auto', onchange: (e) => save({ contract_date: e.target.value }) })))),
    h('p.note', 'Changes save as soon as you leave a field.'));
}

// The client page for people without fee access: details only.
export default {
  id: 'client',
  title: 'Client',
  section: '',
  parent: 'clients',
  hidden: true,
  needs: 'clients',
  async render(el, query) {
    const { client: c, team, can_monitor } = await api(`/api/clients/${encodeURIComponent(query.get('id'))}`);
    if (can_monitor) { location.replace(`#/monitor?id=${encodeURIComponent(c.id)}`); return; }
    document.title = `${clientName(c.name)} · Adamant Hub`;
    el.append(
      h('a.crumb', { href: '#/clients' }, '← Clients'),
      h('div.page-head', { style: 'margin-bottom:4px' }, h('h1.page-title', clientName(c.name))));
    const det = section({ key: 'client.details', title: 'Details' });
    det.body.append(detailsForm(c, team));
    el.append(det.el);
  },
};
