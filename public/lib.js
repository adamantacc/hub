// Shared helpers for all module pages.

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) window.dispatchEvent(new CustomEvent('auth-required', { detail: data.login }));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  return data;
}

/** h('div.class#id', {attrs, onclick}, ...children) */
export function h(tag, attrs, ...children) {
  const [, name = 'div', rest = ''] = tag.match(/^([a-z0-9]*)(.*)$/i);
  const el = document.createElement(name || 'div');
  for (const part of rest.match(/[.#][^.#]+/g) || []) {
    if (part[0] === '.') el.classList.add(part.slice(1));
    else el.id = part.slice(1);
  }
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className += ' ' + v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 'YYYY-MM-DD' → '24 Nov 2026' (year omitted for the current year) */
export function fmtDate(d) {
  if (!d) return '';
  const [y, m, day] = d.slice(0, 10).split('-').map(Number);
  const sameYear = y === new Date().getFullYear();
  return `${day} ${MONTHS[m - 1]}${sameYear ? '' : ' ' + y}`;
}

export const todayISO = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
};

/** Days from today until a YYYY-MM-DD date (negative = past). */
export function daysUntil(d) {
  if (!d) return null;
  const a = new Date(todayISO() + 'T00:00:00');
  const b = new Date(d.slice(0, 10) + 'T00:00:00');
  return Math.round((b - a) / 864e5);
}

let toastTimer;
export function toast(msg, { action, onAction } = {}) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  if (action) {
    // Optional button in the toast, e.g. Undo. Stays a little longer so there's time to click.
    el.append(' ', h('button.toast-btn', { onclick: () => { el.classList.remove('show'); onAction?.(); } }, action));
  }
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), action ? 5000 : 2600);
}

/**
 * Opens a form dialog. fields: [{ name, label, type, options, full, value }]
 * Resolves with the form values, 'delete', or null if cancelled.
 */
export function formDialog({ title, fields, submitLabel = 'Save', onDelete }) {
  return new Promise((resolve) => {
    const inputs = {};
    const grid = h('div.form-grid',
      fields.map((f) => {
        let input;
        if (f.type === 'select') {
          input = h('select.input', { name: f.name },
            f.options.map(([v, label]) => h('option', { value: v, selected: String(f.value ?? '') === String(v) }, label)));
        } else if (f.type === 'textarea') {
          input = h('textarea.input', { name: f.name, rows: 3 });
          input.value = f.value ?? '';
        } else if (f.type === 'checkbox') {
          input = h('input', { type: 'checkbox', name: f.name, checked: !!f.value });
          inputs[f.name] = input;
          return h('label.check', { class: f.full ? 'full' : '' }, input, f.label);
        } else {
          input = h('input.input', { name: f.name, type: f.type || 'text', value: f.value ?? '', list: f.list, step: f.step });
        }
        inputs[f.name] = input;
        return h('label', { class: f.full ? 'full' : '' }, f.label, input);
      })
    );
    const dlg = h('dialog');
    const close = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    const form = h('form', {
      onsubmit: (e) => {
        e.preventDefault();
        const out = {};
        for (const [k, el] of Object.entries(inputs)) out[k] = el.type === 'checkbox' ? el.checked : el.value.trim();
        close(out);
      },
    },
      h('h3', title),
      grid,
      h('div.dialog-actions',
        onDelete && h('button.btn.danger', { type: 'button', onclick: () => confirm('Delete this?') && close('delete') }, 'Delete'),
        h('div.right',
          h('button.btn', { type: 'button', onclick: () => close(null) }, 'Cancel'),
          h('button.btn.primary', { type: 'submit' }, submitLabel)))
    );
    dlg.append(form);
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(null); });
    document.body.append(dlg);
    dlg.showModal();
    (Object.values(inputs).find((i) => !i.value) || Object.values(inputs)[0])?.focus();
  });
}

/** Small wrapper around localStorage (may be unavailable — never throws). */
export const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem('hub.' + key);
      return v == null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem('hub.' + key, JSON.stringify(value));
    } catch {}
  },
};

/**
 * Collapsible section: header with chevron + title + count, optional tools on the right.
 * Open/closed state is remembered per `key`. Returns { el, body, count }.
 */
export function section({ key, title, tools, closed = false }) {
  const count = h('span.count');
  const body = h('div.section-body');
  const el = h('section.section', { class: store.get(`sec.${key}`, closed) ? 'closed' : null });
  const toggle = () => {
    el.classList.toggle('closed');
    store.set(`sec.${key}`, el.classList.contains('closed'));
  };
  // The whole header line opens and closes the section; the tools on it (period pickers, arrows) keep their own clicks.
  el.append(
    h('div.section-head', { onclick: (e) => { if (!e.target.closest('.section-tools')) toggle(); } },
      h('button.section-title', { type: 'button' }, title, count),
      tools && h('div.section-tools.filters', tools),
      h('button.chev-btn', { type: 'button', 'aria-label': `Show or hide ${title}` }, h('span.chev', '▾'))),
    body
  );
  return { el, body, count };
}

/** Sortable table header helper. */
export function sortRows(rows, key, dir) {
  const m = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = a[key] ?? '', y = b[key] ?? '';
    if (x === y) return 0;
    if (x === '') return 1;
    if (y === '') return -1;
    return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * m;
  });
}

/**
 * Double-click editing for a table cell or any element: swaps it for an input,
 * Enter or leaving the field saves, Escape cancels. onSave(value) may be async.
 */
export function editable(el, { value = '', type = 'text', list, placeholder } = {}, onSave) {
  el.classList.add('editable');
  el.title = el.title || 'Double-click to edit';
  el.addEventListener('dblclick', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (el.querySelector('.cell-edit')) return;
    const input = h('input.cell-edit', { type, value: value ?? '', placeholder: placeholder || '', list: list || null });
    const before = [...el.childNodes];
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      const v = input.value.trim();
      if (save && v !== (value ?? '')) {
        try { await onSave(v); return; } catch (err) { toast(err.message); }
      }
      el.replaceChildren(...before);
    };
    input.onkeydown = (ev) => {
      if (ev.key === 'Enter') (ev.preventDefault(), finish(true));
      if (ev.key === 'Escape') finish(false);
    };
    input.onblur = () => finish(true);
    el.replaceChildren(input);
    input.focus();
    if (type === 'text' || type === 'url') input.select();
  });
  return el;
}
