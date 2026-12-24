import { h } from '../dom.js';
import { fmtDay, fmtTime, t } from '../i18n.js';
import { btn, dl, empty, fullName, ageText, link, section, tag } from '../ui.js';
import * as store from '../store.js';
import { canCreate } from '../../shared/schema.js';
import { vaccineStatus, vitalFlags } from '../clinical.js';
import { addFollowup, addVaccine, editPatient, showHistory, startVisit } from './forms.js';
import { clashes, fuRow, identity, labRow, missing, resultText, rxRow, vacRow, vaccineName } from './parts.js';

const newest = (key) => (a, b) => (a.d[key] < b.d[key] ? 1 : -1);
const TABS = [['visit', 'tab.visits'], ['prescription', 'tab.medicines'], ['lab', 'tab.lab'], ['vaccination', 'tab.vaccines'], ['followup', 'tab.followups'], ['patient', 'tab.details']];

export function patientPage(id, tab) {
  if (!store.get(id) && store.state.loaded) return missing();
  const el = h('div'); const { user } = store.state; const can = (x) => canCreate(user, x);
  const tabs = TABS.filter(([x]) => store.reads(x)); let on = tabs.some(([x]) => x === tab) ? tab : tabs[0][0];
  let logged = false; let shown = false;

  const visits = () => {
    const rows = store.ofPatient(id, 'visit').sort(newest('at')); const of = (type, v) => store.ofPatient(id, type).filter((r) => r.d.visitId === v && !r.d.voided);
    return rows.length ? h('ol.timeline', rows.map((r) => {
      const line = (k, list) => list.length > 0 && h('p.line', h('span', k), list.join('; '));
      return h(`li${r.d.voided ? '.void' : ''}`, h('a', { href: `#/visit/${r.id}` }, h('span.when', h('strong', fmtDay(r.d.at)), h('span', fmtTime(r.d.at))),
        h('span.what', h('span.first', h('strong', r.d.complaint ?? t(`kind.${r.d.kind}`)), r.d.voided ? tag('plain', t('void.done')) : r.d.status === 'open' ? tag('warn', t('visit.open')) : r.d.outcome && tag('plain', t(`outcome.${r.d.outcome}`))),
          line(t('tab.dx'), of('diagnosis', r.id).map((x) => x.d.name)), line(t('tab.medicines'), of('prescription', r.id).map((x) => x.d.medicine)),
          line(t('tab.lab'), of('lab', r.id).map((x) => `${x.d.testName}: ${x.d.status === 'done' ? resultText(x.d) : t('lab.waiting')}`)), h('small', r.cb))));
    })) : empty(t('visit.none'), can('visit') && btn(t('visit.start'), () => startVisit(store.get(id)), { kind: 'primary' }));
  };
  const listOf = (type, row, key, none) => { const rows = store.ofPatient(id, type).sort(newest(key)); return rows.length ? h('ul.recs', rows.map(row)) : empty(none); };
  const vaccines = (p) => {
    const given = store.ofPatient(id, 'vaccination').filter((r) => !r.d.voided).map((r) => r.d);
    const plan = vaccineStatus(p.dob, given, store.today());
    return [plan && h('div', p.dobEstimated && h('p.small', t('vac.estimated')), h('ul.vacgrid', plan.map((s) => h(`li.${s.state}`, h('strong', `${s.name} ${s.dose}`), h('span', s.state === 'done' ? fmtDay(s.done.date) : t(s.state === 'due' ? 'vac.duesince' : 'vac.dueon', { day: fmtDay(s.due) })),
      s.state === 'due' && can('vaccination') && btn(t('vac.give'), () => addVaccine(id, { vaccine: s.vaccine, dose: s.dose }), { kind: 'small' }))))),
    plan ? given.length > 0 && h('details', { open: shown, ontoggle: (e) => { shown = e.target.open; } }, h('summary', `${t('vac.given')} (${given.length})`), listOf('vaccination', vacRow, 'date', '')) : listOf('vaccination', vacRow, 'date', t('vac.none'))];
  };
  const details = (r) => { const p = r.d; return [dl([[t('f.phone'), p.phone && h('a', { href: `tel:${p.phone.replace(/[^\d+]/g, '')}` }, p.phone)], [t('f.community'), p.community], [t('f.county'), p.county], [t('patient.kin'), [p.kinName, p.kinRelation, p.kinPhone].filter(Boolean).join(', ')], [t('f.bloodGroup'), p.bloodGroup], [t('f.conditions'), p.conditions], [t('f.consent'), t(p.consent ? 'yes' : 'consent.no')], [t('patient.since'), `${fmtDay(r.ca)}, ${r.cb}`]]),
    h('div.row', can('patient') && btn(t('patient.edit'), () => editPatient(r), { ic: 'edit' }), store.reads('visit') && btn(t('history'), () => showHistory(r)))]; };

  const update = () => {
    const r = store.get(id);
    if (!r) { el.replaceChildren(empty(t('sync.first'))); return; }
    if (!logged) { logged = true; store.openChart(id); }
    const live = !r.d.deceased; const opened = store.reads('visit') && store.ofPatient(id, 'visit').find((x) => x.d.status === 'open' && !x.d.voided && x.day >= store.since(-3));
    const count = (x) => (x === 'patient' ? '' : ` ${store.ofPatient(id, x).filter((y) => !y.d.voided).length}`);
    const body = { visit: visits, prescription: () => listOf('prescription', rxRow, 'at', t('rx.none')), lab: () => listOf('lab', labRow, 'at', t('lab.none')), vaccination: () => vaccines(r.d), followup: () => listOf('followup', fuRow, 'due', t('fu.none')), patient: () => details(r) }[on]();
    const focus = el.contains(document.activeElement) && document.activeElement.dataset.tab;
    el.replaceChildren(identity(r), clashes(r) ?? '',
      h('div.quickbar', live && can('visit') && (opened ? link(t('visit.continue'), `#/visit/${opened.id}`, { kind: 'primary' }) : btn(t('visit.start'), () => startVisit(r), { kind: 'primary', ic: 'plus' })),
        live && can('vaccination') && btn(t('vac.add'), () => addVaccine(id)), live && can('followup') && btn(t('fu.add'), () => addFollowup(id)), store.reads('visit') && link(t('summary'), `#/summary/${id}`, { ic: 'print' })),
      h('div.tabrow', { role: 'group', 'aria-label': t('patient.sections') }, tabs.map(([x, k]) => h('button', { type: 'button', 'data-tab': x, 'aria-pressed': String(x === on), onclick: () => { on = x; history.replaceState(null, '', `#/patient/${id}/${x}`); update(); } }, t(k), h('span', count(x))))),
      h('div.panel', body));
    if (focus) el.querySelector(`[data-tab="${focus}"]`)?.focus();
    const row = el.querySelector('.tabrow'); const cur = row.querySelector('[aria-pressed=true]'); if (cur) row.scrollLeft = cur.offsetLeft - 60;
  };
  return { el, update };
}

