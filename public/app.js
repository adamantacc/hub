// App shell: who's signed in, menu, routing between pages.
import { pages } from './modules/index.js';
import { h, toast, store } from './lib.js';

const shell = document.getElementById('shell');
const nav = document.getElementById('nav-links');
const navBottom = document.getElementById('nav-bottom');
const view = document.getElementById('view');
const mobile = matchMedia('(max-width: 860px)');
let current = null;
export let me = null; // { person, dev, people }

// ---- Menu show / hide ----
function setCollapsed(v) {
  shell.classList.toggle('collapsed', v);
  if (!mobile.matches) store.set('navCollapsed', v);
}
setCollapsed(mobile.matches ? true : store.get('navCollapsed', false));
document.getElementById('close-nav').onclick = () => setCollapsed(true);
document.getElementById('open-nav').onclick = () => setCollapsed(false);
document.getElementById('scrim').onclick = () => setCollapsed(true);

export const canSee = (section) => !!me?.person.sections.includes(section);
const visiblePages = () => pages.filter((p) => !p.needs || canSee(p.needs));

function renderNav(active, query) {
  const activePage = pages.find((x) => x.id === active);
  const parent = typeof activePage?.parent === 'function' ? activePage.parent(query) : activePage?.parent;
  const items = [];
  const sections = [...new Set(visiblePages().filter((p) => !p.hidden && !p.bottom).map((p) => p.section))];
  // Each group folds open or closed by clicking its title; remembered on this computer.
  // The group holding the page you're on always stays open.
  const folded = store.get('navFolded', {});
  for (const sec of sections) {
    // Pages with no section (Clients) sit at the top, with no heading.
    if (!sec) {
      items.push(h('div.nav-items.nav-main', visiblePages().filter((x) => !x.hidden && !x.section).map((p) => {
        const on = p.id === active || p.id === parent;
        return h('a', { href: `#/${p.id}`, class: on ? 'active indent' : 'indent' }, h('span.nav-label', p.title), h('span.badge'));
      })));
      continue;
    }
    const links = visiblePages().filter((x) => !x.hidden && x.section === sec).map((p) => {
      const on = p.id === active || p.id === parent;
      return h('a', { href: `#/${p.id}`, class: on ? 'active indent' : 'indent' }, h('span.nav-label', p.title), h('span.badge'));
    });
    const hasActive = links.some((a) => a.classList.contains('active'));
    const closed = folded[sec] && !hasActive;
    const box = h('div.nav-items', { class: closed ? 'closed' : null }, links);
    const head = h('button.nav-group', { type: 'button', 'aria-expanded': String(!closed), onclick: () => {
      const nowClosed = !box.classList.contains('closed');
      if (nowClosed && hasActive) return; // keep the open page's group open
      box.classList.toggle('closed', nowClosed);
      head.setAttribute('aria-expanded', String(!nowClosed));
      folded[sec] = nowClosed; store.set('navFolded', folded);
    } }, h('span.nav-group-label', sec), h('span.nav-chev', '›'));
    items.push(head, box);
  }
  nav.replaceChildren(...items);

  // Bottom: who you are. On your computer, a "View as" switch to test each person's view.
  // Online, Cloudflare Access keeps you signed in for a while; this ends that session on this browser.
  const signOut = me.dev ? null : h('a.who-signout', { href: '/cdn-cgi/access/logout' }, 'Sign out');
  // Admin pages (Settings) sit here as small links, not as a menu group.
  const adminLinks = visiblePages().filter((p) => p.bottom).map((p) =>
    h('a.who-link', { href: `#/${p.id}`, class: p.id === active ? 'on' : null }, p.title));
  const who = h('div.whoami', ...adminLinks, h('div.who-name', me.person.name),
    h('div.who-email', { title: me.person.email }, me.person.email), signOut);
  let viewAs = '';
  if (me.dev) {
    const sel = h('select.input.viewas', {
      onchange: () => {
        document.cookie = `view_as=${encodeURIComponent(sel.value)}; path=/; SameSite=Lax`;
        location.hash = '#/';
        location.reload();
      },
    }, me.people.map((p) => h('option', { value: p.email, selected: p.email === me.person.email }, `${p.name} · ${roleLabel(p.role)}`)));
    viewAs = h('label.viewas-wrap', h('span.viewas-label', 'View as (test only)'), sel);
  }
  navBottom.replaceChildren(viewAs, who);
}
export const roleLabel = (r) => ({ owner: 'Owner', admin: 'Admin', staff: 'Staff' }[r] || r);

// ---- Clock in the masthead ----
const clockEl = document.getElementById('brand-clock');
const pad = (n) => String(n).padStart(2, '0');
function drawClock() {
  const d = new Date();
  clockEl.replaceChildren(h('span.brand-time', pad(d.getHours()), h('span.brand-colon', ':'), pad(d.getMinutes())));
}
drawClock();
setInterval(drawClock, 15000);

function showNoAccess(msg) {
  shell.classList.add('signin');
  view.replaceChildren(h('div.login', h('h1', 'Adamant Hub'), h('p.sub', msg || 'This Google account has no access to the hub. Ask the owner or admin to add you.')));
}

async function route() {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const all = visiblePages();
  if (!all.length) return showNoAccess('You don’t have any sections yet. Ask the owner or admin to give you access.');
  const page = all.find((p) => p.id === path) || all.find((p) => !p.hidden);
  if (current?.destroy) current.destroy();
  shell.classList.remove('signin');
  if (mobile.matches) setCollapsed(true);
  renderNav(page.id, new URLSearchParams(query));
  document.title = `${page.title} · Adamant Hub`;
  view.replaceChildren();
  window.scrollTo(0, 0);
  try {
    current = (await page.render(view, new URLSearchParams(query))) || null;
  } catch (e) {
    view.append(h('p.empty', e.message));
  }
}

async function start() {
  const res = await fetch('/api/me');
  if (!res.ok) return showNoAccess((await res.json().catch(() => ({}))).error);
  me = await res.json();
  route();
}

window.addEventListener('auth-required', () => showNoAccess());
window.addEventListener('hashchange', route);
start();
