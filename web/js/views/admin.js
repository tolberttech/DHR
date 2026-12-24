import { h, icon } from '../dom.js';
import { LANGUAGES, fmtDateTime, fmtDay, has, lang, setLanguage, t, tn } from '../i18n.js';
import { alertBox, btn, confirm, empty, errorText, form, fullName, pageHead, section, sheet, table, tag, toast } from '../ui.js';
import * as store from '../store.js';
import { ROLES, hasRole } from '../../shared/schema.js';
import { COUNTIES } from '../../shared/catalog.js';
import { menu } from '../main.js';
import { changeForm } from './entry.js';
import { download } from './reports.js';
import { show } from './forms.js';

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const post = (path, body = {}, method = 'POST') => store.api(path, { method, body });
/** A page whose content comes from the server, with loading and error states. */
function remote(head, load) {
  const body = h('div.stack', empty(t('loading')));
  const reload = async () => { try { body.replaceChildren(...[await load(reload)].flat().filter(Boolean)); } catch (e) { if (!store.state.user) return; if (e.status === 401) store.syncNow(); body.replaceChildren(empty(e.status === 0 ? t('needs.connection') : errorText(e), btn(t('retry'), reload))); } };
  reload();
  return { el: h('div', head(reload), body) };
}

// ---- Staff --------------------------------------------------------------
const roleOptions = () => ROLES.filter((r) => r !== 'system' || hasRole(store.state.user, ['system'])).map((r) => [r, t(`role.${r}`), t(`role.${r}.hint`)]);
const showPassword = (name, password) => sheet(t('staff.passtitle'), h('div.formbody', h('p', t('staff.passtext', { name })), h('p.bigcode', password), h('p.small', t('staff.passonce')), h('footer', btn(t('done'), (e) => e.target.closest('dialog').close(), { kind: 'primary' }))));
export function staffPage() {
  const owner = hasRole(store.state.user, ['system']); let facilities = [];
  return remote((reload) => pageHead(t('nav.staff'), { sub: t('staff.sub'), actions: [owner && btn(t('facility.add'), () => form({ title: t('facility.add'), fields: [{ name: 'name', label: t('setup.name'), required: true, max: 100 }, { name: 'code', label: t('setup.short'), hint: t('setup.shorthint'), required: true, max: 6, caps: 'characters' }, { name: 'county', type: 'select', label: t('f.county'), options: COUNTIES.map((c) => [c, c]) }], onsubmit: async (v) => { await post('facilities', v); toast(t('saved')); reload(); } })),
    btn(t('staff.add'), () => form({ title: t('staff.add'), wide: true, value: { facilityId: String(store.state.user.facility.id) }, fields: [{ name: 'name', label: t('staff.name'), required: true, max: 100, caps: 'words' }, { name: 'username', label: t('login.username'), hint: t('staff.usernamehint'), required: true, max: 40, caps: 'none' }, ...(facilities.length > 1 ? [{ name: 'facilityId', type: 'select', label: t('setup.facility'), required: true, options: facilities.map((f) => [String(f.id), f.name]) }] : []), { name: 'roles', type: 'checks', label: t('staff.roles'), hint: t('staff.roleshint'), required: true, options: roleOptions() }], onsubmit: async (v) => { const r = await post('users', v); reload(); setTimeout(() => showPassword(v.name, r.password)); } }), { kind: 'primary', ic: 'plus' })] }),
  async (reload) => {
    const [{ users }, f] = await Promise.all([store.api('users'), store.api('facilities')]); facilities = f.facilities;
    return h('div.panel', h('ul.people', users.map((u) => h(`li.person${u.active ? '' : '.void'}`, h('button.personbtn', { type: 'button', onclick: () => staffSheet(u, reload) }, h('span.name', u.name), h('span.meta', u.username, facilities.length > 1 && h('span', u.facility.name)), h('span.extra', u.active ? u.roles.map((r) => tag('plain', t(`role.${r}`))) : tag('bad', t('staff.off')), h('small', u.lastLogin ? t('staff.last', { at: fmtDay(iso(u.lastLogin)) }) : t('staff.never'))))))));
  });
}
function staffSheet(u, reload) {
  form({ title: u.name, wide: true, value: { name: u.name, roles: u.roles }, fields: [{ name: 'name', label: t('staff.name'), required: true, max: 100 }, { name: 'roles', type: 'checks', label: t('staff.roles'), required: true, options: roleOptions() }],
    onsubmit: async (v) => { await post(`users/${u.id}`, v, 'PATCH'); toast(t('saved')); reload(); } }).then((s) => s.el.querySelector('footer').before(h('div.row',
    btn(t('staff.reset'), () => { s.close(); confirm(t('staff.reset'), t('staff.resettext', { name: u.name }), t('staff.reset'), async () => { const r = await post(`users/${u.id}/reset`); reload(); setTimeout(() => showPassword(u.name, r.password)); }, { danger: false }); }),
    u.active ? btn(t('staff.disable'), () => { s.close(); confirm(t('staff.disable'), t('staff.disabletext', { name: u.name }), t('staff.disable'), async () => { await post(`users/${u.id}`, { active: false }, 'PATCH'); reload(); }); }) : btn(t('staff.enable'), async () => { await post(`users/${u.id}`, { active: true }, 'PATCH'); s.close(); reload(); }))));
}

