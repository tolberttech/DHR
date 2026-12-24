// Practice system with invented people. Never use it for real patients.
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { Context } from './context.js';
import { createApp } from './app.js';
import { createUser } from './auth.js';
import { sync } from './records.js';
import { DIAGNOSES, LAB_TESTS, byCode } from '../shared/catalog.js';
import { addDays, dayStr, deviceCode, makeHealthId } from '../shared/util.js';

export const DEMO_PASSWORD = 'palm-tree-river';
const STAFF = [['owner', 'Martha Kollie', ['admin', 'system']], ['nurse', 'Comfort Flomo', ['nurse']], ['doctor', 'Emmanuel Sirleaf', ['clinician']],
  ['lab', 'Prince Dahn', ['lab']], ['pharmacy', 'Hawa Kromah', ['pharmacy']], ['clerk', 'Joseph Toe', ['clerk']], ['manager', 'Ruth Zeon', ['manager']],
  ['oic', 'Garmai Sumo', ['nurse', 'clinician', 'lab', 'pharmacy', 'manager']]];
const F = ['Musu', 'Korto', 'Hawa', 'Fatu', 'Garmai', 'Esther', 'Princess', 'Nyamah', 'Patience', 'Mary', 'Decontee', 'Blessing'];
const M = ['Flomo', 'Emmanuel', 'Prince', 'Moses', 'Varney', 'Sekou', 'Boakai', 'James', 'Saah', 'Alfred', 'Tamba', 'Augustine'];
const L = ['Kollie', 'Flomo', 'Kromah', 'Sumo', 'Togba', 'Weah', 'Dolo', 'Zayzay', 'Cooper', 'Massaquoi', 'Kamara', 'Mulbah', 'Gaye', 'Nyenpan'];

