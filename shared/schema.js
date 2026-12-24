// The single source of truth for what a record may contain and who may touch it.
// The server enforces it; the app uses the same code to show errors early, even offline.

export const ROLES = ['clerk', 'nurse', 'clinician', 'lab', 'pharmacy', 'manager', 'admin', 'system'];
const CLINICAL = ['nurse', 'clinician'];
const CARE = [...CLINICAL, 'lab', 'pharmacy'];

const str = (max) => (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const num = (min, max) => (v) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const oneOf = (...xs) => Object.assign((v) => xs.includes(v), { options: xs });
const bool = (v) => typeof v === 'boolean';
export const isUuid = (v) => typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);
const isDay = (v) => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v))
  && new Date(v).toISOString().startsWith(v) && v >= '1890-01-01' && v < '2200-01-01';
const isTime = (v) => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(v) && !Number.isNaN(Date.parse(v));
const notFuture = (f, slackDays = 1) => (v, now) => f(v) && Date.parse(v) <= now + slackDays * 864e5;

/* Field options:
   v    validator                req  required
   w    roles that may write it (default: the type's create roles)
   r    roles that may read it  (default: the type's read roles)
   sys  set by the system only   once  cannot change after creation
   join on a clash between two devices, keep both texts (safer than choosing one) */
const VOID = { voided: { v: bool }, voidReason: { v: str(300) } };

export const TYPES = {
  patient: {
    read: ['clerk', ...CARE], create: ['clerk', ...CLINICAL],
    fields: {
      healthId: { v: str(40), req: 1, once: 1 },
      firstName: { v: str(60), req: 1 }, middleName: { v: str(60) }, lastName: { v: str(60), req: 1 },
      sex: { v: oneOf('F', 'M'), req: 1 },
      dob: { v: notFuture(isDay), req: 1 }, dobEstimated: { v: bool },
      phone: { v: str(30) }, county: { v: str(40) }, community: { v: str(100) },
      kinName: { v: str(100) }, kinRelation: { v: str(40) }, kinPhone: { v: str(30) },
      consent: { v: bool },
      allergies: { v: str(300), w: CLINICAL, r: CARE, join: 1 },
      conditions: { v: str(300), w: CLINICAL, r: CARE, join: 1 },
      bloodGroup: { v: oneOf('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'), w: [...CLINICAL, 'lab'], r: CARE },
      deceased: { v: bool, w: CLINICAL },
    },
  },
  visit: {
    read: CLINICAL, create: CLINICAL,
    fields: {
      at: { v: notFuture(isTime), req: 1 },
      kind: { v: oneOf('outpatient', 'emergency', 'antenatal', 'child', 'inpatient', 'review'), req: 1 },
      complaint: { v: str(500) }, notes: { v: str(5000), join: 1 },
      temp: { v: num(25, 45) }, sys: { v: num(40, 300) }, dia: { v: num(20, 200) }, pulse: { v: num(20, 300) },
      resp: { v: num(4, 150) }, spo2: { v: num(30, 100) }, weight: { v: num(0.3, 350) }, height: { v: num(20, 250) },
      muac: { v: num(5, 60) }, pregnant: { v: bool },
      status: { v: oneOf('open', 'closed'), def: 'open' },
      outcome: { v: oneOf('home', 'admitted', 'referred', 'left', 'died') }, referredTo: { v: str(120) },
      closedAt: { sys: 1 }, ...VOID,
    },
  },
  diagnosis: {
    read: CLINICAL, create: ['clinician'],
    fields: {
      at: { v: notFuture(isTime), req: 1 }, visitId: { v: isUuid, once: 1 },
      code: { v: str(12) }, name: { v: str(120), req: 1 },
      certainty: { v: oneOf('suspected', 'confirmed'), req: 1 }, note: { v: str(1000) }, ...VOID,
    },
  },
  prescription: {
    read: [...CLINICAL, 'pharmacy'], create: ['clinician'],
    fields: {
      at: { v: notFuture(isTime), req: 1 }, visitId: { v: isUuid, once: 1 },
      medicine: { v: str(120), req: 1 }, dose: { v: str(80), req: 1 }, frequency: { v: str(80), req: 1 },
      days: { v: num(1, 365) }, quantity: { v: str(40) }, instructions: { v: str(300) },
      allergyOverride: { v: str(300) },
      status: { v: oneOf('new', 'dispensed', 'unavailable'), w: ['pharmacy'], def: 'new' },
      dispenseNote: { v: str(300), w: ['pharmacy'] },
      dispensedBy: { sys: 1 }, dispensedAt: { sys: 1 }, ...VOID,
    },
  },
  lab: {
    read: [...CLINICAL, 'lab'], create: CLINICAL,
    fields: {
      at: { v: notFuture(isTime), req: 1 }, visitId: { v: isUuid, once: 1 },
      test: { v: str(20), req: 1 }, testName: { v: str(120), req: 1 }, reason: { v: str(300) }, urgent: { v: bool },
      status: { v: oneOf('ordered', 'done'), w: ['lab'], def: 'ordered' },
      result: { v: str(1000), w: ['lab'] }, unit: { v: str(20), w: ['lab'] },
      flag: { v: oneOf('normal', 'abnormal', 'critical'), w: ['lab'] }, resultNote: { v: str(1000), w: ['lab'] },
      reviewed: { v: bool }, resultBy: { sys: 1 }, resultAt: { sys: 1 }, ...VOID,
    },
  },
  vaccination: {
    read: CLINICAL, create: CLINICAL,
    fields: {
      date: { v: notFuture(isDay), req: 1 }, visitId: { v: isUuid, once: 1 },
      vaccine: { v: str(20), req: 1 }, dose: { v: num(0, 10), req: 1 }, batch: { v: str(40) },
      elsewhere: { v: bool }, note: { v: str(300) }, ...VOID,
    },
  },
  followup: {
    read: CLINICAL, create: CLINICAL,
    fields: {
      due: { v: isDay, req: 1 }, visitId: { v: isUuid, once: 1 }, reason: { v: str(300), req: 1 },
      status: { v: oneOf('pending', 'done', 'missed'), def: 'pending' }, note: { v: str(500) }, ...VOID,
    },
  },
};

