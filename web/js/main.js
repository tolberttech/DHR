import { h, icon } from './dom.js';
import { initLanguage, t, tn } from './i18n.js';
import * as store from './store.js';
import { closeSheets, errorText, form, toast } from './ui.js';
import { hasRole } from '../shared/schema.js';
import { entry } from './views/entry.js';
import { todayPage, patientsPage } from './views/lists.js';
import { patientPage, summaryPage } from './views/patient.js';
import { visitPage } from './views/visit.js';
import { reportsPage } from './views/reports.js';
import { auditPage, backupPage, devicesPage, morePage, staffPage, syncPage } from './views/admin.js';

const CARE = ['clerk', 'nurse', 'clinician', 'lab', 'pharmacy'];
const ADMIN = ['admin', 'system'];
// path: [page, roles, menu label, icon, shown in the phone bar]
const ROUTES = {
  today: [todayPage, ['nurse', 'clinician', 'lab', 'pharmacy', 'clerk'], 'nav.today', 'today', 1],
  patients: [patientsPage, CARE, 'nav.patients', 'people', 1],
  patient: [patientPage, CARE], summary: [summaryPage, CARE], visit: [visitPage, ['nurse', 'clinician']],
  reports: [reportsPage, ['manager', 'nurse', 'clinician'], 'nav.reports', 'report', 1],
  staff: [staffPage, ADMIN, 'nav.staff', 'staff', 1], devices: [devicesPage, ADMIN, 'nav.devices', 'phone'],
  audit: [auditPage, ['admin', 'system', 'manager'], 'nav.audit', 'log'], backup: [backupPage, ['system'], 'nav.backup', 'save', 1],
  sync: [syncPage, null], more: [morePage, null, 'nav.more', 'more', 1],
};
const PARENT = { patient: 'patients', visit: 'patients', summary: 'patients', sync: 'more' };
export const menu = () => Object.entries(ROUTES).filter(([, r]) => r[2] && allowed(r));
const allowed = (r) => !r[1] || hasRole(store.state.user, r[1]);

const app = document.getElementById('app');
let view = null; let shownUser = null; let shell = null; let accounts = {}; let lastName = '';

