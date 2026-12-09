// Business › Team: two parts.
//   Hourly cost — everyone in the timesheets (and anyone added by hand) with what an hour of them costs the firm.
//                 Not tied to hub logins: people who never sign in are here too. Owner and admins only.
//   Month by month — a year: each person's hours, the total, and the timesheet value (hours × hourly cost),
//                 with the year's total underneath. A rough figure for the work recorded, not pay.
import { api, h, toast, section, formDialog } from '../lib.js';
import { money, num, monthShort } from './format.js';

export default {
  id: 'team',
  title: 'Team',
  section: 'Business',
  needs: 'monitoring',
  async render(el) {
    let year = '';
    let d = await load();
    async function load() { return api(`/api/team/year${year ? `?year=${year}` : ''}`); }
    const reload = async () => { d = await load(); draw(); };
    el.append(h('div.page-head', h('h1.page-title', 'Team')));
    const wrap = h('div');
    el.append(wrap);

    // Hourly cost: click to type, Enter saves, Esc cancels.
    const rateCell = (p) => {
      const td = h('td.editable.rate-cell', { title: 'Click to change' }, p.hourly == null ? h('span.muted', 'Add') : money(p.hourly, 2));
      td.onclick = () => {
        if (td.querySelector('input')) return;
        const inp = h('input.cell-edit', { value: p.hourly ?? '', inputmode: 'decimal', placeholder: '£ an hour' });
        let done = false;
        const finish = async (saveIt) => {
          if (done) return; done = true;
          if (!saveIt) return draw();
          try { await api('/api/team/rate', { method: 'PUT', body: { name: p.name, hourly: inp.value.replace(/[£,\s]/g, '') } }); toast('Saved'); await reload(); }
          catch (err) { toast(err.message); draw(); }
        };
        inp.onkeydown = (k) => { if (k.key === 'Enter') finish(true); if (k.key === 'Escape') finish(false); };
        inp.onblur = () => finish(true);
        td.replaceChildren(inp);
        inp.focus(); inp.select();
      };
      return td;
    };
    const addPerson = async () => {
      const v = await formDialog({ title: 'Add a person', submitLabel: 'Add', fields: [{ name: 'name', label: 'First name, as in the timesheets', full: true }] });
      if (!v?.name) return;
      try { await api('/api/team/person', { method: 'POST', body: v }); await reload(); } catch (e) { toast(e.message); }
    };

    const removePerson = async (p) => {
      if (!confirm(`Remove ${p.name}? Use this when someone no longer works here. Their past hours stay in Month by month, and you can bring them back any time.`)) return;
      try { await api(`/api/team/person/${encodeURIComponent(p.name)}`, { method: 'DELETE' }); toast(`${p.name} removed`); await reload(); } catch (e) { toast(e.message); }
    };
    const bringBack = async (name) => {
      try { await api('/api/team/person', { method: 'POST', body: { name } }); toast(`${name} is back`); await reload(); } catch (e) { toast(e.message); }
    };

    function draw() {
      const pay = d.sees_pay;
      const parts = [];
      // ---- Hourly cost ----
      if (pay) {
        const rs = section({ key: 'team.rates', title: 'Hourly cost', tools: h('button.btn.small', { onclick: addPerson }, 'Add a person') });
        rs.body.append(
          h('p.note', 'What an hour of each person costs the firm. Click to change. Everyone in the timesheets appears here by themselves; they don’t need a login. Remove people who no longer work here with ×. Only the owner and admins see this.'),
          h('div.table-wrap', h('table.team-rates', h('thead', h('tr', h('th', 'Name'), h('th', 'Hourly cost'), h('th'))),
            h('tbody', d.people.filter((p) => !p.left).map((p) => h('tr', h('td', p.name, p.in_timesheets ? null : h('span.muted', ' · no time yet')), rateCell(p),
              h('td.actions', h('button.icon-btn.del', { title: `Remove ${p.name}`, onclick: () => removePerson(p) }, '×'))))))));
        if (d.left.length) rs.body.append(h('p.note.team-left', 'No longer here: ',
          d.left.map((n, i) => [i ? ', ' : '', n, ' ', h('button.link-btn', { onclick: () => bringBack(n) }, 'bring back')])));
        parts.push(rs.el);
      }
      // ---- Month by month ----
      const yearPick = h('select.input', { onchange: async (e) => { year = e.target.value; await reload(); } },
        [...d.years].reverse().map((y) => h('option', { value: y, selected: y === d.year }, y)));
      const mm = section({ key: 'team.months', title: `Month by month · ${d.year}`, tools: d.years.length > 1 ? yearPick : null });
      const cols = d.people.filter((p) => (d.total.people[p.name] || 0) > 0); // only people with time this year
      const cell = (v) => (v ? `${num(v, v < 10 ? 1 : 0)} h` : h('span.muted', '—'));
      mm.body.append(
        h('p.note', pay ? 'Hours from the timesheets (Bright Manager and QuickBooks, bookkeeping logged in both counted once) × hourly cost. A rough figure for the work recorded, not pay; timesheets run a little under.' : 'Hours from the timesheets (Bright Manager and QuickBooks, bookkeeping logged in both counted once).'),
        h('div.table-wrap', h('table.team-months',
          h('thead', h('tr', h('th', 'Month'), cols.map((p) => h('th.r', p.name)), h('th.r', 'Hours'), pay ? h('th.r', 'Timesheet value') : null)),
          h('tbody',
            d.months.map((r) => h('tr',
              h('td', `${monthShort(r.month)}${r.month === d.now ? ' so far' : ''}`),
              cols.map((p) => h('td.r', cell(r.people[p.name]))),
              h('td.r', cell(r.hours)),
              pay ? h('td.r.strong', r.value ? money(r.value) : h('span.muted', '—')) : null)),
            h('tr.total-row', h('td', d.year), cols.map((p) => h('td.r', cell(d.total.people[p.name]))), h('td.r', cell(d.total.hours)),
              pay ? h('td.r', money(d.total.value)) : null)))));
      if (pay && d.rates_missing.length) mm.body.append(h('p.note', `No hourly cost yet for ${d.rates_missing.join(', ')}: their hours aren’t in the timesheet value.`));
      parts.push(mm.el);
      wrap.replaceChildren(...parts);
    }
    draw();
  },
};
