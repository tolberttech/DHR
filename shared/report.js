import { ageParts, addDays } from './util.js';
import { DIAGNOSES, byCode } from './catalog.js';

const cell = () => ({ u5F: 0, u5M: 0, o5F: 0, o5M: 0, total: 0 });
function add(c, patient, day) {
  if (!patient) { c.total++; return; }
  c[(ageParts(patient.dob, day).years < 5 ? 'u5' : 'o5') + patient.sex]++;
  c.total++;
}

export function monthRange(month) {
  const [y, m] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  return { from: `${month}-01`, to: addDays(next, -1) };
}

/** Counts only: no names leave this function. docs: [{type, patientId, day, d}], patients: Map(id -> data) */
export function buildReport({ month, docs, patients, registered }) {
  const { from, to } = monthRange(month);
  const inMonth = docs.filter((x) => x.day >= from && x.day <= to && !x.d.voided);
  const of = (t) => inMonth.filter((x) => x.type === t);

  const visits = cell(); const kinds = {}; const outcomes = {};
  for (const x of of('visit')) {
    add(visits, patients.get(x.patientId), x.day);
    add(kinds[x.d.kind] ??= cell(), patients.get(x.patientId), x.day);
    if (x.d.outcome) add(outcomes[x.d.outcome] ??= cell(), patients.get(x.patientId), x.day);
  }
  const dx = {};
  for (const x of of('diagnosis')) {
    const key = x.d.code || x.d.name;
    dx[key] ??= { code: x.d.code ?? '', name: byCode(DIAGNOSES, x.d.code)?.name ?? x.d.name, notify: !!byCode(DIAGNOSES, x.d.code)?.notify, ...cell() };
    add(dx[key], patients.get(x.patientId), x.day);
  }
  const vaccines = {};
  for (const x of of('vaccination')) if (!x.d.elsewhere) {
    const k = `${x.d.vaccine} ${x.d.dose}`;
    add(vaccines[k] ??= cell(), patients.get(x.patientId), x.day);
  }
  const labs = {};
  for (const x of of('lab')) {
    const l = labs[x.d.test] ??= { name: x.d.testName, ordered: 0, done: 0, positive: 0 };
    l.ordered++;
    if (x.d.status === 'done') { l.done++; if (x.d.result === 'Positive') l.positive++; }
  }
  const mal = ['mal-rdt', 'mal-bs'].map((k) => labs[k]).filter(Boolean);
  const rx = of('prescription'); const fu = of('followup');
  const n = (list, status) => list.filter((x) => x.d.status === status).length;
  return {
    month, registered, visits, kinds, outcomes,
    diagnoses: Object.values(dx).sort((a, b) => b.total - a.total || (a.name < b.name ? -1 : 1)),
    vaccines, labs: Object.values(labs).sort((a, b) => b.ordered - a.ordered),
    malaria: { tested: mal.reduce((s, l) => s + l.done, 0), positive: mal.reduce((s, l) => s + l.positive, 0) },
    prescriptions: { written: rx.length, dispensed: n(rx, 'dispensed'), unavailable: n(rx, 'unavailable') },
    followups: { due: fu.length, done: n(fu, 'done'), missed: n(fu, 'missed') },
  };
}

export function reportCsv(r, facility) {
  // Leading = + - @ would run as a formula in Excel.
  const q = (v) => { const s = String(v ?? ''); return `"${(/^[=+\-@\t]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
  const cols = (c) => [c.u5F, c.u5M, c.o5F, c.o5M, c.total];
  const rows = [['Facility', facility], ['Month', r.month], [],
    ['Section', 'Item', 'Under 5 female', 'Under 5 male', '5 and over female', '5 and over male', 'Total'],
    ['Visits', 'All visits', ...cols(r.visits)],
    ...Object.entries(r.kinds).map(([k, c]) => ['Visits', k, ...cols(c)]),
    ...Object.entries(r.outcomes).map(([k, c]) => ['Outcome', k, ...cols(c)]),
    ...r.diagnoses.map((d) => ['Diagnosis', `${d.code} ${d.name}`.trim(), ...cols(d)]),
    ...Object.entries(r.vaccines).map(([k, c]) => ['Vaccination', k, ...cols(c)]),
    [], ['Laboratory', 'Test', 'Ordered', 'Done', 'Positive'],
    ...r.labs.map((l) => ['Laboratory', l.name, l.ordered, l.done, l.positive]),
    [], ['Other', 'New patients registered', r.registered],
    ['Other', 'Malaria tests done', r.malaria.tested], ['Other', 'Malaria tests positive', r.malaria.positive],
    ['Other', 'Medicines prescribed', r.prescriptions.written], ['Other', 'Medicines dispensed', r.prescriptions.dispensed],
    ['Other', 'Medicines not available', r.prescriptions.unavailable],
    ['Other', 'Follow-ups due', r.followups.due], ['Other', 'Follow-ups done', r.followups.done], ['Other', 'Follow-ups missed', r.followups.missed]];
  return '\ufeff' + rows.map((x) => x.map(q).join(',')).join('\r\n');
}