export const devicesPage = () => remote(() => pageHead(t('nav.devices'), { sub: t('dev.sub') }), async (reload) => {
  const { devices, current } = await store.api('devices');
  return h('div.panel', h('ul.recs', devices.map((d) => h('li.rec', h('div.main', h('strong', `${d.label} (${d.code})`), h('p', d.users ?? t('dev.nouser')), h('p.small', t('dev.seen', { at: fmtDateTime(iso(d.seen_at)) }))), h('div.side', d.id === current && tag('info', t('dev.this')), !!d.revoked && tag('bad', t('dev.blocked'))),
    d.id !== current && (d.revoked ? btn(t('dev.unblock'), async () => { await post(`devices/${d.id}/block`, { blocked: false }); reload(); }, { kind: 'small' }) : btn(t('dev.block'), () => confirm(t('dev.block'), t('dev.blocktext'), t('dev.block'), async () => { await post(`devices/${d.id}/block`); reload(); }), { kind: 'small' }))))));
});

export function auditPage() {
  let group = ''; const list = h('div'); const more = h('div.row'); let rows = [];
  const line = (r) => [fmtDateTime(r.at), r.user ?? '–', [has(`audit.${r.action}`) ? t(`audit.${r.action}`) : r.action, r.type && r.action.startsWith('record') && ` (${t(`type.${r.type}`)})`], r.healthId ?? r.detail.user ?? r.detail.code ?? r.detail.month ?? r.detail.name ?? '', (r.detail.fields ?? []).map((f) => (has(`f.${f}`) ? t(`f.${f}`) : f)).join(', '), r.device ?? ''];
  const load = async (reset) => {
    try {
      const r = await store.api(`audit?group=${group}${reset || !rows.length ? '' : `&before=${rows.at(-1).n}`}`);
      rows = reset ? r.rows : [...rows, ...r.rows];
      list.replaceChildren(rows.length ? table([t('audit.when'), t('audit.who'), t('audit.did'), t('audit.on'), t('audit.fields'), t('audit.device')], rows.map(line), 'cards') : empty(t('audit.none')));
      more.replaceChildren(...(r.rows.length === 100 ? [btn(t('more'), () => load(false))] : []));
    } catch (e) { list.replaceChildren(empty(e.status === 0 ? t('needs.connection') : errorText(e))); }
  };
  const pick = h('select', { 'aria-label': t('audit.show'), onchange: () => { group = pick.value; load(true); } }, [['', 'all'], ['record', 'records'], ['patient', 'views'], ['login', 'logins'], ['user', 'staff'], ['access', 'denied'], ['backup', 'backups'], ['report', 'reports']].map(([v, k]) => h('option', { value: v }, t(`audit.g.${k}`))));
  load(true);
  return { el: h('div', pageHead(t('nav.audit'), { sub: t('audit.sub'), actions: [pick, btn(t('audit.verify'), async () => { try { const r = await store.api('audit/verify'); toast(r.ok ? t('audit.ok', { n: r.count }) : t('audit.broken', { n: r.brokenAt }), r.ok ? 'good' : 'bad'); } catch (e) { toast(errorText(e), 'bad'); } }, { ic: 'check' })] }), h('div.panel', list, more)) };
}

