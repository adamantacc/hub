// The client card (from Clients): one page per client.
// Top: Details (folded every time the card opens), then To do, Figures, Month by month, Work breakdown, Notes, Files.
import { api, h, toast, section, formDialog } from '../lib.js';
import { money, num, monthName, monthShort, ukDate, clientName } from './format.js';
import { fileDrop } from './importer.js';
import { detailsForm, detailsSummary } from './client.js';

const svgNS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
};

/** Small trend line for a figure. */
function sparkline(values, { step = false } = {}) {
  const w = 160, hgt = 30, pad = 3;
  const pts = values.map((v, i) => [i, v]).filter(([, v]) => v != null);
  const svg = s('svg', { viewBox: `0 0 ${w} ${hgt}`, class: 'spark', preserveAspectRatio: 'none' });
  if (pts.length < 2) return svg;
  const vals = pts.map(([, v]) => v);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const x = (i) => (i / Math.max(1, values.length - 1)) * w;
  const y = (v) => (hi === lo ? hgt / 2 : hgt - pad - ((v - lo) / (hi - lo)) * (hgt - pad * 2));
  let d = '';
  pts.forEach(([i, v], k) => {
    if (!k) d += `M${x(i)},${y(v)}`;
    else if (step) d += `H${x(i)}V${y(v)}`;
    else d += `L${x(i)},${y(v)}`;
  });
  svg.append(s('path', { d, class: step ? 'spark-line step' : 'spark-line' }));
  const [li, lv] = pts[pts.length - 1];
  svg.append(s('circle', { cx: x(li), cy: y(lv), r: 2.5, class: 'spark-dot' }));
  return svg;
}

/** Bars: one measure per month of the figures period. */
function workloadChart(months, values, fmt) {
  const w = 960, hgt = 130, left = 46, bottom = 20, top = 8;
  const n = months.length;
  const max = Math.max(1, ...values.map((v) => v ?? 0)) * 1.1;
  const bw = (w - left) / n;
  const y = (v) => top + (hgt - top - bottom) * (1 - v / max);
  const svg = s('svg', { viewBox: `0 0 ${w} ${hgt}`, class: 'workload', role: 'img' });
  for (const t of [0, 0.5, 1]) {
    const v = (max / 1.1) * t;
    svg.append(s('line', { x1: left, x2: w, y1: y(v), y2: y(v), class: 'grid' }), s('text', { x: left - 6, y: y(v) + 4, class: 'axis', 'text-anchor': 'end' }, fmt(v, true)));
  }
  months.forEach((m, i) => {
    const v = values[i];
    if (v != null && v > 0) {
      const bar = s('rect', { x: left + i * bw + bw * 0.2, y: y(v), width: Math.max(2, bw * 0.6), height: Math.max(0, y(0) - y(v)), class: 'wbar' });
      bar.append(s('title', {}, `${monthName(m)}: ${fmt(v)}`));
      svg.append(bar);
    }
    if (n <= 24 || i % 3 === 0) svg.append(s('text', { x: left + i * bw + bw / 2, y: hgt - 5, class: 'axis', 'text-anchor': 'middle' }, monthShort(m)));
  });
  return svg;
}

const changeText = (pct) => (pct == null ? 'no figures a year earlier' : `${pct > 0 ? '+' : ''}${pct}% on a year earlier`);
const thisMonth = () => new Date().toISOString().slice(0, 7);
const chargeOf = (f) => (f.monthly || 0) + (f.software || 0);
// Period names, the same in the pickers and the section titles.
const lastComplete = () => { const x = new Date(); x.setDate(1); x.setMonth(x.getMonth() - 1); return x.toISOString().slice(0, 7); };
const shortMY = (m) => `${monthShort(m)} ${m.slice(0, 4)}`;
// The client's years: financial (e.g. Jun – May) when a year end is set, else calendar. Set from the data on each draw.
let FY = { financial: false, labels: {}, ranges: {} };
const yearLabel = (y) => (FY.financial ? FY.labels[y] || y : y);
/** Picker option: "12 months to Nov 2026", "FY 2025/26" (or "2025" for calendar years). */
const periodOption = (p) => (p === 'last12' ? `12 months to ${shortMY(lastComplete())}` : FY.financial ? `FY ${yearLabel(p)}` : p);
/** Title: "Dec 2025 – Nov 2026" for the 12 months, "FY 2025/26 · Jun 2025 – May 2026", or the calendar year. */
const periodTitle = (p) => {
  const end = lastComplete();
  if (p === 'last12') { const [y, m] = end.split('-').map(Number); const start = m === 12 ? `${y}-01` : `${y - 1}-${String(m + 1).padStart(2, '0')}`; return `${shortMY(start)} – ${shortMY(end)}`; }
  if (FY.financial && FY.ranges[p]) return `FY ${yearLabel(p)} · ${shortMY(FY.ranges[p][0])} – ${shortMY(FY.ranges[p][1])}`;
  return p;
};
const periodName = (p) => periodTitle(p);