export class RuleError extends Error {
  constructor(code, field) { super(field ? `${code}: ${field}` : code); this.code = code; this.field = field; }
}
export const hasRole = (user, roles) => user.roles.some((r) => roles.includes(r));
export const canRead = (user, type) => hasRole(user, TYPES[type].read);
export const canCreate = (user, type) => hasRole(user, TYPES[type].create);
export const canWrite = (user, type, field) => hasRole(user, TYPES[type].fields[field].w ?? TYPES[type].create);
export const readableTypes = (user) => Object.keys(TYPES).filter((t) => canRead(user, t));

/** Remove fields this user may not see (e.g. a clerk never receives allergies). */
export function redact(user, type, data) {
  const out = {};
  for (const [k, v] of Object.entries(data)) {
    const f = TYPES[type].fields[k];
    if (!f || !f.r || hasRole(user, f.r)) out[k] = v;
  }
  return out;
}

const CONTENT_LOCKED = { prescription: ['medicine', 'dose', 'frequency', 'days', 'quantity', 'instructions', 'at'] };

/** Check a change and return the new data. Throws RuleError when it is not allowed. */
export function applyPatch(type, prev, patch, user, now) {
  const T = TYPES[type];
  if (!T) throw new RuleError('bad_type');
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !Object.keys(patch).length) throw new RuleError('empty');
  if (!prev && !canCreate(user, type)) throw new RuleError('not_allowed');
  if (prev?.voided) throw new RuleError('voided');
  const next = { ...prev };
  for (const [k, val] of Object.entries(patch)) {
    const f = Object.hasOwn(T.fields, k) ? T.fields[k] : null;
    if (!f || f.sys) throw new RuleError('bad_field', k);
    if (!canWrite(user, type, k)) throw new RuleError('not_allowed', k);
    if (prev && f.once && prev[k] !== val) throw new RuleError('fixed', k);
    if (val === null) { delete next[k]; continue; }
    if (!f.v(val, now)) throw new RuleError('invalid', k);
    next[k] = typeof val === 'string' ? val.trim() : val;
  }
  for (const [k, f] of Object.entries(T.fields)) {
    if (f.def && next[k] === undefined) next[k] = f.def;
    if (f.req && next[k] === undefined) throw new RuleError('required', k);
  }
  if (patch.voided === false) throw new RuleError('invalid', 'voided');
  if (patch.voided && !next.voidReason) throw new RuleError('required', 'voidReason');

  const by = { name: user.name, at: new Date(now).toISOString() };
  if (type === 'prescription') {
    if (prev?.status === 'dispensed') {
      if (patch.status) throw new RuleError('already_dispensed');
      if (Object.keys(patch).some((k) => CONTENT_LOCKED.prescription.includes(k))) throw new RuleError('finished');
    }
    if (patch.status === 'dispensed') { next.dispensedBy = by.name; next.dispensedAt = by.at; }
  }
  if (type === 'lab') {
    if (prev?.status === 'done' && patch.status === 'ordered') throw new RuleError('finished');
    if (next.status === 'done' && !next.result) throw new RuleError('required', 'result');
    if ('result' in patch) { next.resultBy = by.name; next.resultAt = by.at; next.reviewed = false; }
  }
  if (type === 'visit') {
    if (next.sys !== undefined && next.dia !== undefined && next.dia >= next.sys) throw new RuleError('invalid', 'dia');
    if (patch.status === 'closed') {
      if (!next.outcome) throw new RuleError('required', 'outcome');
      next.closedAt = by.at;
    }
    if (patch.status === 'open') delete next.closedAt;
  }
  return next;
}

/** The calendar day a record belongs to; used for reports and the offline window. */
export function dayOf(type, data, createdAt) {
  return type === 'vaccination' ? data.date : type === 'followup' ? data.due : (data.at ?? createdAt).slice(0, 10);
}