export const backupPage = () => remote((reload) => pageHead(t('nav.backup'), { sub: t('bk.sub'), actions: btn(t('bk.now'), async (e) => { const b = e.currentTarget; b.disabled = true; try { await post('backups'); toast(t('bk.saved')); reload(); } catch (x) { toast(errorText(x), 'bad'); } b.disabled = false; }, { kind: 'primary', ic: 'save' }) }), async (reload) => {
  const { backups, hasPassphrase } = await store.api('backups');
  const setPass = () => form({ title: t('bk.pass'), intro: t('bk.passtext'), fields: [{ name: 'passphrase', label: t('bk.pass'), hint: t('bk.passhint'), required: true, max: 200, caps: 'none' }], onsubmit: async (v) => { await post('backups/passphrase', v); toast(t('saved')); reload(); } });
  const last = backups[0]; const old = !last || Date.now() - last.at > 48 * 36e5;
  return [!hasPassphrase ? alertBox('bad', t('bk.nopass'), h('p', t('bk.nopasstext')), btn(t('bk.setpass'), setPass, { kind: 'primary' })) : old ? alertBox('warn', t('bk.old'), t('bk.oldtext')) : alertBox('good', t('bk.good'), t('bk.goodtext', { at: fmtDateTime(iso(last.at)) })),
    section(t('bk.list'), hasPassphrase && btn(t('bk.changepass'), setPass, { kind: 'small' }), backups.length ? h('ul.recs', backups.map((b) => h('li.rec', h('div.main', h('strong', fmtDateTime(iso(b.at))), h('p.small', `${(b.size / 1e6).toFixed(1)} MB`)), btn(t('bk.download'), () => download(`backups/${b.name}`, b.name).catch((e) => toast(errorText(e), 'bad')), { kind: 'small', ic: 'save' })))) : empty(t('bk.none'))),
    section(t('bk.restore'), null, h('p', t('bk.restoretext')), restoreForm())];
});
function restoreForm() {
  const file = h('input', { type: 'file', accept: '.dhrbackup', id: 'bkfile' }); const pass = h('input', { type: 'password', id: 'bkpass', autocomplete: 'off' });
  return h('div.fields', h('div.field', h('label.label', { for: 'bkfile' }, t('bk.file')), file), h('div.field', h('label.label', { for: 'bkpass' }, t('bk.pass')), pass), h('div', btn(t('bk.restorego'), () => {
    if (!file.files[0] || !pass.value) { toast(t('bk.need'), 'bad'); return; }
    confirm(t('bk.restore'), t('bk.confirm'), t('bk.restorego'), async () => { await store.api('restore', { method: 'POST', body: file.files[0], headers: { 'x-passphrase': encodeURIComponent(pass.value) }, timeout: 1800000 }); toast(t('bk.restored')); store.lock(); });
  }, { kind: 'danger' })));
}

// ---- This device and account --------------------------------------------
export function morePage() {
  const { user } = store.state;
  const pick = h('select', { 'aria-label': t('more.language'), onchange: () => setLanguage(pick.value).then(() => { store.lock(); location.reload(); }) }, Object.entries(LANGUAGES).map(([k, l]) => h('option', { value: k }, l.name))); pick.value = lang;
  return { el: h('div', pageHead(t('nav.more'), { sub: `${user.name}, ${user.roles.map((r) => t(`role.${r}`)).join(', ')}` }), h('div.panel', h('ul.menu', menu().filter(([p, r]) => p !== 'more').map(([p, r]) => h('li', h('a', { href: `#/${p}` }, icon(r[3]), t(r[2])))), h('li', h('a', { href: '#/sync' }, icon('cloud'), t('sync.title'))),
    h('li', h('button', { type: 'button', onclick: async () => { const s = sheet(t('change.title'), h('div')); s.el.append(await changeForm(() => s.close())); } }, icon('lock'), t('change.title'))))),
  section(t('more.language'), null, pick, h('p.small', t('more.languagetext')))) };
}
export function syncPage() {
  const el = h('div');
  const update = () => {
    const { net, lastSync, syncing } = store.state; const wait = store.waiting(); const bad = store.problems();
    const who = (o) => { const p = store.patient(o.p) ?? (o.t === 'patient' ? o.d : null); return p?.firstName ? fullName(p) : t('sync.unknown'); };
    el.replaceChildren(pageHead(t('sync.title'), { back: '#/more', sub: lastSync ? t('sync.last', { at: fmtDateTime(iso(lastSync)) }) : t('sync.never'), actions: btn(syncing ? t('sync.now') : t('sync.go'), () => store.syncNow(), { kind: 'primary', ic: 'cloud', disabled: syncing || net === 'auth' }) }),
      net === 'ok' ? '' : alertBox('warn', t('sync.offline'), t('sync.offlinetext')), Math.abs(store.state.clockOff) > 6e5 ? alertBox('warn', t('clock.title'), t('clock.text')) : '',
      bad.length ? section(t('sync.badtitle'), null, h('p', t('sync.badtext')), h('ul.recs', bad.map((o) => h('li.rec', h('div.main', h('strong', `${who(o)}: ${t(`type.${o.t ?? 'patient'}`)}`), h('p', errorText({ code: o.error })), h('dl.facts', Object.entries(o.d ?? {}).filter(([k]) => k !== 'visitId').map(([k, v]) => h('div', h('dt', has(`f.${k}`) ? t(`f.${k}`) : k), h('dd', v === null ? t('history.removed') : show(v)))))), h('div.row', btn(t('retry'), () => store.retryProblem(o.op), { kind: 'small' }), btn(t('sync.discard'), () => confirm(t('sync.discard'), t('sync.discardtext'), t('sync.discard'), () => store.dropProblem(o.op)), { kind: 'small' })))))) : '',
      section(tn('sync.waiting', wait.length), null, wait.length ? h('ul.recs', wait.slice(0, 100).map((o) => h('li.rec', h('div.main', h('strong', who(o)), h('p.small', `${t(`type.${o.t}`)}, ${fmtDateTime(o.at)}`))))) : empty(t('sync.allsent'))));
  };
  return { el, update };
}