export default {
  id: 'monitor',
  title: 'Client',
  section: '',
  parent: 'clients',
  hidden: true,
  needs: 'monitoring',
  async render(el, query) {
    const id = query.get('id');
    let period = query.get('period') || ''; // '' = the server's default (current financial year, or the last 12 months)
    let table = query.get('table') || ''; // the month table's own period: '' = same as the figures
    let chartMeasure = 'transactions';
    let work = query.get('work') || '';
    let serviceMonth = ''; // '' = whole period, or 'YYYY-MM'
    let justImported = []; // months updated by the last import, highlighted in the table
    let unsortedOnly = false;
    let d = await load();
    const c = d.client;
    document.title = `${clientName(c.name)} · Adamant Hub`;
    async function load() { return api(`/api/clients/${encodeURIComponent(id)}/monitor?period=${period}${table ? `&table=${table}` : ''}${work ? `&work=${work}` : ''}`); }
    const reload = async () => { d = await load(); draw(); };

    el.append(
      h('a.crumb', { href: '#/clients' }, '← Clients'),
      h('div.page-head', { style: 'margin-bottom:4px' }, h('h1.page-title', clientName(c.name))),
    );
    // Details: what the forms need. Folded every time the card opens; the folded line shows the main points.
    const info = await api(`/api/clients/${encodeURIComponent(id)}`);
    const det = section({ key: 'mon.details', title: 'Details' });
    det.el.classList.add('closed', 'details-fold');
    const detSum = h('span.details-sum', detailsSummary(info.client));
    det.el.querySelector('.section-title').append(detSum);
    det.body.append(detailsForm(info.client, info.team, (cl) => { detSum.textContent = detailsSummary(cl); reload(); })); // year end, currencies and rate change the figures
    el.append(det.el);
    const openDetails = () => { det.el.classList.remove('closed'); det.el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    const todo = h('div');
    const figures = h('div');
    const files = section({ key: 'mon.files', title: 'Files' });
    const importsTable = h('div');
    const rest = h('div');
    el.append(todo, figures, rest, files.el); // Files last: useful to check, not needed every visit

    const rules = (await api('/api/import/setup')).rules;
    const after = async (months) => { justImported = months || []; await reload(); drawImports(); };
    files.body.append(importsTable);
    // The month table takes dropped files. It's redrawn often, so the drop area wraps it and stays put.
    const dropNotice = h('div.drop-notices');
    const dropArea = h('div.drop-area');
    const picker = fileDrop(dropArea, c, rules, { notice: dropNotice, onSaved: after, onUndo: async () => { justImported = []; await reload(); drawImports(); } });
    draw();
    drawImports();

    async function drawImports() {
      const { log } = await api(`/api/clients/${c.id}/imports`);
      files.count.textContent = log.length || '';
      importsTable.replaceChildren(log.length
        ? h('div.table-wrap', h('table.mini',
            h('thead', h('tr', h('th', 'Imported'), h('th', 'By'), h('th', 'Type'), h('th', 'Period'), h('th', 'Result'), h('th', 'Saved in Drive as'), h('th'))),
            h('tbody', log.map((r) => h('tr', { class: r.undone_at ? 'undone' : null },
              h('td.date', `${ukDate(r.at.slice(0, 10))} ${r.at.slice(11, 16)}`),
              h('td.cat', r.person_name || r.person),
              h('td.cat', r.kind === 'time' ? 'Bright Manager' : r.kind === 'bulk' ? 'Earlier files' : r.kind === 'turnover' ? 'Profit and Loss' : r.kind === 'audit' ? 'QuickBooks audit log' : 'QuickBooks'),
              h('td.cat', r.period),
              h('td.notes', { title: r.result }, r.undone_at ? `Undone ${ukDate(r.undone_at)}` : r.result),
              h('td.notes.path', { title: `${r.drive_path}\nOriginal name: ${r.file_name}` }, r.drive_path.split(' › ').pop()),
              h('td.actions', r.undone_at ? null : h('a.undo', { href: '#', title: 'Remove what this file added (typed figures stay)', onclick: async (e) => {
                e.preventDefault();
                if (!confirm('Undo this import? Its figures are removed; anything typed by hand stays.')) return;
                try { await api(`/api/clients/${c.id}/imports/${r.id}/undo`, { method: 'POST' }); toast('Import undone'); await reload(); drawImports(); } catch (err) { toast(err.message); }
              } }, 'Undo')))))))
        : h('p.empty', 'No files imported for this client yet.'));
    }

    async function markChecked() {
      const in6 = new Date(); in6.setMonth(in6.getMonth() + 6);
      const v = await formDialog({
        title: 'Keep the current fee',
        submitLabel: 'Save',
        fields: [
          { name: 'until', label: 'Check again on', type: 'date', value: in6.toISOString().slice(0, 10) },
          { name: 'note', label: 'Why, e.g. spoke to the client', full: true },
        ],
      });
      if (!v) return;
      try { await api(`/api/clients/${c.id}/review`, { method: 'POST', body: v }); toast('Saved'); await reload(); } catch (e) { toast(e.message); }
    }

    function draw() {
      FY = d.fy || FY;
      const t = d.totals, ch = d.change, cl = d.client;

      // ---- To do: action points about the fee and the data (always the last 12 months) ----
      const kept = cl.review_until && cl.review_until >= `${thisMonth()}-01`;
      const go = (link) => (e) => {
        e.preventDefault();
        if (link === 'details') openDetails();
        if (link === 'months') rest.querySelector('table.months')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (link === 'sort') { unsortedOnly = true; draw(); rest.querySelector('.entries-section')?.scrollIntoView({ behavior: 'smooth' }); }
      };
      const LINK = { details: 'Open client details', months: 'Go to the month table', sort: 'Sort the time entries' };
      // Tags close by themselves when the hub sees the point is dealt with. Only points it can't see get an ×.
      const closeBtn = (a) => h('button.tag-x', { title: a.close === 'keep' ? 'Keep the current fee for now' : 'Mark as done', onclick: async (e) => {
        e.stopPropagation();
        if (a.close === 'keep') return markChecked();
        try { await api(`/api/clients/${cl.id}/fee-steps`, { method: 'POST', body: a.close }); toast('Done'); await reload(); } catch (err) { toast(err.message); }
      } }, '×');
      // Every point is a small tag of the same size, coloured by how much it matters (red, amber, blue, grey).
      const tags = d.actions.map((a) => h(`span.flag.todo-tag.${a.level === 'note' ? 'grey' : a.level}`, {
        class: a.link ? 'clickable' : null, title: a.link ? LINK[a.link] : null, onclick: a.link ? go(a.link) : null,
      }, a.text, a.close ? closeBtn(a) : null));
      const quiet = null;
      if (kept) tags.unshift(h('span.flag.todo-tag.grey', { title: cl.review_note || '' },
        `Fee kept${cl.reviewed_by ? ` by ${cl.reviewed_by}` : ''} · check again ${ukDate(cl.review_until)}`,
        h('button.tag-x', { title: 'Undo', onclick: async () => { await api(`/api/clients/${cl.id}/review`, { method: 'POST', body: { clear: true } }); await reload(); } }, '×')));
      todo.replaceChildren(h('div.todo-box',
        h('div.todo-head', h('span.section-label', 'To do')),
        tags.length ? h('div.flags.todo-tags', tags) : !quiet ? h('p.todo-none', 'Nothing to do — the fee is up to date and the figures are complete.') : null,
        quiet,
        tags.length ? h('p.note.todo-help', 'Most points close by themselves once they’re done. × marks a step as done, or keeps the current fee for now.') : null));

      // ---- Figures: four boxes, each with this year's total and small bars per year (own arrows) ----
      const y = d.yearly, nw = y.now, chg = nw.change || {};
      // "2026 · +12% on 2025", or, when only some months have figures, "Jan – Jun · +79% on the same months of 2025".
      const cur = FY.financial ? `FY ${yearLabel(nw.year)}` : nw.year, prevY = yearLabel(String(Number(nw.year) - 1));
      const pct = (p) => `${p > 0 ? '+' : ''}${p}%`;
      const pctText = (p) => (p == null ? 'no figures a year earlier' : `${pct(p)} on ${prevY}`);
      const subFor = (key) => {
        const cv = nw.cover?.[key], p = chg[key];
        if (!cv || !cv.count) return `none for ${cur} yet`;
        if (cv.count >= nw.finished) return nw.finished < 12
          ? `${cur} so far · ${p == null ? 'no figures a year earlier' : `${pct(p)} on the same months of ${prevY}`}`
          : `${cur} · ${pctText(p)}`;
        const len = (Number(cv.to.slice(5)) - Number(cv.from.slice(5))) + 1; // months from first to last (same year)
        const span = len !== cv.count ? `${cv.count} of ${nw.finished} months` : cv.from === cv.to ? `${monthShort(cv.from)} only` : `${monthShort(cv.from)} – ${monthShort(cv.to)} only`;
        return `${span} · ${p == null ? 'no figures a year earlier' : `${pct(p)} on the same months of ${prevY}`}`;
      };
      const ageText = (n) => (n == null ? '' : n < 12 ? `${n} ${n === 1 ? 'month' : 'months'}` : `${Math.floor(n / 12)} y${n % 12 ? ` ${n % 12} m` : ''}`);
      const kShort = (v) => (v >= 10000 ? `£${Math.round(v / 1000)}k` : v >= 1000 ? `£${(v / 1000).toFixed(1)}k` : `£${Math.round(v)}`);
      // opts.stack = [bottom values, top values] draws two-part bars (QuickBooks + Bright Manager); opts.extra = a small line.
      const box = (label, big, sub, values, fmt, subCls, opts = {}) => {
        let end = y.years.length - 1;
        const el = h('div.kpi.kpi-years');
        const max = Math.max(1, ...values.filter((v) => v != null));
        const drawBox = () => {
          const idx = [end - 4, end - 3, end - 2, end - 1, end].filter((i) => i >= 0);
          const prev = h('button.yr-arrow', { 'aria-label': 'Earlier years', disabled: idx[0] <= 0, onclick: () => { end--; drawBox(); } }, '‹');
          const next = h('button.yr-arrow', { 'aria-label': 'Later years', disabled: end >= y.years.length - 1, onclick: () => { end++; drawBox(); } }, '›');
          el.replaceChildren(...[
            h('div.kpi-top', h('div.kpi-label', label), h('span.yr-arrows', prev, next)),
            big != null ? h('div.kpi-value', big) : null,
            h('div.kpi-sub', { class: subCls || null }, sub),
            opts.extra ? h('div.kpi-extra', opts.extra) : null,
            h('div.ybars', { style: `grid-template-columns:repeat(${idx.length},1fr)` }, idx.map((i) => {
              const v = values[i];
              if (v == null || v === 0) return h('div.ybar-col', h('span.ybar-none', '—'));
              const tip = `${FY.financial ? 'FY ' : ''}${yearLabel(y.years[i])}: ${fmt(v)}`;
              if (opts.should && opts.should[i] != null && opts.should[i] !== v) {
                // We charge (grey) with what it should be: an amber dashed block on top when we charge too little,
                // a hatched top when we charge more than the work suggests. Both numbers sit above, amber on top.
                const sv = opts.should[i], top = Math.max(v, sv), m2 = Math.max(max, ...opts.should.filter((x) => x != null));
                const hgt = Math.max(3, Math.round((44 * top) / m2));
                const fc = y.years[i] === y.should_forecast;
                return h('div.ybar-col', h('span.ybar-num.should', { class: fc ? 'forecast' : null }, `${fc ? '≈' : ''}${fmt(sv)}`), h('span.ybar-num', fmt(v)),
                  h('div.ybar-stack.fee', { class: [y.years[i] === nw.year ? 'cur' : null, fc ? 'forecast' : null].filter(Boolean).join(' ') || null, style: `height:${hgt}px`,
                    title: fc ? `${tip} · forecast: should be about ${fmt(sv)}, from the work in the latest full year` : `${tip} · should be ${fmt(sv)}` },
                    h(`div.ybar-part.${sv > v ? 'gap' : 'over'}`, { style: `height:${Math.round((100 * Math.abs(sv - v)) / top)}%` }),
                    h('div.ybar-part.charge', { style: `height:${Math.round((100 * Math.min(v, sv)) / top)}%` })));
              }
              if (opts.should) {
                return h('div.ybar-col', h('span.ybar-num', fmt(v)),
                  h('div.ybar.fee', { class: y.years[i] === nw.year ? 'cur' : null, style: `height:${Math.max(3, Math.round((44 * v) / Math.max(max, ...opts.should.filter((x) => x != null))))}px`, title: tip }));
              }
              if (opts.stack) {
                const a = opts.stack[0][i] || 0, b = opts.stack[1][i] || 0, tot = a + b || v;
                const hgt = Math.max(3, Math.round((44 * v) / max));
                return h('div.ybar-col', h('span.ybar-num', fmt(v)),
                  h('div.ybar-stack', { class: y.years[i] === nw.year ? 'cur' : null, style: `height:${hgt}px`, title: `${tip} · ${num(a, 1)} h in QuickBooks, ${num(b, 1)} h in Bright Manager` },
                    h('div.ybar-part.bm', { style: `height:${Math.round((100 * b) / tot)}%` }),
                    h('div.ybar-part.qb', { style: `height:${Math.round((100 * a) / tot)}%` })));
              }
              return h('div.ybar-col', h('span.ybar-num', fmt(v)),
                h('div.ybar', { class: y.years[i] === nw.year ? 'cur' : null, style: `height:${Math.max(3, Math.round((44 * v) / max))}px`, title: tip }));
            })),
            h('div.ybar-years', { style: `grid-template-columns:repeat(${idx.length},1fr)` }, idx.map((i) => h('span', { class: y.years[i] === nw.year ? 'on' : null, title: FY.financial ? `FY ${yearLabel(y.years[i])}` : null }, FY.financial ? `${y.years[i].slice(2)}/${String(Number(y.years[i]) + 1).slice(2)}` : y.years[i])))].filter(Boolean));
        };
        drawBox();
        return el;
      };
      // We charge, with the "should be" fee: the fee kept in step with the work (rules in src/lib/fairfee.js).
      function chargeBox() {
        const sb = nw.should || {}, fyL = (yy) => (FY.financial ? `FY ${yearLabel(yy)}` : yy);
        const since = nw.fee_since ? `since ${monthName(nw.fee_since.slice(0, 7))} · unchanged ${ageText(nw.fee_age_months)}` : 'no fee recorded';
        const has = sb.charge != null;
        // How the should-be fee was worked out, shown on hover (rules in src/lib/fairfee.js).
        const why = has ? [
          `Should be ${money(sb.charge)} a month, excl. VAT:`,
          `• ${num(sb.hours_year, 1)} h a year (${monthName(sb.from)} – ${monthName(sb.to)}, averaged)`,
          sb.factor !== 1 ? `• bookkeeping ${num(sb.book_year, 1)} h × ${sb.factor} for the transaction trend (${num(sb.tx12)} in the last 12 months, ${num(sb.tx_avg)} a year on average) → ${num(sb.year_hours, 1)} h` : null,
          `• ${num(sb.year_hours, 1)} h × £${sb.rate}/h ÷ 12 = ${money(sb.cost)} a month`,
          sb.uplift ? `• turnover ${money(sb.turnover)} a year, over ${money(sb.threshold)}: +${sb.uplift}%` : null,
          sb.floored ? '• raised to the minimum fee' : null,
          sb.software ? `• software ${money(sb.software)} added as it is` : null,
        ].filter(Boolean).join('\n') : sb.reason === 'little_data' ? 'Should be: fewer than 12 months of time recorded, so no figure yet' : null;
        const sub = h('span', { title: why || null }, since);
        const cls = nw.fee_age_months >= 12 ? 'sub-warn' : null;
        return box('We charge · excl. VAT', null, sub, y.charge, (v) => `£${Math.round(v)}`, cls, { should: y.should });
      }
      const fig = section({ key: 'mon.figures', title: FY.financial ? `Figures · financial years (${FY.span})` : 'Figures · calendar years' });
      fig.body.append(h('div.kpis.kpis-4',
        box('Transactions', nw.transactions == null ? '—' : num(nw.transactions), subFor('transactions'), y.transactions, (v) => num(v), null,
),
        box('Time spent', nw.hours ? `${num(nw.hours, 1)} h` : '—', subFor('hours'), y.hours, (v) => `${num(v, 0)}h`, null,
),
        box('Turnover · excl. VAT', nw.turnover == null ? '—' : money(nw.turnover), subFor('turnover'), y.turnover, kShort),
        chargeBox()));
      figures.replaceChildren(fig.el);

      rest.replaceChildren();
      // ---- Month by month: the work, then what we charge. Every figure can be typed. ----
      const tablePeriod = d.table;
      const yearPick = h('select.input.period', { onchange: async () => { table = yearPick.value; await reload(); } },
        h('option', { value: 'last12', selected: tablePeriod === 'last12' }, periodOption('last12')),
        [d.next_cal_year, ...d.cal_years].map((y) => h('option', { value: y, selected: tablePeriod === y }, y)));
      // Calendar years here, whatever the client's financial year.
      const m = section({ key: 'mon.months', title: `Month by month · ${tablePeriod === 'last12' ? periodTitle('last12') : tablePeriod}`, tools: yearPick });
      const edits = {};
      const saveBtn = h('button.btn.primary.small', { style: 'display:none', onclick: saveFigures }, 'Save changes');
      // A blue dot marks a figure typed or changed by hand; imported figures have none.
      const cell = (r, key, value, source, title, cls) => {
        // Shows as plain text; double-click to edit, Enter saves, Esc puts the value back.
        const inp = h('input.input.cell-num', { value: value ?? '', placeholder: '—', inputmode: 'decimal', readOnly: true,
          title: `${title ? title + ' · ' : ''}Double-click to change`, class: cls || null,
          ondblclick: () => { inp.readOnly = false; inp.select(); },
          onblur: () => { inp.readOnly = true; },
          oninput: () => { (edits[r.month] ||= {})[key] = inp.value; saveBtn.style.display = ''; inp.classList.add('changed'); },
          onkeydown: (e) => {
            if (e.key === 'Enter') { inp.readOnly = true; saveFigures(); }
            if (e.key === 'Escape') { inp.value = value ?? ''; delete edits[r.month]?.[key]; inp.classList.remove('changed'); inp.readOnly = true; inp.blur(); }
          } });
        return h('td.c', inp);
      };
      const blank = () => h('td.c', h('span.muted', '—'));
      // One short status per month.
      const statusCell = (r) => {
        const st = r.status;
        if (r.in_progress) return h('td.status-cell', h('span.muted', 'In progress'));
        if (!st) return h('td.status-cell');
        if (st.kind === 'fee' || st.kind === 'note') return h('td.status-cell', h('span.st-fee', 'New fee'));
        if (st.kind === 'add') return h('td.status-cell', h('span.st-add', { title: `Missing: ${st.missing.join(', ')}` }, `Add ${st.missing.length > 1 ? 'data' : st.missing[0]}`));
        if (st.kind === 'wait') return h('td.status-cell', h('span.muted', { title: `Still to come: ${st.missing.join(', ')} (due within 3 months of the month ending)` }, 'Data to come'));
        return h('td.status-cell', h('span.st-ok', 'Up to date'));
      };
      const rows = d.rows.map((r) => h('tr', { class: [r.in_progress && 'in-progress', r.future && 'future', justImported.includes(r.month) && 'just-imported', r.fy_end && 'fy-end'].filter(Boolean).join(' ') || null },
        h('td', r.in_progress ? h('span.month-now', { title: 'This month — not finished, so not counted in the figures' }, monthName(r.month)) : monthName(r.month), r.future ? h('span.next-tag', 'next') : null,
          r.fy_end ? h('span.fy-end-label', `end of FY ${r.fy_end}`) : null),
        r.future ? blank() : cell(r, 'transactions', r.transactions, r.tx_source, r.tx_source === 'typed' ? 'Typed by hand — clear it to use the QuickBooks figure' : 'From QuickBooks — type to change'),
        r.future ? blank() : cell(r, 'bm_hours', r.logged_hours ? Math.round(r.logged_hours * 10) / 10 : '', null, 'Bright Manager time'),
        r.future ? blank() : cell(r, 'qb_hours', r.qb_hours ? Math.round(r.qb_hours * 10) / 10 : '', null, 'QuickBooks time, from the audit log'),
        r.future ? blank() : cell(r, 'hours', r.hours ? Math.round(r.hours * 10) / 10 : (r.hours_source === 'typed' ? 0 : ''), r.hours_source,
          r.hours_source === 'typed' ? `Typed by hand — Bright Manager ${num(r.logged_hours, 1)} h, QuickBooks ${num(r.qb_hours || 0, 1)} h; clear it to use those`
            : r.qb_hours && r.qb_counted && r.logged_hours > r.bm_counted
              ? `QuickBooks ${num(r.qb_counted, 1)} h + Bright Manager ${num(r.bm_counted, 1)} h. Bookkeeping is in both; QuickBooks has more (Bright Manager ${num(r.logged_hours - r.bm_counted, 1)} h), so it's counted once from QuickBooks. Type to change`
              : r.qb_hours && !r.qb_counted
                ? `Bright Manager ${num(r.bm_counted, 1)} h. Bookkeeping is in both; Bright Manager has more (QuickBooks ${num(r.qb_hours, 1)} h), so it's counted once from Bright Manager. Type to change`
                : `QuickBooks ${num(r.qb_hours || 0, 1)} h + Bright Manager ${num(r.bm_counted || 0, 1)} h. Type to change`),
        r.future ? blank() : cell(r, 'turnover', r.turnover, r.turnover_source, r.turnover_source === 'imported' ? 'From a Profit and Loss — type to change' : 'Turnover excl. VAT, typed by hand'),
        cell(r, 'fee', r.fee, null, r.fee_set_here ? 'New fee from this month' : 'Same as the month before — type to change from this month', r.fee_set_here ? 'charge-in new-fee' : 'charge-in carried'),
        cell(r, 'software', r.software, r.fee_set_here ? 'typed' : null, null, r.fee_set_here ? 'charge-in' : 'charge-in carried'),
        h('td.c.charge.total', money(r.charge))));
      async function saveFigures() {
        if (!Object.keys(edits).length) return;
        try { await api(`/api/clients/${c.id}/months`, { method: 'PUT', body: { values: edits } }); toast('Saved'); await reload(); } catch (e) { toast(e.message); }
      }
      m.body.append(
        h('div.drop-hint', 'Drop QuickBooks files (Transaction List, Profit and Loss, Audit Log) or Bright Manager time exports on the table · ',
          h('a', { href: '#', onclick: (e) => { e.preventDefault(); picker.choose(); } }, 'choose a file')),
        dropNotice,
        dropArea);
      [...dropArea.children].forEach((x) => x.tagName !== 'INPUT' && x.remove()); // keep the file picker
      dropArea.append(h('div.table-wrap', h('table.months',
        h('thead',
          h('tr', h('th', 'Month'), h('th.c', 'Transactions'), h('th.c', { title: 'Logged in Bright Manager' }, 'BM time'), h('th.c', { title: 'Worked out from the QuickBooks audit log' }, 'QB time'),
            h('th.c', { title: 'QuickBooks time + Bright Manager time; bookkeeping logged in both is counted once' }, 'Total time'), h('th.c', 'Turnover (excl. VAT)'),
            h('th.c.charge.first', { title: 'Excluding VAT, as in the contracts' }, 'Fee (excl. VAT)'), h('th.c.charge', 'Software'), h('th.c.charge.total', 'Total'))),
        h('tbody', rows))),
        h('div.import-actions', saveBtn),
        h('p.note', 'Double-click a figure to change it, then press Enter. New fee: type it in the month it starts (for next year, pick it in the list above) and save; every month after uses it. Data is due within 3 months of each month ending.'));
      rest.append(m.el);

      // ---- Work breakdown: hours by service and by person (both sources, never added together) ----
      const w = d.work;
      const workPick = h('select.input.period', { onchange: async () => { work = workPick.value; await reload(); } },
        h('option', { value: 'last12', selected: w.period === 'last12' }, periodOption('last12')),
        d.years.map((y2) => h('option', { value: y2, selected: w.period === y2 }, periodOption(y2))));
      const sv = section({ key: 'mon.services', title: `Work breakdown · ${periodTitle(w.period)}`, tools: workPick });
      // Simple rows: name, bar, hours, share. Services also get a short note where the time changed by an hour or more
      // on the same months a year earlier — the evidence for a fee talk. Rows under an hour are grouped.
      const earlier = w.period === 'last12' ? 'a year earlier' : (FY.financial ? 'FY ' : '') + yearLabel(String(Number(w.period) - 1));
      const group = (list, otherName) => {
        const big = list.filter((x) => x.hours >= 1), small = list.filter((x) => x.hours < 1 && x.hours > 0);
        if (small.length > 1) big.push({ name: otherName, hours: small.reduce((a, x) => a + x.hours, 0), previous: small.reduce((a, x) => a + x.previous, 0), grouped: true });
        else big.push(...small);
        return big;
      };
      const panel = (title, list, withChange) => {
        const max = Math.max(1, ...list.map((x) => x.hours));
        return h('div.wb-panel', h('div.wb-title', title),
          list.length ? list.map((x) => {
            const dlt = Math.round(x.hours - x.previous);
            const note = withChange && !x.grouped && Math.abs(x.hours - x.previous) >= 1
              ? h(`span.wb-ch${dlt > 0 ? '.up' : ''}`, x.previous ? `${dlt > 0 ? '+' : '−'}${Math.abs(dlt)} h on ${earlier}` : `new on ${earlier}`) : h('span.wb-ch');
            return h('div.wb-row',
              h('span.wb-name', x.name === 'Unsorted BM'
                ? h('a.muted', { href: '#', title: 'Bright Manager time not sorted into a service. Click to sort it in Time entries', onclick: (e) => { e.preventDefault(); unsortedOnly = true; draw(); rest.querySelector('.entries-section')?.classList.remove('closed'); rest.querySelector('.entries-section')?.scrollIntoView({ behavior: 'smooth' }); } }, 'Unsorted BM →')
                : x.name === 'Unsorted QB'
                  ? h('span.muted', { title: 'QuickBooks time loaded before it was split by task. Drop the QuickBooks Audit Log on the month table again and it is sorted by itself.' }, 'Unsorted QB')
                  : x.name),
              h('div.wb-track', h('div.wb-fill', { style: `width:${Math.round((100 * x.hours) / max)}%` })),
              h('span.wb-h', `${num(x.hours, 1)} h`),
              h('span.wb-pc', w.total ? `${Math.round((100 * x.hours) / w.total)}%` : ''),
              note);
          }) : h('p.empty', 'No time recorded in this period.'));
      };
      const active = (list) => list.filter((x) => x.hours > 0);
      sv.body.append(
        h('div.wb-grid', panel('By service', group(active(w.services), 'Other'), true), panel('By person', group(active(w.people), 'Others'), false)),
        w.total ? h('p.note.wb-note', `${num(w.total, 1)} h in total: QuickBooks time plus Bright Manager time. Bookkeeping logged in both is counted once, from QuickBooks.`) : null);
      rest.append(sv.el);

      // ---- Notes ----
      const r = section({ key: 'mon.notes', title: 'Notes' });
      const save = async (b) => {
        try { await api(`/api/clients/${c.id}`, { method: 'PUT', body: b }); Object.assign(d.client, b); toast('Saved'); } catch (e) { toast(e.message); }
      };
      const notesIn = h('textarea.input', { rows: 3, placeholder: 'Anything to remember about this client', onchange: () => save({ notes: notesIn.value.trim() }) });
      notesIn.value = cl.notes || '';
      r.body.append(h('div.kv', { style: 'padding-top:14px' }, h('span.k', 'Notes'), notesIn));
      rest.append(r.el);

      // ---- Time entries: sort into services here ----
      const services = [...new Set([...rules.map((x) => x.service), 'Other', 'Unsorted'])];
      const unsortedCount = d.entries.filter((x) => x.service === 'Unsorted').length;
      const onlyBox = h('input', { type: 'checkbox', checked: unsortedOnly, onchange: () => { unsortedOnly = onlyBox.checked; draw(); } });
      const sameBox = h('input', { type: 'checkbox', checked: true });
      const e = section({ key: 'mon.entries', title: 'Time entries', closed: !unsortedOnly,
        tools: [h('label.check', onlyBox, `Unsorted only (${unsortedCount})`), h('label.check', sameBox, 'Apply to all with the same description')] });
      e.el.classList.add('entries-section');
      if (unsortedOnly) e.el.classList.remove('closed');
      const shown = unsortedOnly ? d.entries.filter((x) => x.service === 'Unsorted') : d.entries;
      e.count.textContent = d.entries.length;
      e.body.append(shown.length
        ? h('div.table-wrap', h('table.mini', h('thead', h('tr', h('th', 'Date'), h('th', 'Staff'), h('th', 'Description'), h('th', 'Service'), h('th.r', 'Minutes'))),
            h('tbody', shown.map((x) => h('tr', h('td.date', ukDate(x.date)), h('td.cat', x.staff), h('td.notes', { title: x.description }, x.description),
              h('td', h('select.input.svc-pick', { class: x.service === 'Unsorted' ? 'unsorted' : null, onchange: async (ev) => {
                try {
                  const res = await api(`/api/clients/${c.id}/time`, { method: 'PUT', body: { time_id: x.time_id, service: ev.target.value, same_description: sameBox.checked } });
                  toast(res.changed > 1 ? `${res.changed} entries sorted` : 'Sorted');
                  await reload();
                } catch (err) { toast(err.message); }
              } }, services.map((sv) => h('option', { value: sv, selected: sv === x.service }, sv)))),
              h('td.r', num(x.minutes)))))))
        : h('p.empty', unsortedOnly ? 'Nothing left to sort.' : 'No time entries in this period.'));
      rest.append(e.el);
    }
  },
};
