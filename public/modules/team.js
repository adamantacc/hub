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

/** One bar per year, the number above each. */
function yearBars(years, values, fmt) {
  const w = 960, hgt = 130, bottom = 20, top = 18;
  const max = Math.max(1, ...values) * 1.08;
  const bw = w / Math.max(years.length, 6);
  const y = (v) => top + (hgt - top - bottom) * (1 - v / max);
  const svg = s('svg', { viewBox: `0 0 ${w} ${hgt}`, class: 'workload team-bars', role: 'img' });
  years.forEach((yr, i) => {
    const v = values[i] || 0, x = i * bw;
    if (v > 0) svg.append(s('rect', { x: x + bw * 0.25, y: y(v), width: bw * 0.5, height: Math.max(0, y(0) - y(v)), class: 'wbar' }),
      s('text', { x: x + bw / 2, y: y(v) - 5, class: 'axis', 'text-anchor': 'middle' }, fmt(v)));
    svg.append(s('text', { x: x + bw / 2, y: hgt - 5, class: 'axis', 'text-anchor': 'middle' }, yr));
  });
  return svg;
}

export default {
  id: 'team',
  title: 'Team',
  section: 'Business',
  needs: 'monitoring',
  async render(el) {
    let month = '';
    let data = await load();
    let open = null; // the person shown underneath
    async function load() { return api(`/api/team/months${month ? `?month=${month}` : ''}`); }
    el.append(h('div.page-head', h('h1.page-title', 'Team')));
    const note = h('p.note');
    const top = h('div');
    const detail = h('div');
    el.append(note, top, detail);
    note.textContent = 'Hours from Bright Manager and QuickBooks (bookkeeping logged in both counted once).'
      + (data.sees_pay ? ' Timesheet value = hours × hourly cost: a rough figure for the work recorded, not what anyone is paid. Timesheets run a little under, so it’s a floor. Only the owner and admins see the money.' : '');

    // Hourly cost: click to type, Enter saves, Esc cancels. (A click on the row elsewhere opens the person.)
    const rateCell = (p) => {
      const td = h('td.r.editable', { title: 'Click to change' }, p.hourly == null ? h('span.muted', 'Add') : money(p.hourly, 2));
      td.onclick = (e) => {
        e.stopPropagation();
        if (td.querySelector('input')) return;
        const inp = h('input.cell-edit', { value: p.hourly ?? '', inputmode: 'decimal', placeholder: '£ per hour' });
        let done = false;
        const finish = async (saveIt) => {
          if (done) return; done = true;
          if (!saveIt) return draw();
          const v = inp.value.replace(/[£,\s]/g, '');
          try { await api('/api/team/rate', { method: 'PUT', body: { name: p.name, hourly: v } }); toast('Saved'); data = await load(); draw(); if (open) showPerson(open); }
          catch (err) { toast(err.message); draw(); }
        };
        inp.onkeydown = (k) => { if (k.key === 'Enter') finish(true); if (k.key === 'Escape') finish(false); };
        inp.onblur = () => finish(true);
        inp.onclick = (k) => k.stopPropagation();
        td.replaceChildren(inp);
        inp.focus(); inp.select();
      };
      return td;
    };

    const kpi = (label, m, sub) => h('div.kpi',
      h('div.kpi-label', label),
      h('div.kpi-value', data.sees_pay ? money(m.value) : `${num(m.hours, 1)} h`),
      h('div.kpi-sub', data.sees_pay ? `${num(m.hours, 1)} h${sub ? ` · ${sub}` : ''}` : sub || ''));
    const step = (n) => async () => { month = monthsAdd(data.month, n); data = await load(); draw(); };
    const monthsAdd = (m, n) => { const [y, mm] = m.split('-').map(Number); return new Date(Date.UTC(y, mm - 1 + n, 1)).toISOString().slice(0, 7); };

    function draw() {
      const pay = data.sees_pay;
      // ---- The month: summary boxes, then each person ----
      const prevOk = data.month > data.first, nextOk = data.month < data.now;
      const ms = section({ key: 'team.month', title: `${monthName(data.month)}${data.month === data.now ? ' so far' : ''}`,
        tools: [h('button.icon-btn', { disabled: !prevOk, title: 'Month before', onclick: step(-1) }, '‹'), h('button.icon-btn', { disabled: !nextOk, title: 'Month after', onclick: step(1) }, '›')] });
      ms.body.append(h('div.kpis.team-kpis',
        kpi(pay ? 'Timesheet value' : 'Hours', data.selected, monthName(data.month)),
        kpi('Month before', data.previous, monthName(data.previous.month)),
        kpi('Average a month', data.average, `${monthShort(data.average.from)} – ${monthName(data.average.to)}`)));
      const t = data.table;
      const total = t.reduce((a, p) => ({ hours: a.hours + p.hours, value: a.value + (p.value || 0) }), { hours: 0, value: 0 });
      const head = h('tr', h('th', 'Name'), h('th.r', 'Hours'), h('th.r', 'Clients'), pay ? h('th.r', 'Hourly cost') : null, pay ? h('th.r', 'Timesheet value') : null);
      const body = t.map((p) => h('tr.row-link', { class: open === p.name ? 'selected' : null, onclick: () => showPerson(p.name) },
        h('td.client-name', p.name), h('td.r', `${num(p.hours, 1)} h`), h('td.r', String(p.clients)),
        pay ? rateCell(p) : null, pay ? h('td.r', p.value == null ? h('span.muted', '—') : money(p.value)) : null));
      const foot = t.length ? h('tr.total-row', h('td', 'Total'), h('td.r', `${num(total.hours, 1)} h`), h('td'), pay ? h('td') : null, pay ? h('td.r', money(total.value)) : null) : null;
      ms.body.append(t.length ? h('div.table-wrap', h('table', h('thead', head), h('tbody', body, foot))) : h('p.empty', 'No time recorded this month.'));
      if (pay && data.rates_missing.length) ms.body.append(h('p.note', `No hourly cost yet for ${data.rates_missing.join(', ')}: their time isn’t in the timesheet value.`));

      // ---- Every year ----
      const ys = section({ key: 'team.years', title: 'By year' });
      const yv = data.years.map((y) => (pay ? y.value : y.hours));
      ys.body.append(yearBars(data.years.map((y) => y.year), yv, pay ? (v) => money(v) : (v) => `${num(v, 0)} h`),
        h('div.table-wrap', h('table.mini', h('thead', h('tr', h('th', 'Year'), h('th.r', 'Hours'), pay ? h('th.r', 'Timesheet value') : null, pay ? h('th.r', 'A month') : null)),
          h('tbody', [...data.years].reverse().map((y) => {
            const n = y.year === data.now.slice(0, 4) ? Number(data.now.slice(5, 7)) : 12;
            return h('tr', h('td', y.year === data.now.slice(0, 4) ? `${y.year} so far` : y.year), h('td.r', `${num(y.hours, 0)} h`),
              pay ? h('td.r', money(y.value)) : null, pay ? h('td.r', money(y.value / n)) : null);
          })))));
      top.replaceChildren(ms.el, ys.el);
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
