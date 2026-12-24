import { h } from '../dom.js';
import { fmtDay, t } from '../i18n.js';
import { ageText, alertBox, form, fullName, sheet, toast, btn } from '../ui.js';
import * as store from '../store.js';
import { TYPES, canWrite } from '../../shared/schema.js';
import { addDays, looksSame, norm } from '../../shared/util.js';
import { COMMON_MEDICINES, COUNTIES, DIAGNOSES, LAB_TESTS, MEDICINES, VACCINES, allergyMatch, byCode } from '../../shared/catalog.js';
import { vitalFlags } from '../clinical.js';

const opts = (type, field, prefix) => TYPES[type].fields[field].v.options.map((o) => [o, t(`${prefix}.${o}`)]);
const nowIso = () => new Date(store.now()).toISOString();
const allowed = (type, fields) => fields.filter((f) => f.type === 'heading' || !TYPES[type].fields[f.name] || canWrite(store.state.user, type, f.name));
const yes = () => toast(store.state.net === 'ok' ? t('saved') : t('saved.offline'));

// ---- Patients -----------------------------------------------------------
function patientFields(editing) {
  const byAge = (v) => v.dobKind === 'age';
  return allowed('patient', [
    { name: 'firstName', label: t('f.firstName'), required: true, max: 60, half: 1, caps: 'words' }, { name: 'lastName', label: t('f.lastName'), required: true, max: 60, half: 1, caps: 'words' },
    { name: 'middleName', label: t('f.middleName'), max: 60, caps: 'words' },
    { name: 'sex', type: 'choice', label: t('f.sex'), required: true, options: opts('patient', 'sex', 'sex') },
    { name: 'dobKind', type: 'choice', label: t('dob.kind'), required: true, options: [['date', t('dob.known')], ['age', t('dob.age')]] },
    { name: 'dob', type: 'date', label: t('dob.date'), required: true, when: (v) => v.dobKind === 'date' },
    { name: 'years', type: 'number', label: t('dob.years'), min: 0, max: 120, half: 1, when: byAge }, { name: 'months', type: 'number', label: t('dob.months'), min: 0, max: 11, half: 1, when: byAge },
    { name: 'phone', type: 'tel', label: t('f.phone'), max: 30 },
    { name: 'county', type: 'select', label: t('f.county'), options: COUNTIES.map((c) => [c, c]), half: 1 }, { name: 'community', label: t('f.community'), max: 100, half: 1, caps: 'words' },
    { name: 'hk', type: 'heading', label: t('patient.kin') },
    { name: 'kinName', label: t('f.kinName'), max: 100, caps: 'words' }, { name: 'kinRelation', label: t('f.kinRelation'), max: 40, half: 1, suggest: t('kin.list').split(',') }, { name: 'kinPhone', type: 'tel', label: t('f.kinPhone'), max: 30, half: 1 },
    ...(canWrite(store.state.user, 'patient', 'allergies') ? [{ name: 'hs', type: 'heading', label: t('patient.safety') }] : []),
    { name: 'allergies', label: t('f.allergies'), hint: t('allergies.hint'), max: 300 }, { name: 'conditions', label: t('f.conditions'), hint: t('conditions.hint'), max: 300 },
    { name: 'bloodGroup', type: 'select', label: t('f.bloodGroup'), options: TYPES.patient.fields.bloodGroup.v.options.map((x) => [x, x]) },
    { name: 'consent', type: 'tick', label: t('f.consent') },
    ...(editing ? [{ name: 'deceased', type: 'tick', label: t('f.deceased') }] : []),
  ]);
}
function toPatient(v) {
  const { dobKind, years, months, ...d } = v;
  if (dobKind === 'age') {
    if (years === null && months === null) throw Object.assign(new store.ApiError(400, 'age_needed'), { field: 'years' });
    const [y, m, day] = store.today().split('-').map(Number);
    const total = y * 12 + (m - 1) - ((years ?? 0) * 12 + (months ?? 0));
    d.dob = `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-${String(Math.min(day, 28)).padStart(2, '0')}`;
    d.dobEstimated = true;
  } else d.dobEstimated = null;
  return d;
}
export function registerPatient(typed = '') {
  const words = /\d/.test(typed) ? [] : typed.trim().split(/\s+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1));
  const phone = /^[\d +()-]{6,}$/.test(typed) ? typed : undefined;
  form({ title: t('patient.register'), draft: 'patient', submit: t('patient.registergo'), wide: true, fields: patientFields(false),
    value: { firstName: words[0], lastName: words.length > 1 ? words.at(-1) : undefined, middleName: words.length > 2 ? words.slice(1, -1).join(' ') : undefined, phone, county: store.state.user.facility.county },
    notes: (v) => {
      if (norm(v.firstName).length < 2 || norm(v.lastName).length < 2) return null;
      let d; try { d = toPatient({ ...v, years: v.years ? Number(v.years) : null, months: v.months ? Number(v.months) : null }); } catch { d = v; }
      const twins = store.all('patient').filter((r) => looksSame(d, r.d)).slice(0, 3);
      return twins.length > 0 && alertBox('warn', t('dup.title'), h('p', t('dup.text')), h('ul.plain', twins.map((r) => h('li', h('a', { href: `#/patient/${r.id}` }, `${fullName(r.d)}, ${ageText(r.d)}, ${r.d.community ?? ''} (${r.d.healthId})`)))));
    },
    onsubmit: async (v) => {
      const d = toPatient(v); d.healthId = await store.newHealthId();
      const [id] = await store.save([{ t: 'patient', d }]);
      yes(); location.hash = `#/patient/${id}`;
    } });
}
export function editPatient(r) {
  form({ title: t('patient.edit'), draft: `patient-${r.id}`, wide: true, fields: patientFields(true), value: { ...r.d, dobKind: 'date' },
    onsubmit: async (v) => {
      const d = toPatient(v); if (d.dob === r.d.dob && v.dobKind === 'date') delete d.dobEstimated;
      await store.save([{ t: 'patient', id: r.id, d }]); yes();
    } });
}

