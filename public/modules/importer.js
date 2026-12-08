// Files dropped on a client's month table: QuickBooks Transaction List or Profit and Loss (.xlsx), and Bright Manager
// time exports (.csv). Turnover comes from the Profit and Loss Total Income line.
// The hub tells the two apart and finds the months from the dates inside, then saves straight away.
// It only asks when something looks wrong: another client's file, or months that already have different figures.
// Files are read here in the browser; only the figures go to the hub.
import { api, h, toast } from '../lib.js';
import { readBrightManager, readTransactionList, readProfitAndLoss, readAuditLog, auditTime, matchClient, parseCSV } from './parsers.js';
import { readXlsx } from './xlsx.js';
import { monthName } from './format.js';

const span = (from, to) => (from === to ? monthName(from) : `${monthName(from)} – ${monthName(to)}`);

/**
 * Turns `target` into a drop zone for this client's files.
 * notice: an element where questions are shown. onSaved(months): called after a save. onUndo(): after Undo.
 * Returns choose(), which opens the file picker.
 */
export function fileDrop(target, client, rules, { notice, onSaved, onUndo }) {
  const input = h('input', { type: 'file', multiple: true, accept: '.xlsx,.csv', style: 'display:none', onchange: () => handle([...input.files]) });
  target.append(input);
  let depth = 0;
  target.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; target.classList.add('drop-over'); });
  target.addEventListener('dragover', (e) => e.preventDefault());
  target.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; target.classList.remove('drop-over'); } });
  target.addEventListener('drop', (e) => { e.preventDefault(); depth = 0; target.classList.remove('drop-over'); handle([...e.dataTransfer.files]); });

  async function handle(files) {
    input.value = '';
    for (const file of files) {
      try { await one(file); } catch (e) { ask(`${file.name}: ${e.message}`); }
    }
  }

  // A question or problem above the table. Buttons: [{ label, run }].
  function ask(text, buttons = []) {
    return new Promise((resolve) => {
      const close = (v) => { box.remove(); resolve(v); };
      const box = h('div.warn.drop-ask', text, ' ',
        ...buttons.map((b) => h('button.btn.small', { onclick: () => close(b.value) }, b.label)),
        h('button.btn.small', { onclick: () => close(null) }, buttons.length ? 'Cancel' : 'Close'));
      notice.append(box);
    });
  }

  async function one(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    if (ext !== 'xlsx' && ext !== 'csv') throw new Error('use a QuickBooks Transaction List or Profit and Loss (.xlsx), or a Bright Manager time export (.csv).');
    let parsed;
    if (ext === 'csv') {
      const text = await file.text();
      const head = (parseCSV(text.split(/\r?\n/, 1)[0])[0] || []).map((x) => x.trim().toLowerCase());
      parsed = head.includes('date changed') ? readAuditLog(text) : readBrightManager(text, rules);
    }
    else {
      const rows = await readXlsx(file);
      const title = rows.slice(0, 6).map((r) => (r || []).map((v) => String(v ?? '')).join(' ')).join(' ');
      parsed = /profit (and|&) loss/i.test(title) ? readProfitAndLoss(rows) : readTransactionList(rows);
    }
    if (parsed.kind === 'audit') return auditFile(file, parsed);
    if (parsed.kind !== 'time' && !parsed.months?.length) throw new Error('no months found in this file.');
    if (parsed.kind === 'time' && !parsed.entries?.length) throw new Error('no time entries found in this file.');
    const label = parsed.kind === 'time' ? 'Bright Manager' : parsed.kind === 'turnover' ? 'Profit and Loss' : 'QuickBooks';
    const first = parsed.kind === 'time' ? parsed.period_from.slice(0, 7) : parsed.months[0].month;
    const last = parsed.kind === 'time' ? parsed.period_to.slice(0, 7) : parsed.months[parsed.months.length - 1].month;

    // Is it this client's file?
    const names = parsed.clients;
    if (names.length > 1) throw new Error(`this ${label} file has ${names.length} clients (${names.join(', ')}). Export one client at a time.`);
    if (names.length === 1 && !matchClient(names[0], [client])) {
      const ok = await ask(`This ${label} file is for “${names[0]}”, not ${client.name}.`, [{ label: 'Save anyway', value: true }]);
      if (!ok) return;
    }

    let res;
    if (parsed.kind === 'time') {
      const send = (confirm) => api('/api/import/time', { method: 'POST', body: {
        client_id: client.id, file_name: file.name, period_from: parsed.period_from, period_to: parsed.period_to,
        replace_range: parsed.format === 'timelogs', confirm,
        entries: parsed.entries.map(({ guessed, ...e }) => e), // Full Description and notes are never sent
      } });
      res = await send(false);
      if (res.needs_confirm) {
        const ok = await ask(`This timelogs export replaces the ${res.existing} time entries (${res.hours} h) already in the hub for ${span(first, last)}, so nothing is counted twice.`, [{ label: 'Replace', value: true }]);
        if (!ok) return;
        res = await send(true);
      }
    } else if (parsed.kind === 'turnover') {
      const send = (replace) => api('/api/import/turnover', { method: 'POST', body: { client_id: client.id, file_name: file.name, months: parsed.months, replace } });
      res = await send(false);
      if (res.needs_confirm) {
        const list = res.clash.slice(0, 4).map(monthName).join(', ') + (res.clash.length > 4 ? ` and ${res.clash.length - 4} more` : '');
        const ok = await ask(`${list} already ${res.clash.length === 1 ? 'has a' : 'have'} different turnover${res.clash.length === 1 ? '' : ' figures'}.`, [{ label: 'Use this file', value: true }]);
        if (!ok) return;
        res = await send(true);
      }
    } else {
      const send = (replace) => api('/api/import/transactions', { method: 'POST', body: { client_id: client.id, file_name: file.name, months: parsed.months, replace } });
      res = await send(false);
      if (res.needs_confirm) {
        const list = res.clash.slice(0, 4).map(monthName).join(', ') + (res.clash.length > 4 ? ` and ${res.clash.length - 4} more` : '');
        const typed = res.typed ? ` (${res.typed === 1 ? 'one typed by hand' : `${res.typed} typed by hand`})` : '';
        const ok = await ask(`${list} already ${res.clash.length === 1 ? 'has' : 'have'} different transaction figures${typed}.`, [{ label: 'Use this file', value: true }]);
        if (!ok) return;
        res = await send(true);
      }
    }
    onSaved?.(res.months || []);
    toast(`Saved: ${label}, ${span(first, last)}`, {
      action: 'Undo',
      onAction: async () => {
        try { await api(`/api/clients/${client.id}/imports/${res.log_id}/undo`, { method: 'POST' }); toast('Undone'); onUndo?.(); } catch (e) { toast(e.message); }
      },
    });
  }

  // Audit log: only Adamant staff count. Names seen for the first time are asked about once, for all clients.
  async function auditFile(file, parsed) {
    const known = await api('/api/import/qb-users');
    const fresh = parsed.users.filter((u) => !known.staff.includes(u) && !known.ignore.includes(u));
    let staff = parsed.users.filter((u) => known.staff.includes(u));
    if (fresh.length) {
      const boxes = fresh.map((u) => ({ u, el: h('input', { type: 'checkbox', checked: !/administration|intuit|bank|app\b|system/i.test(u) }) }));
      const ok = await new Promise((resolve) => {
        const close = (v) => { box.remove(); resolve(v); };
        const box = h('div.warn.drop-ask', h('span', 'Audit log: tick who is Adamant staff (the rest, like the client or apps, isn’t counted). Asked once per name.'),
          ...boxes.map((b) => h('label.check', b.el, b.u)),
          h('button.btn.small', { onclick: () => close(true) }, 'Count their time'), h('button.btn.small', { onclick: () => close(false) }, 'Cancel'));
        notice.append(box);
      });
      if (!ok) return;
      const add = { staff: boxes.filter((b) => b.el.checked).map((b) => b.u), ignore: boxes.filter((b) => !b.el.checked).map((b) => b.u) };
      await api('/api/import/qb-users', { method: 'POST', body: add });
      staff = [...staff, ...add.staff];
    }
    const rows = auditTime(parsed.actions, staff);
    const res = await api('/api/import/audit', { method: 'POST', body: { client_id: client.id, file_name: file.name, from: parsed.from, to: parsed.to, rows } });
    onSaved?.(res.months || []);
    const hrs = rows.reduce((a, r) => a + r.minutes, 0) / 60;
    toast(`Saved: QuickBooks audit log, ${span(parsed.from, parsed.to)} · ${Math.round(hrs * 10) / 10} h`, {
      action: 'Undo',
      onAction: async () => { try { await api(`/api/clients/${client.id}/imports/${res.log_id}/undo`, { method: 'POST' }); toast('Undone'); onUndo?.(); } catch (e) { toast(e.message); } },
    });
  }

  return { choose: () => input.click() };
}
