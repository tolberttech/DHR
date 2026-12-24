import { h, icon } from '../dom.js';
import { fmtDay, fmtTime, t } from '../i18n.js';
import { ageText, btn, empty, fullName, pageHead, section, tag } from '../ui.js';
import * as store from '../store.js';
import { canCreate, hasRole } from '../../shared/schema.js';
import { daysBetween } from '../../shared/util.js';
import { registerPatient, followupDone } from './forms.js';
import { dispenseForm, resultForm } from './forms.js';

export function patientLine(r, extra, action) {
  const p = r.d;
  return h('li.person', h('a', { href: `#/patient/${r.id}` },
    h('span.name', fullName(p)), h('span.meta', `${t(`sex.${p.sex}`)}, ${ageText(p)}`, h('span.hid', p.healthId)), extra && h('span.extra', extra)), action);
}
const can = (type) => canCreate(store.state.user, type);

export function searchBox(onpick) {
  const list = h('ul.people'); const box = h('div.results', { hidden: true }, list);
  const input = h('input', { type: 'search', placeholder: t('search.hint'), 'aria-label': t('search.label'), autocomplete: 'off', enterkeyhint: 'search', oninput: () => run() });
  const run = () => {
    const q = input.value.trim(); box.hidden = !q; if (!q) return onpick?.(false);
    const hits = store.findPatients(q);
    list.replaceChildren(...hits.map((r) => patientLine(r, r.d.community)));
    if (!hits.length) list.replaceChildren(h('li', empty(t('search.none', { q }), can('patient') && btn(t('patient.register'), () => registerPatient(q), { kind: 'primary', ic: 'plus' }))));
    onpick?.(true);
  };
  return { el: h('div.search', h('div.searchfield', icon('search'), input), box), run, input };
}

export function todayPage() {
  const search = searchBox((on) => { body.hidden = on; });
  const body = h('div.stack');
  const el = h('div', pageHead(t('nav.today'), { sub: fmtDay(store.today()), actions: can('patient') && btn(t('patient.register'), () => registerPatient(), { kind: 'primary', ic: 'plus' }) }), search.el, body);
  const list = (title, rows, none, more) => section(h('span', title, ' ', h('span.count', String(rows.length))), null, rows.length ? h('ul.people', rows.slice(0, 60)) : empty(none), more);
  const live = (r) => { const p = store.patient(r.p); return p && !p.deceased ? { id: r.p, d: p } : null; };

  const update = () => {
    const { user } = store.state; const today = store.today(); const parts = [];
    if (!store.state.loaded) parts.push(empty(store.state.net === 'ok' || store.state.syncing ? t('sync.first') : t('sync.firstoffline')));
    const role = (...r) => hasRole(user, r);
    if (role('lab')) {
      const rows = store.all('lab').filter((r) => r.d.status === 'ordered' && live(r)).sort((a, b) => !!b.d.urgent - !!a.d.urgent || (a.d.at < b.d.at ? -1 : 1));
      parts.push(list(t('today.lab'), rows.map((r) => patientLine(live(r), [r.d.testName, r.d.urgent && tag('bad', t('lab.urgent')), h('small', fmtDay(r.d.at))], btn(t('lab.enter'), () => resultForm(r), { kind: 'small' }))), t('today.nolab')));
    }
    if (role('pharmacy')) {
      const rows = store.all('prescription').filter((r) => r.d.status === 'new' && live(r) && r.day >= store.since(-7)).sort((a, b) => (a.d.at < b.d.at ? -1 : 1));
      parts.push(list(t('today.rx'), rows.map((r) => patientLine(live(r), [r.d.medicine, h('small', `${r.d.dose}, ${r.d.frequency}`)], btn(t('rx.give'), () => dispenseForm(r), { kind: 'small' }))), t('today.norx')));
    }
    if (role('nurse', 'clinician')) {
      const open = store.all('visit').filter((r) => r.d.status === 'open' && live(r) && r.day >= store.since(-3)).sort((a, b) => (a.d.at < b.d.at ? -1 : 1));
      parts.push(list(t('today.open'), open.map((r) => { const el = patientLine(live(r), [r.d.complaint ?? t(`kind.${r.d.kind}`), h('small', `${r.day === today ? '' : `${fmtDay(r.day)}, `}${fmtTime(r.d.at)}`)]); el.firstChild.href = `#/visit/${r.id}`; return el; }), t('today.noopen')));
      const res = store.all('lab').filter((r) => r.d.status === 'done' && !r.d.reviewed && live(r)).sort((a, b) => (b.d.flag === 'critical') - (a.d.flag === 'critical'));
      if (res.length) parts.push(list(t('today.results'), res.map((r) => patientLine(live(r), [`${r.d.testName}: ${r.d.result}${r.d.unit ? ` ${r.d.unit}` : ''}`, r.d.flag === 'critical' && tag('bad', t('flag.critical'))], btn(t('lab.seen'), () => store.save([{ t: 'lab', id: r.id, p: r.p, d: { reviewed: true } }]), { kind: 'small' }))), ''));
      const fu = store.all('followup').filter((r) => r.d.status === 'pending' && live(r) && r.d.due <= store.since(7) && r.d.due >= store.since(-60)).sort((a, b) => (a.d.due < b.d.due ? -1 : 1));
      parts.push(list(t('today.followups'), fu.map((r) => {
        const late = daysBetween(r.d.due, today);
        return patientLine(live(r), [r.d.reason, late > 0 ? tag('warn', t('fu.late', { n: late })) : late === 0 ? tag('info', t('fu.today')) : h('small', fmtDay(r.d.due)), store.patient(r.p).phone && h('small', store.patient(r.p).phone)], btn(t('fu.update'), () => followupDone(r), { kind: 'small' }));
      }), t('today.nofollowups')));
    }
    if (!role('nurse', 'clinician', 'lab', 'pharmacy')) {
      const mine = store.all('patient').filter((r) => r.day === today).sort((a, b) => (a.ca < b.ca ? 1 : -1));
      parts.push(list(t('today.registered'), mine.map((r) => patientLine(r, r.d.community)), t('today.noregistered')));
    }
    body.replaceChildren(...parts); body.classList.toggle('two', parts.length > 2);
    if (search.input.value) search.run();
  };
  return { el, update };
}

export function patientsPage() {
  const recent = h('div'); const search = searchBox((on) => { recent.hidden = on; });
  const el = h('div', pageHead(t('nav.patients'), { actions: can('patient') && btn(t('patient.register'), () => registerPatient(), { kind: 'primary', ic: 'plus' }) }), search.el, recent);
  const update = () => {
    const rows = store.all('patient');
    const newest = rows.sort((a, b) => (a.ua < b.ua ? 1 : -1)).slice(0, 25);
    recent.replaceChildren(section(t('patients.recent'), h('small', t('patients.total', { n: rows.length })), newest.length ? h('ul.people', newest.map((r) => patientLine(r, r.d.community))) : empty(store.state.loaded ? t('patients.none') : t('sync.first'))));
    if (search.input.value) search.run();
  };
  if (matchMedia('(min-width: 900px)').matches) setTimeout(() => search.input.focus());
  return { el, update };
}
