import { h, icon } from '../dom.js';
import { fmtDateTime, fmtDay, t } from '../i18n.js';
import { ageText, alertBox, btn, fullName, tag, toast } from '../ui.js';
import * as store from '../store.js';
import { canCreate, canWrite, hasRole } from '../../shared/schema.js';
import { DIAGNOSES, VACCINES, byCode } from '../../shared/catalog.js';
import { dispenseForm, editPatient, followupDone, resultForm, show, showHistory, voidRecord } from './forms.js';

const can = (type) => canCreate(store.state.user, type);
const care = () => hasRole(store.state.user, ['nurse', 'clinician']);

/** The band at the top of every patient screen: who this is, and what could harm them. */
export function identity(r, { linked } = {}) {
  const p = r.d; const seesSafety = store.state.user.roles.some((x) => ['nurse', 'clinician', 'lab', 'pharmacy'].includes(x));
  const edit = canWrite(store.state.user, 'patient', 'allergies');
  return h('div.identity', h('div.who', h('h1', { tabindex: '-1' }, linked ? h('a', { href: `#/patient/${r.id}` }, fullName(p)) : fullName(p)),
    h('p', h('strong', `${t(`sex.${p.sex}`)}, ${ageText(p)}`), h('span', p.dobEstimated ? '' : fmtDay(p.dob)), h('span.hid', p.healthId))),
  seesSafety && h(`div.safety${p.allergies ? '.danger' : ''}`,
    p.allergies ? [icon('alert'), h('strong', `${t('f.allergies')}: ${p.allergies}`)] : [h('span', t('allergies.none')), edit && h('button.textbtn', { type: 'button', onclick: () => editPatient(r) }, t('allergies.ask'))],
    p.conditions && h('span', `${t('f.conditions')}: ${p.conditions}`)),
  p.deceased && h('p.safety', h('strong', t('f.deceased'))));
}
export const missing = () => ({ el: h('div', h('div.empty', h('p', t(store.state.loaded ? 'patient.missing' : 'sync.first')), h('a.btn', { href: '#/patients' }, t('nav.patients')))) });

/** Two devices changed the same thing. Show both and let staff choose. */
export function clashes(r) {
  if (!r.clash?.length || !canWrite(store.state.user, r.t, r.clash[0].field)) return null;
  const settle = (c, v) => store.save([{ t: r.t, id: r.id, p: r.p, d: { [c.field]: v }, resolve: true }]);
  return alertBox('warn', t('clash.title'), r.clash.filter((c) => canWrite(store.state.user, r.t, c.field)).map((c) => h('div.clash', h('p', h('strong', t(`f.${c.field}`))),
    btn(t('clash.keep', { v: r.d[c.field] === undefined ? t('history.removed') : show(r.d[c.field]) }), () => settle(c, r.d[c.field] ?? null), { kind: 'small' }),
    btn(t('clash.use', { v: show(c.other), by: c.by }), () => settle(c, c.other), { kind: 'small' }))));
}
function tools(r) {
  if (r.d.voided) return null;
  const mayVoid = can(r.t);
  return h('div.tools', care() && h('button.textbtn', { type: 'button', onclick: () => showHistory(r) }, t('history')), mayVoid && h('button.textbtn', { type: 'button', onclick: () => voidRecord(r) }, t('void')));
}
const row = (r, main, side, action) => h(`li.rec${r.d.voided ? '.void' : ''}`, h('div.main', main, r.d.voided && h('p.small', `${t('void.done')}: ${r.d.voidReason}`), clashes(r), r.waiting && h('p.small.wait', t('sync.notsent')), tools(r)), side && h('div.side', side), !r.d.voided && action);

export const dxRow = (r) => row(r, [h('strong', r.d.name), r.d.note && h('p', r.d.note), h('p.small', `${r.cb}, ${fmtDateTime(r.d.at)}`)],
  [tag(r.d.certainty === 'confirmed' ? 'info' : 'plain', t(`certainty.${r.d.certainty}`)), byCode(DIAGNOSES, r.d.code)?.notify && tag('bad', t('dx.notifytag'))]);
export const rxRow = (r) => row(r, [h('strong', r.d.medicine), h('p', [r.d.dose, r.d.frequency, r.d.days && t('rx.fordays', { n: r.d.days })].filter(Boolean).join(', ')), r.d.instructions && h('p', r.d.instructions), r.d.allergyOverride && h('p.small', `${t('f.allergyOverride')}: ${r.d.allergyOverride}`), h('p.small', `${r.cb}, ${fmtDateTime(r.d.at)}`), r.d.dispensedBy && h('p.small', t('rx.givenby', { by: r.d.dispensedBy, at: fmtDateTime(r.d.dispensedAt) })), r.d.dispenseNote && h('p.small', r.d.dispenseNote)],
  tag({ new: 'warn', dispensed: 'good', unavailable: 'bad' }[r.d.status], t(`rxs.${r.d.status}`)), r.d.status !== 'dispensed' && canWrite(store.state.user, 'prescription', 'status') && btn(t('rx.give'), () => dispenseForm(r), { kind: 'small' }));
const RES = new Set(['Positive', 'Negative', 'Invalid']);
export const resultText = (d) => `${RES.has(d.result) ? t(`res.${d.result}`) : d.result}${d.unit ? ` ${d.unit}` : ''}`;
export const labRow = (r) => row(r, [h('strong', r.d.testName), r.d.status === 'done' && h('p.result', resultText(r.d)), r.d.resultNote && h('p', r.d.resultNote), r.d.reason && h('p.small', `${t('f.reason')}: ${r.d.reason}`), h('p.small', `${t('lab.orderedby', { by: r.cb })}, ${fmtDateTime(r.d.at)}`), r.d.resultBy && h('p.small', t('lab.resultby', { by: r.d.resultBy, at: fmtDateTime(r.d.resultAt) }))],
  r.d.status === 'done' ? tag({ normal: 'good', abnormal: 'warn', critical: 'bad' }[r.d.flag] ?? 'plain', t(`flag.${r.d.flag ?? 'normal'}`)) : [tag('warn', t('lab.waiting')), r.d.urgent && tag('bad', t('lab.urgent'))],
  r.d.status === 'done' ? (!r.d.reviewed && care() && btn(t('lab.seen'), () => store.save([{ t: 'lab', id: r.id, p: r.p, d: { reviewed: true } }]).then(() => toast(t('saved'))), { kind: 'small' }))
    : canWrite(store.state.user, 'lab', 'result') && btn(t('lab.enter'), () => resultForm(r), { kind: 'small' }));
export const vaccineName = (d) => `${byCode(VACCINES, d.vaccine)?.name ?? d.vaccine} ${d.dose}`;
export const vacRow = (r) => row(r, [h('strong', vaccineName(r.d)), h('p', fmtDay(r.d.date), r.d.batch && ` · ${t('f.batch')} ${r.d.batch}`), h('p.small', r.d.elsewhere ? t('f.elsewhere') : r.cb)]);
export const fuRow = (r) => row(r, [h('strong', fmtDay(r.d.due)), h('p', r.d.reason), r.d.note && h('p', r.d.note), h('p.small', r.cb)], tag({ pending: r.d.due < store.today() ? 'warn' : 'info', done: 'good', missed: 'bad' }[r.d.status], t(`fus.${r.d.status}`)),
  r.d.status === 'pending' && can('followup') && btn(t('fu.update'), () => followupDone(r), { kind: 'small' }));
