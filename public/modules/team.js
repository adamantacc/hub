// Business › Team: everyone who logs time, their hours and (owner and admins only) their hourly cost.
// Click a person to see their hours by month, by client and by task underneath.
import { api, h, toast, section } from '../lib.js';
import { money, num, monthShort, monthName, clientName } from './format.js';

const svgNS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
};

/** Hours per month as bars, with the number above each bar. */
function monthBars(months, values) {
  const w = 960, hgt = 150, bottom = 20, top = 18;
  const max = Math.max(1, ...values) * 1.08;
  const bw = w / months.length;
  const y = (v) => top + (hgt - top - bottom) * (1 - v / max);
  const svg = s('svg', { viewBox: `0 0 ${w} ${hgt}`, class: 'workload team-bars', role: 'img' });
  months.forEach((m, i) => {
    const v = values[i] || 0, x = i * bw;
    if (v > 0) {
      const bar = s('rect', { x: x + bw * 0.22, y: y(v), width: bw * 0.56, height: Math.max(0, y(0) - y(v)), class: 'wbar' });
      bar.append(s('title', {}, `${monthName(m)}: ${num(v, 1)} h`));
      svg.append(bar, s('text', { x: x + bw / 2, y: y(v) - 5, class: 'axis', 'text-anchor': 'middle' }, num(v, 0)));
    }
    svg.append(s('text', { x: x + bw / 2, y: hgt - 5, class: 'axis', 'text-anchor': 'middle' }, monthShort(m)));
  });
  return svg;
}

export default {
  id: 'team',
  title: 'Team',
  section: 'Business',
  needs: 'monitoring',
  async render(el) {
    let data = await api('/api/team');
    let open = null; // the person shown underneath
    el.append(h('div.page-head', h('h1.page-title', 'Team')));
    const note = h('p.note');
    const wrap = h('div.table-wrap');
    const detail = h('div');
    el.append(note, wrap, detail);

    const first = data.months[0], last = data.months[data.months.length - 1];
    note.textContent = `Time from Bright Manager and QuickBooks, counted once where both record the same work. Last 12 months: ${monthName(first)} – ${monthName(last)}.`
      + (data.sees_pay ? ' Hourly cost is what an hour of this person costs the firm (pay and costs); only the owner and admins see it. Click it to change it.' : '');

    // Hourly cost: click to type, Enter saves, Esc cancels. (A click on the row elsewhere opens the person.)
    const rateCell = (p) => {
      const td = h('td.r.editable', { title: 'Click to change' }, p.hourly == null ? h('span.muted', 'Add') : money(p.hourly, 2));
      td.onclick = (e) => {
        e.stopPropagation();
        if (td.querySelector('input')) return;
        const inp = h('input.cell-edit', { value: p.hourly ?? '', inputmode: 'decimal', placeholder: '£ per hour' });
        const done = async (saveIt) => {
          if (!saveIt) return draw();
          const v = inp.value.replace(/[£,\s]/g, '');
          try { await api('/api/team/rate', { method: 'PUT', body: { name: p.name, hourly: v } }); toast('Saved'); data = await api('/api/team'); draw(); if (open) showPerson(open); }
          catch (err) { toast(err.message); draw(); }
        };
        inp.onkeydown = (k) => { if (k.key === 'Enter') done(true); if (k.key === 'Escape') done(false); };
        inp.onblur = () => done(true);
        inp.onclick = (k) => k.stopPropagation();
        td.replaceChildren(inp);
        inp.focus(); inp.select();
      };
      return td;
    };

    function draw() {
      const pay = data.sees_pay;
      const head = h('tr', h('th', 'Name'), pay ? h('th.r', 'Hourly cost') : null, h('th.r', `${monthShort(data.now)} so far`),
        h('th.r', 'Last 12 months'), h('th.r', 'Clients'), pay ? h('th.r', 'Cost, 12 months') : null);
      const body = data.people.map((p) => h('tr.row-link', { class: open === p.name ? 'selected' : null, onclick: () => showPerson(p.name) },
        h('td.client-name', p.name),
        pay ? rateCell(p) : null,
        h('td.r', `${num(p.hours_month, 1)} h`),
        h('td.r', `${num(p.hours_year, 1)} h`),
        h('td.r', String(p.clients)),
        pay ? h('td.r', p.cost_year == null ? h('span.muted', '—') : money(p.cost_year)) : null));
      wrap.replaceChildren(data.people.length ? h('table', h('thead', head), h('tbody', body)) : h('p.empty', 'No time recorded in the last 12 months.'));
    }

    async function showPerson(name) {
      open = name;
      draw();
      const p = await api(`/api/team/${encodeURIComponent(name)}`);
      const pay = p.sees_pay && p.hourly != null;
      const total = p.hours.reduce((a, b) => a + b, 0);
      const months = section({ key: 'team.months', title: `${p.name} · hours by month` });
      months.body.append(monthBars(p.months, p.hours),
        h('p.note', `${num(total, 1)} h in 12 months, about ${num(total / 12, 1)} h a month${pay ? ` · costs the firm ${money(total * p.hourly)} at ${money(p.hourly, 2)}/h` : ''}.`));
      const cl = section({ key: 'team.clients', title: 'By client' });
      cl.body.append(p.clients.length ? h('table.mini',
        h('thead', h('tr', h('th', 'Client'), h('th.r', 'A month'), h('th.r', '12 months'), pay ? h('th.r', 'Cost, 12 months') : null)),
        h('tbody', p.clients.map((c) => h('tr.row-link', { onclick: () => (location.hash = `#/monitor?id=${c.id}`) },
          h('td', clientName(c.name)), h('td.r', `${num(c.per_month, 1)} h`), h('td.r', `${num(c.hours, 1)} h`), pay ? h('td.r', money(c.cost)) : null)))) : h('p.empty', 'No clients.'));
      const sv = section({ key: 'team.services', title: 'By task' });
      sv.body.append(p.services.length ? h('table.mini',
        h('thead', h('tr', h('th', 'Task'), h('th.r', '12 months'), h('th.r', 'Share'), pay ? h('th.r', 'Cost') : null)),
        h('tbody', p.services.map((x) => h('tr', h('td', x.name), h('td.r', `${num(x.hours, 1)} h`), h('td.r', `${Math.round((100 * x.hours) / (total || 1))}%`), pay ? h('td.r', money(x.cost)) : null)))) : h('p.empty', 'No tasks.'));
      detail.replaceChildren(months.el, cl.el, sv.el);
      months.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    draw();
  },
};
