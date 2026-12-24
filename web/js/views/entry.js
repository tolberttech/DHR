import { h } from '../dom.js';
import { LANGUAGES, lang, setLanguage, t } from '../i18n.js';
import { alertBox, form, toast } from '../ui.js';
import * as store from '../store.js';
import { COUNTIES } from '../../shared/catalog.js';

const same = (a, b) => { if (a !== b) throw new store.ApiError(400, 'mismatch'); };
const frame = (title, text, ...body) => h('div.gate', h('div.gatecard', h('p.brand', t('app')), h('h1', title), text && h('p', text), ...body));

export async function entry(kind, { lastName, onlogin }) {
  if (kind === 'change') {
    return frame(t('change.title'), t('change.text'), await changeForm(), h('button.textbtn', { type: 'button', onclick: store.lock }, t('lock')));
  }
  let status = null;
  try { status = await store.api('status', { timeout: 6000 }); } catch { /* offline */ }
  if (status?.needsSetup) return setup();
  const reload = () => location.reload();
  return frame(t('login.title'), null,
    !status && alertBox('warn', null, t('login.offline')),
    await form({ inline: true, submit: t('login.go'), value: { username: lastName }, fields: [
      { name: 'username', label: t('login.username'), required: true, autocomplete: 'username', caps: 'none' },
      { name: 'password', type: 'password', label: t('login.password'), required: true, autocomplete: 'current-password' },
    ], onsubmit: async ({ username, password }) => { await store.login(username, password); onlogin(username); return true; } }),
    h('p.small', t('login.forgot')),
    Object.keys(LANGUAGES).length > 1 && h('p.small', Object.entries(LANGUAGES).map(([k, l]) => h('button.textbtn', { type: 'button', disabled: k === lang, onclick: () => setLanguage(k).then(reload) }, l.name))));
}
export const changeForm = (done) => form({ inline: true, submit: t('change.go'), fields: [
  { name: 'current', type: 'password', label: t('change.current'), required: true, autocomplete: 'current-password' },
  { name: 'next', type: 'password', label: t('change.new'), hint: t('change.hint'), required: true, autocomplete: 'new-password' },
  { name: 'again', type: 'password', label: t('change.again'), required: true, autocomplete: 'new-password' },
], onsubmit: async (v) => { same(v.next, v.again); await store.changePassword(v.current, v.next); toast(t('change.done')); done?.(); return true; } });

async function setup() {
  return frame(t('setup.title'), t('setup.text'), await form({ inline: true, submit: t('setup.go'), fields: [
    { name: 'code', label: t('setup.code'), hint: t('setup.codehint'), required: true, caps: 'none' },
    { name: 'h1', type: 'heading', label: t('setup.facility') },
    { name: 'facility', label: t('setup.name'), required: true },
    { name: 'fcode', label: t('setup.short'), hint: t('setup.shorthint'), required: true, max: 6, caps: 'characters' },
    { name: 'county', type: 'select', label: t('f.county'), options: COUNTIES.map((c) => [c, c]), required: true },
    { name: 'h2', type: 'heading', label: t('setup.owner') },
    { name: 'name', label: t('staff.name'), required: true },
    { name: 'username', label: t('login.username'), hint: t('staff.usernamehint'), required: true, caps: 'none', autocomplete: 'username' },
    { name: 'password', type: 'password', label: t('login.password'), hint: t('change.hint'), required: true, autocomplete: 'new-password' },
    { name: 'again', type: 'password', label: t('change.again'), required: true, autocomplete: 'new-password' },
  ], onsubmit: async (v) => {
    same(v.password, v.again);
    await store.api('setup', { method: 'POST', body: { code: v.code, facility: { name: v.facility, code: v.fcode, county: v.county }, user: { name: v.name, username: v.username, password: v.password } } });
    await store.login(v.username, v.password); return true;
  } }));
}