/** One page to print or hand over when a patient is referred. */
export function summaryPage(id) {
  const el = h('div.paper');
  const update = () => {
    const r = store.get(id); if (!r) { el.replaceChildren(empty(t('patient.missing'))); return; }
    const p = r.d; const some = (type, key) => (store.reads(type) ? store.ofPatient(id, type).filter((x) => !x.d.voided).sort(newest(key)) : []);
    const list = (rows, f) => (rows.length ? h('ul.plain', rows.map((x) => h('li', f(x)))) : h('p', t('summary.none')));
    const last = some('visit', 'at').find((v) => v.d.temp || v.d.sys || v.d.weight);
    el.replaceChildren(h('div.row.noprint', link(t('back'), `#/patient/${id}`, { ic: 'back' }), btn(t('print'), () => print(), { kind: 'primary', ic: 'print' })),
      h('p.small', `${store.state.user.facility.name}, ${store.state.user.facility.county}`), h('h1', { tabindex: '-1' }, `${t('summary')}: ${fullName(p)}`),
      dl([[t('f.healthId'), p.healthId], [t('f.sex'), t(`sex.${p.sex}`)], [t('f.dob'), `${fmtDay(p.dob)} (${ageText(p)})`], [t('f.phone'), p.phone], [t('f.community'), [p.community, p.county].filter(Boolean).join(', ')], [t('f.allergies'), p.allergies ?? t('allergies.none')], [t('f.conditions'), p.conditions], [t('f.bloodGroup'), p.bloodGroup]]),
      last && section(`${t('visit.vitals')}, ${fmtDay(last.d.at)}`, null, vitals(last)),
      section(t('tab.dx'), null, list(some('diagnosis', 'at').slice(0, 10), (x) => `${fmtDay(x.d.at)}: ${x.d.name} (${t(`certainty.${x.d.certainty}`)})`)),
      section(t('tab.medicines'), null, list(some('prescription', 'at').slice(0, 10), (x) => `${fmtDay(x.d.at)}: ${x.d.medicine}, ${x.d.dose}, ${x.d.frequency}${x.d.days ? `, ${t('rx.fordays', { n: x.d.days })}` : ''} (${t(`rxs.${x.d.status}`)})`)),
      section(t('tab.lab'), null, list(some('lab', 'at').filter((x) => x.d.status === 'done').slice(0, 10), (x) => `${fmtDay(x.d.at)}: ${x.d.testName}: ${resultText(x.d)}`)),
      section(t('tab.vaccines'), null, list(some('vaccination', 'date'), (x) => `${fmtDay(x.d.date)}: ${vaccineName(x.d)}`)),
      section(t('summary.notes'), null, list(some('visit', 'at').filter((x) => x.d.notes).slice(0, 3), (x) => [h('strong', `${fmtDay(x.d.at)} `), h('span.pre', x.d.notes)])),
      h('p.small', t('summary.printed', { by: store.state.user.name, day: fmtDay(store.today()) })));
    store.openChart(id);
  };
  return { el, update };
}
export function vitals(r) {
  const v = r.d; const p = store.patient(r.p); const flags = new Map(vitalFlags(v, p.dob, r.day).map((f) => [f.field, f]));
  const one = (k, val, unit) => val !== undefined && h(`div${flags.has(k) ? `.${flags.get(k).tone}` : ''}`, h('dt', t(k === 'sys' ? 'f.bp' : `f.${k}`)), h('dd', String(val), h('small', ` ${unit}`)), flags.has(k) && h('p', flags.get(k).text));
  const bmi = v.weight && v.height && ageText(p) && (Date.parse(r.day) - Date.parse(p.dob)) / 31557e6 >= 19 ? (v.weight / (v.height / 100) ** 2).toFixed(1) : undefined;
  const cells = [one('temp', v.temp, '°C'), one('sys', v.sys !== undefined || v.dia !== undefined ? `${v.sys ?? '–'}/${v.dia ?? '–'}` : undefined, 'mmHg'), one('pulse', v.pulse, t('unit.min')), one('resp', v.resp, t('unit.min')), one('spo2', v.spo2, '%'), one('weight', v.weight, 'kg'), one('height', v.height, 'cm'), one('bmi', bmi, 'kg/m²'), one('muac', v.muac, 'cm')].filter(Boolean);
  return cells.length ? h('dl.vitals', cells) : null;
}