// ---- Visits -------------------------------------------------------------
const vital = (name, unit, min, max, dob, day) => ({ name, type: 'number', label: t(`f.${name}`), unit, min, max, half: 1, quiet: 1 });
function visitFields(p, isNew) {
  const months = p ? (Date.parse(store.today()) - Date.parse(p.dob)) / 26298e5 : 999;
  return [
    ...(isNew ? [{ name: 'kind', type: 'choice', label: t('f.kind'), required: true, options: opts('visit', 'kind', 'kind') }] : []),
    { name: 'complaint', type: 'textarea', rows: 2, label: t('f.complaint'), max: 500 },
    { name: 'hv', type: 'heading', label: t('visit.vitals') },
    vital('temp', '°C', 25, 45), vital('pulse', t('unit.min'), 20, 300), vital('sys', 'mmHg', 40, 300), vital('dia', 'mmHg', 20, 200),
    vital('resp', t('unit.min'), 4, 150), vital('spo2', '%', 30, 100), vital('weight', 'kg', 0.3, 350), vital('height', 'cm', 20, 250),
    ...(months < 60 ? [vital('muac', 'cm', 5, 60)] : []),
    ...(p?.sex === 'F' && months > 120 && months < 660 ? [{ name: 'pregnant', type: 'tick', label: t('f.pregnant') }] : []),
  ];
}
const flagNotes = (v, p) => {
  const n = {}; for (const k of ['temp', 'pulse', 'sys', 'dia', 'resp', 'spo2', 'muac']) if (v[k]) n[k] = Number(String(v[k]).replace(',', '.'));
  const fl = vitalFlags(n, p.dob, store.today());
  return fl.length > 0 && alertBox(fl.some((f) => f.tone === 'bad') ? 'bad' : 'warn', t('vital.check'), h('ul.plain', fl.map((f) => h('li', f.text))));
};
export function startVisit(pr) {
  form({ title: t('visit.start'), draft: `visit-new-${pr.id}`, submit: t('visit.startgo'), wide: true, fields: visitFields(pr.d, true), value: { kind: 'outpatient' }, notes: (v) => flagNotes(v, pr.d),
    onsubmit: async (v) => { const [id] = await store.save([{ t: 'visit', p: pr.id, d: { at: nowIso(), ...v } }]); yes(); location.hash = `#/visit/${id}`; } });
}
export function editVitals(r) {
  form({ title: t('visit.vitals'), draft: `vitals-${r.id}`, wide: true, fields: visitFields(store.patient(r.p), false), value: { ...r.d }, notes: (v) => flagNotes(v, store.patient(r.p)),
    onsubmit: async (v) => { await store.save([{ t: 'visit', id: r.id, p: r.p, d: v }]); yes(); } });
}
export function editNotes(r) {
  form({ title: t('f.notes'), draft: `notes-${r.id}`, wide: true, fields: [{ name: 'notes', type: 'textarea', rows: 10, label: t('f.notes'), hint: t('notes.hint'), max: 5000 }], value: { notes: r.d.notes },
    onsubmit: async (v) => { await store.save([{ t: 'visit', id: r.id, p: r.p, d: v }]); yes(); } });
}
export function finishVisit(r) {
  const open = store.ofPatient(r.p, 'lab').filter((x) => x.d.visitId === r.id && x.d.status === 'ordered' && !x.d.voided).length;
  form({ title: t('visit.finish'), submit: t('visit.finishgo'), intro: open ? t('visit.labopen', { n: open }) : undefined, value: { outcome: 'home' }, fields: [
    { name: 'outcome', type: 'choice', label: t('f.outcome'), required: true, options: opts('visit', 'outcome', 'outcome') },
    { name: 'referredTo', label: t('f.referredTo'), required: true, max: 120, when: (v) => v.outcome === 'referred' },
  ], onsubmit: async (v) => {
    const ch = [{ t: 'visit', id: r.id, p: r.p, d: { status: 'closed', ...v } }];
    if (v.outcome === 'died') ch.push({ t: 'patient', id: r.p, d: { deceased: true } });
    await store.save(ch); yes(); location.hash = `#/patient/${r.p}`;
  } });
}

