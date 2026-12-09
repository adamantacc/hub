// Settings (owner and admin only): who sees what, charge-out rate, service sorting rules.
import { api, h, toast, section, formDialog } from '../lib.js';
import { me, roleLabel } from '../app.js';

export default {
  id: 'settings',
  title: 'Settings',
  section: 'Admin',
  bottom: true, // shown as a small link at the bottom of the menu, above who you are
  needs: 'settings',
  async render(el) {
    const [data, setup] = await Promise.all([api('/api/people'), api('/api/import/setup')]);
    el.append(h('div.page-head', h('h1.page-title', 'Settings')));

    // ---- People & access ----
    const ppl = section({ key: 'settings.people', title: 'People and access', tools: h('button.btn.small', {
      onclick: async () => {
        const v = await formDialog({ title: 'Add a person', submitLabel: 'Add', fields: [
          { name: 'name', label: 'Name' }, { name: 'email', label: 'Adamant Google email', type: 'email' }] });
        if (!v) return;
        try { await api('/api/people', { method: 'POST', body: v }); toast('Added — now tick what they can see'); location.reload(); } catch (e) { toast(e.message); }
      },
    }, 'Add person') });
    ppl.count.textContent = data.people.filter((p) => p.active).length;
    const update = async (email, b) => {
      try { await api(`/api/people/${encodeURIComponent(email)}`, { method: 'PUT', body: b }); toast('Saved'); }
      catch (e) { toast(e.message); location.reload(); }
    };
    const rows = data.people.map((p) => {
      const full = p.role === 'owner' || p.role === 'admin';
      const self = p.email === me.person.email;
      const role = h('select.input', { disabled: self || (p.role === 'owner' && me.person.role !== 'owner'), onchange: async () => { await update(p.email, { role: role.value }); location.reload(); } },
        ['owner', 'admin', 'staff'].filter((r) => r !== 'owner' || me.person.role === 'owner' || p.role === 'owner')
          .map((r) => h('option', { value: r, selected: r === p.role }, roleLabel(r))));
      const ticks = data.sections.map((s) => {
        const box = h('input', { type: 'checkbox', checked: full || p.sections.includes(s.key), disabled: full || !p.active,
          onchange: () => {
            const set = new Set(p.sections);
            box.checked ? set.add(s.key) : set.delete(s.key);
            p.sections = [...set];
            update(p.email, { sections: p.sections });
          } });
        return h('td.tickcell', h('label.check', box));
      });
      const active = h('input', { type: 'checkbox', checked: !!p.active, disabled: self, onchange: async () => { await update(p.email, { active: active.checked ? 1 : 0 }); location.reload(); } });
      return h('tr', { class: p.active ? null : 'off' },
        h('td', h('div', p.name), h('div.person-email', p.email)),
        h('td', role), ...ticks,
        h('td.tickcell', h('label.check', active)));
    });
    ppl.body.append(
      h('div.table-wrap', h('table.access',
        h('thead', h('tr', h('th', 'Person'), h('th', 'Role'), data.sections.map((s) => h('th.tickcell', { title: s.hint }, s.label)), h('th.tickcell', 'Can sign in'))),
        h('tbody', rows))),
      h('p.note', { style: 'margin-top:12px' }, 'Owner and admin see everything, including Settings. Staff see only the sections ticked. Clients: the client list and client details. Pricing: client fees, insights, the price list and file imports. Once Google Drive is connected, ticking a section will also share its Drive file with that person.'),
    );
    el.append(ppl.el);

    // ---- Service rules ----
    const rs = section({ key: 'settings.rules', title: 'Sorting time into services' });
    let rules = setup.rules.map((r) => ({ pattern: r.pattern, service: r.service }));
    const list = h('div');
    const draw = () => list.replaceChildren(
      h('div.rule-row.svc-head', h('span', 'If the description contains any of these words'), h('span', 'the service is'), h('span')),
      ...rules.map((r, i) => {
        const w = h('input.input', { value: r.pattern, oninput: () => (r.pattern = w.value) });
        const s = h('input.input', { value: r.service, oninput: () => (r.service = s.value) });
        return h('div.rule-row', w, s, h('button.icon-btn', { title: 'Remove', onclick: () => (rules.splice(i, 1), draw()) }, '×'));
      }));
    draw();
    rs.body.append(list,
      h('p.note', { style: 'margin:10px 0' }, 'Rules are checked from the top; the first match wins. Separate words with commas; a word matches the start of a word, in any language. Saving also sorts time that is still Unsorted.'),
      h('div.import-actions',
        h('button.btn', { onclick: () => (rules.push({ pattern: '', service: '' }), draw()) }, 'Add rule'),
        h('button.btn.primary', { onclick: async () => {
          try { const res = await api('/api/rules', { method: 'PUT', body: { rules } }); toast(res.sorted ? `Rules saved · ${res.sorted} unsorted entries now sorted` : 'Rules saved'); } catch (e) { toast(e.message); }
        } }, 'Save rules')));
    el.append(rs.el);

    // ---- Same person, different names: Bright Manager and QuickBooks can name one person differently ----
    const sp = section({ key: 'settings.aliases', title: 'Same person' });
    let aliases = Object.entries((await api('/api/people-aliases')).aliases).map(([from, to]) => ({ from, to }));
    const aliasList = h('div');
    const drawAliases = () => aliasList.replaceChildren(
      h('div.rule-row.svc-head', h('span', 'Name in the files (first name)'), h('span', 'Show as'), h('span')),
      ...aliases.map((x, i) => {
        const f = h('input.input', { value: x.from, oninput: () => (x.from = f.value) });
        const t = h('input.input', { value: x.to, oninput: () => (x.to = t.value) });
        return h('div.rule-row', f, t, h('button.icon-btn', { title: 'Remove', onclick: () => (aliases.splice(i, 1), drawAliases()) }, '×'));
      }));
    drawAliases();
    sp.body.append(aliasList,
      h('p.note', { style: 'margin:10px 0' }, 'For one person who appears under different names, e.g. “Tatsiana” in QuickBooks and “Tatyana” in Bright Manager. Applies to every client.'),
      h('div.import-actions',
        h('button.btn', { onclick: () => (aliases.push({ from: '', to: '' }), drawAliases()) }, 'Add name'),
        h('button.btn.primary', { onclick: async () => {
          try { await api('/api/people-aliases', { method: 'PUT', body: { aliases } }); toast('Saved'); } catch (e) { toast(e.message); }
        } }, 'Save')));
    el.append(sp.el);

    // ---- Bulk import: earlier files read on a computer by tools/bulk-import.mjs ----
    const bi = section({ key: 'settings.bulk', title: 'Bulk import of earlier files', closed: true });
    const area = h('div');
    const input = h('input', { type: 'file', accept: '.json', style: 'display:none', onchange: () => input.files[0] && preview(input.files[0]) });
    bi.body.append(input,
      h('p.note', { style: 'margin:14px 0 10px' }, 'Load hub-import.json made by the bulk import script (see the README). New companies are added as clients with just their name. Only empty months are filled; nothing already in the hub is changed. Each company can be undone from its Files list.'),
      h('div.import-actions', h('button.btn', { onclick: () => input.click() }, 'Choose hub-import.json')),
      area);
    el.append(bi.el);

    async function preview(file) {
      input.value = '';
      let data;
      try { data = JSON.parse(await file.text()); } catch { return toast('That isn’t a hub-import.json file'); }
      if (data.kind !== 'adamant-hub-bulk' || !Array.isArray(data.companies)) return toast('That isn’t a hub-import.json file');
      const cos = data.companies;
      const { matches } = await api('/api/import/bulk/check', { method: 'POST', body: { companies: cos.map((c) => ({ name: c.name, other_names: c.other_names })) } });
      const count = (c, k) => Object.values(c.months).filter((m) => m[k] != null).length;
      const isNew = matches.filter((m) => !m).length;
      const go = h('button.btn.primary', { onclick: () => run(cos, matches, rows, go) }, `Import ${cos.length} companies`);
      const rows = cos.map((c, i) => {
        const res = h('td.notes', '');
        return { res, tr: h('tr',
          h('td', c.name, c.other_names?.length ? h('div.note', `Also: ${c.other_names.join(', ')}`) : null),
          h('td.cat', matches[i] ? `Existing: ${matches[i].name}` : h('span.tag.peach', 'New client')),
          h('td.r', count(c, 'transactions') || '—'), h('td.r', count(c, 'turnover') || '—'), h('td.r', c.time_entries.length || '—'), res) };
      });
      area.replaceChildren(
        h('p', { style: 'margin:14px 0 8px' }, `${cos.length} companies: ${cos.length - isNew} already in the hub, ${isNew} new.`),
        h('div.table-wrap', h('table.mini',
          h('thead', h('tr', h('th', 'Company'), h('th', 'In the hub'), h('th.r', 'Months of transactions'), h('th.r', 'Months of turnover'), h('th.r', 'Time entries'), h('th', 'Result'))),
          h('tbody', rows.map((r) => r.tr)))),
        h('div.import-actions', { style: 'margin-top:10px' }, go));
    }

    async function run(cos, matches, rows, go) {
      go.disabled = true;
      let done = 0;
      for (let i = 0; i < cos.length; i++) {
        go.textContent = `Importing ${i + 1} of ${cos.length}…`;
        try {
          const r = await api('/api/import/bulk/company', { method: 'POST', body: { company: cos[i], client_id: matches[i]?.id } });
          rows[i].res.replaceChildren(h('a', { href: `#/monitor?id=${r.client_id}` }, r.result));
          done++;
        } catch (e) { rows[i].res.replaceChildren(h('span.warn-text', e.message)); }
      }
      go.textContent = `Done: ${done} of ${cos.length}`;
      toast(`Imported ${done} of ${cos.length} companies`);
    }
  },
};