function parse() {
  const [path, ...args] = location.hash.replace(/^#\/?/, '').split('/');
  return [Object.hasOwn(ROUTES, path) && allowed(ROUTES[path]) ? path : menu()[0][0], args];
}
function buildShell() {
  const items = menu();
  const item = ([path, r]) => h('a', { href: `#/${path}`, 'data-path': path }, icon(r[3]), h('span', t(r[2])));
  const status = h('a.syncstate', { href: '#/sync' });
  const main = h('main', { id: 'main' });
  const bar = items.filter(([p, r]) => r[4] && p !== 'more').slice(0, 4);
  shell = { status, main, banner: h('div.banner', { role: 'status', hidden: true }),
    el: h('div.shell',
      h('a.skip', { href: '#main', onclick: (e) => { e.preventDefault(); main.querySelector('h1')?.focus(); } }, t('skip')),
      h('header.top', h('div.where', h('strong', store.state.user.facility.name), h('span', store.state.user.name)), status, h('button.lockbtn', { type: 'button', onclick: store.lock, 'aria-label': t('lock') }, icon('lock'), h('span', t('lock')))),
      h('nav.rail', { 'aria-label': t('nav.main') }, items.map(item)), null, main,
      h('nav.tabs', { 'aria-label': t('nav.main') }, [...bar, ['more', ROUTES.more]].map(item))) };
  shell.main.before(shell.banner);
  app.replaceChildren(shell.el);
}
function paintStatus() {
  const { net, syncing } = store.state;
  const n = store.waiting().length; const bad = store.problems().length;
  const [tone, ic, text] = bad ? ['bad', 'alert', tn('sync.problems', bad)]
    : net === 'ok' ? (n ? ['busy', 'cloud', tn('sync.sending', n)] : ['good', 'check', syncing && !store.state.loaded ? t('sync.loading') : t('sync.saved')])
      : ['off', 'off', n ? tn('sync.waiting', n) : t('sync.offline')];
  shell.status.className = `syncstate ${tone}`;
  shell.status.replaceChildren(icon(ic), h('span', text));
  const auth = net === 'auth';
  if (shell.banner.hidden === auth) {
    shell.banner.hidden = !auth;
    shell.banner.replaceChildren(h('span', t('auth.again')), h('button.btn.small', { type: 'button', onclick: askPassword }, t('auth.signin')));
  }
}
function askPassword() {
  form({ title: t('auth.signin'), submit: t('auth.signin'), intro: t('auth.why'), fields: [{ name: 'password', type: 'password', label: t('login.password'), required: true, autocomplete: 'current-password' }],
    onsubmit: ({ password }) => store.login(store.state.user.username, password) });
}

async function render(navigated) {
  const { user } = store.state;
  if (!user || user.mustChange) {
    const want = user ? `change${user.id}` : 'login';
    if (shownUser !== want) {
      if (shownUser && !user) closeSheets();
      shownUser = want; shell = view = null;
      app.replaceChildren(await entry(user ? 'change' : 'login', { accounts, lastName, onlogin: (n) => { lastName = n; } }));
      [...app.querySelectorAll('input')].find((x) => !x.value)?.focus();
    }
    return;
  }
  const who = `${user.id}|${user.roles}`;
  if (shownUser !== who || !shell) { shownUser = who; buildShell(); navigated = true; }
  lastName = user.username;
  const [path, args] = parse();
  const at = [path, ...args].join('/');
  if (navigated || view?.at !== at) {
    closeSheets();
    view = { at, page: ROUTES[path][0](...args) };
    shell.main.replaceChildren(view.page.el ?? h('div'));
    for (const a of shell.el.querySelectorAll('nav a')) a.toggleAttribute('aria-current', a.dataset.path === path || a.dataset.path === PARENT[path]);
    scrollTo(0, 0);
  }
  view.page.update?.();
  document.title = `${shell.main.querySelector('h1')?.textContent ?? ''} · ${t('app')}`;
  paintStatus();
}

// Lock after 10 quiet minutes: clinic phones and computers are shared.
let last = Date.now();
for (const ev of ['pointerdown', 'keydown', 'scroll']) addEventListener(ev, () => { last = Date.now(); }, { passive: true, capture: true });
const idle = () => { if (store.state.user && Date.now() - last > 6e5) store.lock(); };
setInterval(idle, 15000); document.addEventListener('visibilitychange', idle);

async function boot() {
  await initLanguage();
  if (!globalThis.isSecureContext || !crypto.subtle || !crypto.randomUUID || !globalThis.indexedDB) {
    app.replaceChildren(h('div.boot', h('h1', t('insecure.title')), h('p', t('insecure.text'))));
    return;
  }
  try { ({ accounts } = await store.initDevice()); } catch (e) { console.error(e); app.replaceChildren(h('div.boot', h('h1', t('nostorage.title')), h('p', t('nostorage.text')))); return; }
  store.onChange(() => render(false));
  addEventListener('hashchange', () => { if (store.state.user) render(true); });
  await render(true);
  store.checkBlocked().then((b) => { if (b) toast(t('err.device_revoked'), 'bad'); });
  if ('serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller; let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !reloading) { reloading = true; location.reload(); } });
    try {
      const reg = await navigator.serviceWorker.register('/sw.js');
      const offer = (w) => { if (w && navigator.serviceWorker.controller) toast(t('update.ready'), 'good', { label: t('update.now'), run: () => w.postMessage('update') }); };
      offer(reg.waiting);
      reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed') offer(w); }); });
    } catch { /* the app still works, but only opens with a connection */ }
  }
}
addEventListener('unhandledrejection', (e) => { console.error(e.reason); toast(errorText(e.reason), 'bad'); });
boot();