// ---- Parts of a visit ---------------------------------------------------
export function addDiagnosis(p, visitId) {
  const find = (n) => DIAGNOSES.find((d) => norm(d.name) === norm(n));
  form({ title: t('dx.add'), draft: `dx-${visitId}`, value: { certainty: 'confirmed' }, fields: [
    { name: 'name', type: 'suggest', label: t('f.diagnosis'), hint: t('dx.hint'), required: true, max: 120, quick: DIAGNOSES.filter((d) => d.common).map((d) => d.name), suggest: DIAGNOSES.map((d) => d.name) },
    { name: 'certainty', type: 'choice', label: t('f.certainty'), required: true, options: opts('diagnosis', 'certainty', 'certainty') },
    { name: 'note', type: 'textarea', rows: 2, label: t('f.note'), max: 1000 },
  ], notes: (v) => find(v.name)?.notify && alertBox('bad', t('dx.notify'), t('dx.notifytext')),
  onsubmit: async (v) => {
    const hit = find(v.name);
    await store.save([{ t: 'diagnosis', p, d: { at: nowIso(), visitId, ...v, name: hit?.name ?? v.name, code: hit?.code } }]); yes();
  } });
}
export function addPrescription(p, visitId) {
  const allergies = store.patient(p).allergies;
  const clash = (v) => allergyMatch(allergies, v.medicine);
  const twice = (v) => store.ofPatient(p, 'prescription').find((r) => !r.d.voided && r.day >= store.since(-7) && norm(r.d.medicine) === norm(v.medicine));
  form({ title: t('rx.add'), draft: `rx-${visitId}`, intro: allergies ? t('rx.allergies', { a: allergies }) : undefined, fields: [
    { name: 'medicine', type: 'suggest', label: t('f.medicine'), required: true, max: 120, quick: COMMON_MEDICINES.map((i) => MEDICINES[i]), suggest: MEDICINES },
    { name: 'dose', label: t('f.dose'), required: true, max: 80, quick: t('rx.doses').split(',') },
    { name: 'frequency', label: t('f.frequency'), required: true, max: 80, quick: t('rx.freqs').split(',') },
    { name: 'days', type: 'number', label: t('f.days'), min: 1, max: 365, half: 1 }, { name: 'quantity', label: t('f.quantity'), max: 40, half: 1 },
    { name: 'instructions', label: t('f.instructions'), max: 300 },
    { name: 'allergyOverride', label: t('f.allergyOverride'), required: true, max: 300, when: clash },
  ], notes: (v) => [clash(v) && alertBox('bad', t('rx.allergywarn'), t('rx.allergytext', { a: allergies })), v.medicine && twice(v) && alertBox('warn', t('rx.twice'), t('rx.twicetext', { day: fmtDay(twice(v).day) }))],
  onsubmit: async (v) => { await store.save([{ t: 'prescription', p, d: { at: nowIso(), visitId, ...v } }]); yes(); } });
}
export function orderLab(p, visitId) {
  form({ title: t('lab.order'), draft: `lab-${visitId}`, fields: [
    { name: 'tests', type: 'checks', label: t('lab.tests'), required: true, options: LAB_TESTS.map((x) => [x.code, x.name]) },
    { name: 'reason', label: t('f.reason'), hint: t('lab.reasonhint'), max: 300 }, { name: 'urgent', type: 'tick', label: t('f.urgent') },
  ], onsubmit: async (v) => {
    await store.save(v.tests.map((c) => ({ t: 'lab', p, d: { at: nowIso(), visitId, test: c, testName: byCode(LAB_TESTS, c).name, reason: v.reason, urgent: v.urgent } }))); yes();
  } });
}
export function resultForm(r) {
  const test = byCode(LAB_TESTS, r.d.test); const p = store.patient(r.p);
  const field = test?.kind === 'posneg' ? { type: 'choice', options: ['Positive', 'Negative', 'Invalid'].map((x) => [x, t(`res.${x}`)]) }
    : test?.kind === 'number' ? { type: 'number', min: 0, max: 100000, unit: test.unit } : { type: 'textarea' };
  form({ title: t('lab.resultfor', { test: r.d.testName }), intro: `${fullName(p)}, ${ageText(p)}, ${p.healthId}`, draft: `res-${r.id}`, value: { result: r.d.result, flag: r.d.flag, resultNote: r.d.resultNote },
    fields: [{ name: 'result', label: t('f.result'), required: true, max: 1000, ...field }, { name: 'flag', type: 'choice', label: t('f.flag'), required: true, options: opts('lab', 'flag', 'flag') }, { name: 'resultNote', type: 'textarea', rows: 2, label: t('f.note'), max: 1000 }],
    onsubmit: async (v) => { await store.save([{ t: 'lab', id: r.id, p: r.p, d: { ...v, result: String(v.result), unit: test?.unit || null, status: 'done' } }]); yes(); } });
}
export function dispenseForm(r) {
  const p = store.patient(r.p); const clash = allergyMatch(p.allergies, r.d.medicine);
  const dose = [r.d.dose, r.d.frequency, r.d.days && t('rx.fordays', { n: r.d.days })].filter(Boolean).join(', ');
  form({ title: t('rx.givetitle'), value: { status: 'dispensed' },
    intro: h('div', h('p.intro', `${fullName(p)}, ${ageText(p)}, ${p.healthId}`), h('div.rxcard', h('strong', r.d.medicine), h('p', dose), r.d.quantity && h('p', `${t('f.quantity')}: ${r.d.quantity}`), r.d.instructions && h('p', r.d.instructions)), clash && alertBox('bad', t('rx.allergywarn'), t('rx.allergytext', { a: p.allergies }), r.d.allergyOverride && h('p', `${t('f.allergyOverride')}: ${r.d.allergyOverride}`))),
    fields: [{ name: 'status', type: 'choice', label: t('rx.outcome'), required: true, options: [['dispensed', t('rxs.dispensed')], ['unavailable', t('rxs.unavailable')]] }, { name: 'dispenseNote', label: t('f.note'), max: 300 }],
    onsubmit: async (v) => { await store.save([{ t: 'prescription', id: r.id, p: r.p, d: v }]); yes(); } });
}
export function addVaccine(p, preset = {}, visitId) {
  form({ title: t('vac.add'), draft: preset.vaccine ? null : `vac-${p}`, value: { date: store.today(), dose: 1, ...preset }, fields: [
    { name: 'vaccine', type: 'select', label: t('f.vaccine'), required: true, options: VACCINES.map((v) => [v.code, v.name]) },
    { name: 'dose', type: 'number', label: t('f.doseno'), hint: t('vac.dosehint'), required: true, min: 0, max: 10, half: 1 }, { name: 'date', type: 'date', label: t('f.date'), required: true, half: 1 },
    { name: 'batch', label: t('f.batch'), max: 40 }, { name: 'elsewhere', type: 'tick', label: t('f.elsewhere') },
  ], notes: (v) => store.ofPatient(p, 'vaccination').some((r) => !r.d.voided && r.d.vaccine === v.vaccine && r.d.dose === Number(v.dose)) && alertBox('warn', t('vac.twice'), t('vac.twicetext')),
  onsubmit: async (v) => { await store.save([{ t: 'vaccination', p, d: { ...v, visitId } }]); yes(); } });
}
export function addFollowup(p, visitId) {
  form({ title: t('fu.add'), draft: `fu-${p}`, value: { when: '7' }, fields: [
    { name: 'when', type: 'choice', label: t('fu.when'), required: true, options: [['3', t('fu.d3')], ['7', t('fu.d7')], ['14', t('fu.d14')], ['30', t('fu.d30')], ['date', t('fu.pick')]] },
    { name: 'due', type: 'date', label: t('f.due'), required: true, when: (v) => v.when === 'date' },
    { name: 'reason', label: t('f.reason'), required: true, max: 300, quick: t('fu.reasons').split(',') },
  ], onsubmit: async ({ when, due, reason }) => { await store.save([{ t: 'followup', p, d: { due: when === 'date' ? due : addDays(store.today(), +when), reason, visitId } }]); yes(); } });
}
export function followupDone(r) {
  const p = store.patient(r.p);
  form({ title: t('fu.update'), intro: `${fullName(p)}: ${r.d.reason} (${fmtDay(r.d.due)})`, fields: [
    { name: 'status', type: 'choice', label: t('fu.what'), required: true, options: [['done', t('fus.done')], ['missed', t('fus.missed')], ['move', t('fus.move')]] },
    { name: 'due', type: 'date', label: t('f.due'), required: true, when: (v) => v.status === 'move' }, { name: 'note', label: t('f.note'), max: 500 },
  ], onsubmit: async (v) => { await store.save([{ t: 'followup', id: r.id, p: r.p, d: v.status === 'move' ? { due: v.due, note: v.note } : { status: v.status, note: v.note } }]); yes(); } });
}
export function voidRecord(r) {
  form({ title: t('void.title'), intro: t('void.text'), submit: t('void.go'), danger: true, fields: [{ name: 'voidReason', label: t('f.voidReason'), required: true, max: 300 }],
    onsubmit: async (v) => { await store.save([{ t: r.t, id: r.id, p: r.p, d: { voided: true, ...v } }]); yes(); } });
}
export async function showHistory(r) {
  const body = h('div.formbody', h('p', t('loading'))); sheet(t('history.title'), body, { wide: true });
  try {
    const { versions } = await store.api(`history/${r.id}`);
    body.replaceChildren(h('ol.history', versions.map((v) => h('li', h('strong', `${fmtDay(v.at)}, ${v.at.slice(11, 16)}`), ` ${v.by}`, h('dl.facts', Object.entries(v.d).map(([k, x]) => h('div', h('dt', label(k)), h('dd', x === null ? t('history.removed') : show(x)))))))));
  } catch (e) { body.replaceChildren(h('p', e.status === 0 ? t('needs.connection') : t('err.unknown')), btn(t('close'), () => body.closest('dialog').close())); }
}
export const label = (k) => t(`f.${k}`);
export const show = (x) => (x === true ? t('yes') : x === false ? t('no') : /^\d{4}-\d\d-\d\d/.test(x) ? fmtDay(x) : String(x));