export async function seedDemo(ctx, { patients = 60, now = ctx.clock() } = {}) {
  let s = 7; const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  ctx.db.run("INSERT INTO facilities (code,name,county) VALUES ('GBN','Gbarnga Community Clinic (practice)','Bong')");
  const who = {};
  for (const [username, name, roles] of STAFF) {
    const id = await createUser(ctx, null, { username, name, roles, facilityId: 1, password: DEMO_PASSWORD }, { mustChange: false });
    who[username] = { id, name, roles, facilityId: 1, deviceId: 'demo', ip: null };
  }
  const real = ctx.clock; const queue = [];
  const put = (user, t, id, p, d, ms, base = 0) => queue.push({ user, ms, op: { op: randomUUID(), k: 'put', t, id, p, base, d, at: new Date(ms).toISOString() } });
  const code = deviceCode(ctx.db.next('device_counter'));
  ctx.db.run("INSERT INTO devices (id,facility_id,code,label,created_at,seen_at) VALUES ('demo',1,?,'Practice data',?,?)", code, now, now);
  const today = dayStr(now);
  for (let i = 0; i < patients; i++) {
    const sex = rnd() < 0.58 ? 'F' : 'M'; const child = rnd() < 0.4; const p = randomUUID();
    const dob = addDays(today, -Math.floor(child ? 100 + rnd() * 1500 : 5500 + rnd() * 19000));
    const visitDay = i < 6 ? 0 : Math.floor(rnd() * 80);
    const ms = Math.max(now - visitDay * 864e5 - 6e5 - Math.floor(rnd() * 5 * 36e5), Date.parse(addDays(today, -visitDay)));
    put(i % 3 ? 'clerk' : 'nurse', 'patient', p, p, { healthId: makeHealthId('GBN', code, i + 1), firstName: pick(sex === 'F' ? F : M), lastName: pick(L), sex, dob,
      dobEstimated: !child, phone: `0${pick(['77', '88'])}0${String(Math.floor(rnd() * 1e6)).padStart(6, '0')}`, county: 'Bong',
      community: pick(['Gbarnga', 'Totota', 'Palala', 'Suakoko', 'Salala']), kinName: `${pick(F)} ${pick(L)}`, kinRelation: child ? 'Mother' : 'Sister', consent: true }, ms);
    if (rnd() < 0.12) put('nurse', 'patient', p, p, { allergies: pick(['Penicillin', 'Sulfa drugs', 'Aspirin']) }, ms + 6e4, 1);
    const visit = randomUUID(); const fever = rnd() < 0.5; const adult = !child;
    const v = { at: new Date(ms + 3e5).toISOString(), kind: child ? pick(['child', 'outpatient']) : pick(['outpatient', 'outpatient', 'emergency']),
      complaint: fever ? 'Fever and body pain for 3 days' : pick(['Cough and catarrh', 'Stomach pain', 'Headache', 'Check-up']),
      temp: +(fever ? 38 + rnd() * 1.8 : 36.4 + rnd() * 0.8).toFixed(1), pulse: Math.floor(72 + rnd() * 40), spo2: Math.floor(95 + rnd() * 5),
      weight: +(child ? 4 + rnd() * 12 : 48 + rnd() * 35).toFixed(1) };
    if (adult) { v.sys = Math.floor(105 + rnd() * 55); v.dia = Math.floor(v.sys * 0.62); }
    put('nurse', 'visit', visit, p, v, ms + 3e5);
    const at = new Date(ms + 4e5).toISOString();
    if (fever) {
      const lab = randomUUID(); const test = byCode(LAB_TESTS, 'mal-rdt');
      put('doctor', 'lab', lab, p, { at, visitId: visit, test: test.code, testName: test.name }, ms + 4e5);
      if (i > 2) put('lab', 'lab', lab, p, { status: 'done', result: rnd() < 0.7 ? 'Positive' : 'Negative', flag: 'abnormal' }, ms + 45e4, 1);
      if (i > 5) put('doctor', 'lab', lab, p, { reviewed: true }, ms + 46e4, 2);
    }
    if (i > 2) {
      const dx = fever ? DIAGNOSES[0] : pick(DIAGNOSES.filter((d) => d.common));
      put('doctor', 'diagnosis', randomUUID(), p, { at, visitId: visit, code: dx.code, name: dx.name, certainty: 'confirmed' }, ms + 5e5);
      const rx = randomUUID();
      put('doctor', 'prescription', rx, p, { at, visitId: visit, medicine: fever ? 'Artemether/lumefantrine 20/120 mg tablet' : 'Paracetamol 500 mg tablet',
        dose: fever ? (child ? '1 tablet' : '4 tablets') : '1 tablet', frequency: fever ? '2 times a day' : '3 times a day', days: 3 }, ms + 5e5);
      if (i > 5) put('pharmacy', 'prescription', rx, p, { status: 'dispensed' }, ms + 55e4, 1);
    }
    if (child) for (const [vaccine, dose, d] of [['BCG', 1, 1], ['OPV', 0, 1], ['PENTA', 1, 43], ['OPV', 1, 43]]) if (addDays(dob, d) < today) put('nurse', 'vaccination', randomUUID(), p, { date: addDays(dob, d), vaccine, dose }, ms + 3e5);
    if (rnd() < 0.35) put('nurse', 'followup', randomUUID(), p, { due: addDays(today, Math.floor(rnd() * 12) - 5), visitId: visit, reason: pick(['Check fever is gone', 'Blood pressure check', 'Next vaccine', 'Wound dressing']) }, ms + 56e4);
    if (i > 5) put('nurse', 'visit', visit, p, { status: 'closed', outcome: rnd() < 0.93 ? 'home' : 'referred' }, ms + 57e4, 1);
  }
  queue.sort((a, b) => a.ms - b.ms);
  try {
    for (const q of queue) {
      ctx.clock = () => Math.min(q.ms, now);
      const r = sync(ctx, who[q.user], { user: who[q.user].id, ops: [q.op], cursor: Number.MAX_SAFE_INTEGER, epoch: 'x' }).results[0];
      if (!r.ok) throw new Error(`demo data: ${r.error} ${r.field}`);
    }
  } finally { ctx.clock = real; }
}

if (import.meta.main ?? process.argv[1]?.endsWith('demo.js')) {
  const dataDir = resolve('demo-data');
  rmSync(dataDir, { recursive: true, force: true });
  const ctx = new Context({ dataDir });
  await seedDemo(ctx);
  const port = Number(process.env.PORT ?? 8080);
  createApp(ctx).server.listen(port, '127.0.0.1', () => {
    console.log(`Practice system: http://localhost:${port}\nPassword for everyone: ${DEMO_PASSWORD}`);
    for (const [u, n, r] of STAFF) console.log(`  ${u.padEnd(9)} ${n.padEnd(18)} ${r.join(', ')}`);
  });
}
