import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '../server/context.js';
import { createApp } from '../server/app.js';
import { createUser } from '../server/auth.js';
import { sync } from '../server/records.js';
import { makeHealthId } from '../shared/util.js';

const PW = 'palm-tree-river'; let clock = Date.parse('2026-12-24T09:00:00Z');
let ctx; let server; let base; let dir; const cookies = {};
const ids = {};
const at = () => new Date(clock).toISOString();

async function call(user, method, path, body, headers = {}) {
  const raw = Buffer.isBuffer(body);
  const r = await fetch(base + path, { method, headers: { 'x-dhr': '1', cookie: cookies[user] ?? '', ...headers }, body: body && (raw ? body : JSON.stringify(body)) });
  const set = r.headers.get('set-cookie'); if (set) cookies[user] = set.split(';')[0];
  const type = r.headers.get('content-type') ?? '';
  return { status: r.status, headers: r.headers, body: type.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
}
const devices = {};
const login = (user, password = PW, device = (devices[user] ??= randomUUID())) => call(user, 'POST', '/api/login', { username: user, password, deviceId: device });
const push = (user, ...ops) => call(user, 'POST', '/api/sync', { user: ids[user], cursor: 0, epoch: '', ops });
const op = (t, id, p, d, base = 0) => ({ op: randomUUID(), k: 'put', t, id, p, base, d, at: at() });
let n = 0;
const person = (d = {}) => { const id = randomUUID(); return [id, op('patient', id, id, { healthId: makeHealthId('AAA', '22', ++n), firstName: 'Musu', lastName: 'Kollie', sex: 'F', dob: '1990-05-01', ...d })]; };

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'dhr-test-'));
  ctx = new Context({ dataDir: dir, clock: () => clock, log: () => {} });
  ctx.db.run("INSERT INTO facilities (code,name) VALUES ('AAA','Clinic A'),('BBB','Clinic B')");
  for (const [u, roles, f] of [['owner', ['admin', 'system'], 1], ['admin', ['admin'], 1], ['nurse', ['nurse'], 1], ['nurse2', ['nurse'], 1], ['doctor', ['clinician'], 1], ['lab', ['lab'], 1], ['pharm', ['pharmacy'], 1], ['clerk', ['clerk'], 1], ['manager', ['manager'], 1], ['other', ['nurse', 'clinician'], 2]]) {
    ids[u] = await createUser(ctx, null, { username: u, name: `Name ${u}`, roles, facilityId: f, password: PW }, { mustChange: false });
  }
  ({ server } = createApp(ctx)); await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  await Promise.all(Object.keys(ids).map((u) => login(u)));
});
after(() => { server.closeAllConnections(); server.close(); ctx.db.close(); rmSync(dir, { recursive: true, force: true }); });

test('nothing opens without signing in, and cross-site writes are refused', async () => {
  for (const p of ['/api/me', '/api/users', '/api/report?month=2026-12', '/api/audit', '/api/backups', `/api/chart/${randomUUID()}`]) assert.equal((await call('nobody', 'GET', p)).status, 401, p);
  assert.equal((await call('nurse', 'POST', '/api/sync', { user: ids.nurse }, { 'x-dhr': '' })).status, 403);
  const page = await call('nobody', 'GET', '/');
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  for (const p of ['/server/index.js', '/../package.json', '/data/master.key', '/%2e%2e/package.json']) assert.equal((await call('nobody', 'GET', p)).status, 404);
  assert.equal((await login('nurse')).headers.get('set-cookie').includes('HttpOnly; SameSite=Strict'), true);
});

test('each role sees and does only its own work', async () => {
  const [p, create] = person({ allergies: 'Penicillin' }); const visit = randomUUID(); const rx = randomUUID(); const lab = randomUUID();
  assert.deepEqual((await push('nurse', create, op('visit', visit, p, { at: at(), kind: 'outpatient', notes: 'private words' }), op('lab', lab, p, { at: at(), visitId: visit, test: 'mal-rdt', testName: 'Malaria' }))).body.results.map((r) => r.ok), [true, true, true]);
  assert.equal((await push('nurse', op('prescription', rx, p, { at: at(), medicine: 'X', dose: '1', frequency: '1' }))).body.results[0].error, 'not_allowed');
  assert.equal((await push('doctor', op('prescription', rx, p, { at: at(), medicine: 'X', dose: '1', frequency: '1' }))).body.results[0].ok, true);
  const seen = async (u) => { const r = (await push(u)).body; return { types: [...new Set(r.changes.map((c) => c.t))].sort(), text: JSON.stringify(r) }; };
  const clerk = await seen('clerk'); assert.deepEqual(clerk.types, ['patient']); assert.ok(!/Penicillin|private/.test(clerk.text));
  assert.deepEqual((await seen('lab')).types, ['lab', 'patient']); assert.deepEqual((await seen('pharm')).types, ['patient', 'prescription']);
  for (const u of ['admin', 'owner', 'manager', 'other']) assert.deepEqual((await seen(u)).types, [], u);
  assert.equal((await push('clerk', op('patient', p, p, { allergies: 'none' }, 1))).body.results[0].error, 'not_allowed');
  assert.equal((await push('lab', op('lab', lab, p, { testName: 'changed' }, 1))).body.results[0].error, 'not_allowed');
  // another facility can neither read, change nor add to this patient
  assert.equal((await call('other', 'GET', `/api/chart/${p}`)).status, 404); assert.equal((await call('other', 'GET', `/api/history/${visit}`)).status, 404);
  assert.equal((await push('other', op('visit', visit, p, { notes: 'x' }, 1))).body.results[0].error, 'not_found');
  assert.equal((await push('other', op('visit', randomUUID(), p, { at: at(), kind: 'review' }))).body.results[0].error, 'no_patient');
  for (const [u, m, path] of [['nurse', 'GET', '/api/users'], ['admin', 'GET', '/api/backups'], ['clerk', 'GET', '/api/report?month=2026-12'], ['lab', 'GET', `/api/history/${lab}`], ['admin', 'GET', `/api/chart/${p}`]]) assert.equal((await call(u, m, path)).status, 403, `${u} ${path}`);
  assert.equal((await call('clerk', 'GET', `/api/chart/${p}`)).body.records.length, 1);
});

test('one session cannot send work for another person', async () => {
  assert.equal((await call('nurse', 'POST', '/api/sync', { user: ids.doctor, ops: [] })).status, 401);
});

test('sending the same change twice records it once', async () => {
  const [p, create] = person(); await push('nurse', create);
  const o = op('patient', p, p, { phone: '0770' }, 1);
  assert.equal((await push('nurse', o)).body.results[0].rec.v, 2); assert.equal((await push('nurse', o)).body.results[0].rec.v, 2);
});

test('two devices offline: different fields combine, same field is shown for review, allergies are joined', async () => {
  const [p, create] = person({ allergies: 'Penicillin', phone: '0770111' }); await push('nurse', create);
  await push('nurse', op('patient', p, p, { phone: '0880222', allergies: 'Penicillin, sulfa' }, 1));
  const r = (await push('nurse2', op('patient', p, p, { phone: '0555333', allergies: 'Aspirin', community: 'Totota' }, 1))).body.results[0].rec;
  assert.equal(r.d.community, 'Totota'); assert.equal(r.d.phone, '0555333'); assert.match(r.d.allergies, /sulfa/); assert.match(r.d.allergies, /Aspirin/);
  assert.equal(r.clash.length, 1); assert.equal(r.clash[0].other, '0880222');
  const fixed = (await push('nurse', op('patient', p, p, { phone: '0880222' }, r.v))).body.results[0].rec; assert.equal(fixed.clash, undefined); assert.equal(fixed.d.phone, '0880222');
  // several offline edits from one device are not a clash with itself
  const [q, c2] = person(); const res = (await push('nurse', c2, op('patient', q, q, { phone: '1' }), op('patient', q, q, { phone: '2' }))).body.results; assert.equal(res[2].rec.d.phone, '2'); assert.equal(res[2].rec.clash, undefined);
});

test('a medicine cannot be given twice or changed after it was given', async () => {
  const [p, create] = person(); const rx = randomUUID(); await push('nurse', create); await push('doctor', op('prescription', rx, p, { at: at(), medicine: 'X', dose: '1', frequency: '1' }));
  const ok = (await push('pharm', op('prescription', rx, p, { status: 'dispensed' }, 1))).body.results[0].rec; assert.equal(ok.d.dispensedBy, 'Name pharm');
  assert.equal((await push('pharm', op('prescription', rx, p, { status: 'dispensed' }, 1))).body.results[0].error, 'already_dispensed');
  assert.equal((await push('doctor', op('prescription', rx, p, { dose: '9' }, 2))).body.results[0].error, 'finished');
  assert.equal((await push('pharm', op('prescription', rx, p, { dispensedBy: 'Someone' }, 2))).body.results[0].error, 'bad_field');
});

test('a wrong entry does not block the others, and bad values are refused', async () => {
  const [p, create] = person(); const v = (d) => op('visit', randomUUID(), p, { at: at(), kind: 'outpatient', ...d });
  const r = (await push('nurse', create, v({ temp: 400 }), v({ temp: 37 }), v({ sys: 80, dia: 120 }), v({ at: '2031-01-01T00:00:00Z' }), v({ __proto__x: 1 }), { op: 'junk' })).body.results;
  assert.deepEqual(r.map((x) => x.ok), [true, false, true, false, false, false, false]);
});

test('patient numbers stay unique', async () => {
  const [, a] = person(); const [, b] = person(); b.d.healthId = a.d.healthId; const r = (await push('nurse', a, b)).body.results;
  assert.notEqual(r[0].rec.d.healthId, r[1].rec.d.healthId); assert.match(r[1].rec.d.healthId, /^AAA-SRVR-/);
});

test('the database file holds no readable patient data, and history cannot be edited', async () => {
  const [, create] = person({ firstName: 'Zubahyea', community: 'Quiet Town' }); await push('nurse', create); ctx.db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const file = readFileSync(join(dir, 'dhr.db')).toString('latin1'); assert.ok(!/Zubahyea|Quiet Town|palm-tree/.test(file));
  for (const sql of ['DELETE FROM audit', "UPDATE audit SET detail='x'", 'DELETE FROM versions', "UPDATE versions SET at='x'"]) assert.throws(() => ctx.db.raw.exec(sql), /append-only/);
  assert.equal(ctx.verifyAudit().ok, true);
  assert.ok(!ctx.db.all('SELECT detail FROM audit').some((r) => /Zubahyea|Quiet/.test(r.detail)));
});

test('changing the audit log behind its back is noticed', () => {
  ctx.db.raw.exec('SAVEPOINT x; DROP TRIGGER audit_no_update; UPDATE audit SET user_id=99 WHERE n=5;'); assert.deepEqual(ctx.verifyAudit(), { ok: false, brokenAt: 5 }); ctx.db.raw.exec('ROLLBACK TO x; RELEASE x'); ctx.db.cache.clear();
  assert.equal(ctx.verifyAudit().ok, true);
});

test('five wrong passwords lock the account for a while', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await login('manager', 'wrong wrong wrong')).status, 401);
  assert.equal((await login('manager')).status, 429); clock += 16 * 6e4; assert.equal((await login('manager')).status, 200);
});

test('sessions end when idle; a disabled account and a blocked device stop at once', async () => {
  await login('nurse2'); clock += 31 * 6e4; assert.equal((await call('nurse2', 'GET', '/api/me')).status, 401);
  await Promise.all(['owner', 'admin', 'nurse', 'nurse2', 'doctor', 'lab', 'manager'].map((u) => login(u)));
  assert.equal((await call('admin', 'PATCH', `/api/users/${ids.nurse2}`, { active: false })).status, 200);
  assert.equal((await call('nurse2', 'GET', '/api/me')).status, 401); assert.equal((await login('nurse2')).body.error, 'disabled');
  await call('admin', 'POST', `/api/devices/${devices.lab}/block`, {}); assert.equal((await call('lab', 'GET', '/api/me')).status, 401); assert.equal((await login('lab')).body.error, 'device_revoked');
  assert.equal((await call('x', 'GET', `/api/device?id=${devices.lab}`)).body.revoked, true); assert.deepEqual((await call('x', 'GET', `/api/device?id=${devices.nurse2}`)).body, { revoked: false, closed: [ids.nurse2] });
});

test('an administrator cannot raise themselves to owner or reach another facility', async () => {
  assert.equal((await call('admin', 'PATCH', `/api/users/${ids.admin}`, { roles: ['system'] })).status, 403);
  assert.equal((await call('admin', 'POST', `/api/users/${ids.owner}/reset`, {})).status, 404); assert.equal((await call('admin', 'POST', `/api/users/${ids.other}/reset`, {})).status, 404);
  assert.equal((await call('owner', 'PATCH', `/api/users/${ids.owner}`, { active: false })).body.error, 'last_owner');
  const made = await call('admin', 'POST', '/api/users', { username: 'fresh', name: 'Fresh', roles: ['nurse'], facilityId: 2 }); ids.fresh = made.body.id;
  const inn = await login('fresh', made.body.password); assert.equal(inn.body.user.facility.id, 1); assert.equal(inn.body.user.mustChange, true);
  assert.equal((await push('fresh')).body.error, 'must_change');
});

test('changing a role makes the device download again with the new view', async () => {
  const a = (await push('nurse')).body; await call('owner', 'PATCH', `/api/users/${ids.nurse}`, { roles: ['nurse', 'pharmacy'] });
  const b = (await call('nurse', 'POST', '/api/sync', { user: ids.nurse, cursor: a.cursor, epoch: a.epoch, ops: [] })).body; assert.notEqual(a.epoch, b.epoch); assert.ok(b.changes.length > 0);
});

test('the monthly report counts correctly and names nobody', async () => {
  clock = Date.parse('2027-03-10T10:00:00Z'); await Promise.all(['nurse', 'doctor', 'manager'].map((u) => login(u)));
  const [kid, c1] = person({ dob: '2025-01-01' }); const [adult, c2] = person({ sex: 'M' }); const v = () => randomUUID(); const bad = v();
  await push('nurse', c1, c2, op('visit', v(), kid, { at: at(), kind: 'child' }), op('visit', v(), adult, { at: at(), kind: 'outpatient' }), op('visit', bad, adult, { at: at(), kind: 'outpatient' }), op('visit', bad, adult, { voided: true, voidReason: 'wrong person' }));
  await push('doctor', op('diagnosis', v(), kid, { at: at(), code: 'B50.9', name: 'Malaria', certainty: 'confirmed' }));
  const { body: r } = await call('manager', 'GET', '/api/report?month=2027-03');
  assert.deepEqual(r.visits, { u5F: 1, u5M: 0, o5F: 0, o5M: 1, total: 2 }); assert.equal(r.registered, 2); assert.equal(r.diagnoses[0].u5F, 1); assert.ok(!JSON.stringify(r).includes('Musu'));
  assert.match((await call('manager', 'GET', '/api/report.csv?month=2027-03')).body.toString(), /"Visits","All visits","1","0","0","1","2"/);
});

test('backup, disaster, restore on a different computer', async () => {
  await login('owner'); const [p, create] = person({ firstName: 'Kept' }); await push('nurse', create); const pass = 'four words and a river';
  assert.equal((await call('owner', 'POST', '/api/backups', {})).body.error, 'no_passphrase'); await call('owner', 'POST', '/api/backups/passphrase', { passphrase: pass });
  const { body: { name } } = await call('owner', 'POST', '/api/backups', {}); const file = (await call('owner', 'GET', `/api/backups/${name}`)).body;
  assert.ok(!file.includes(Buffer.from('SQLite format')));
  const [lost, later] = person({ firstName: 'Later' }); await push('nurse', later);
  const send = (b, w) => call('owner', 'POST', '/api/restore', b, { 'x-passphrase': encodeURIComponent(w) });
  assert.equal((await send(file, 'wrong words entirely')).body.error, 'bad_passphrase');
  const broken = Buffer.from(file); broken[broken.length >> 1] ^= 1; assert.equal((await send(broken, pass)).body.error, 'bad_passphrase'); assert.equal((await send(Buffer.from('hello'), pass)).body.error, 'bad_backup');
  assert.equal((await call('nurse', 'GET', `/api/chart/${lost}`)).status, 200); // failed tries changed nothing
  assert.equal((await send(file, pass)).status, 200); assert.equal((await call('nurse', 'GET', '/api/me')).status, 401);
  await login('nurse'); assert.equal((await call('nurse', 'GET', `/api/chart/${p}`)).body.records[0].d.firstName, 'Kept'); assert.equal((await call('nurse', 'GET', `/api/chart/${lost}`)).status, 404);
  assert.equal(ctx.verifyAudit().ok, true); assert.ok(readdirSync(dir).some((f) => /^before-restore.*db$/.test(f))); assert.ok(!readdirSync(dir).some((f) => /^(restore|snapshot|upload)-/.test(f)));

  const { restoreBackup } = await import('../server/backup.js'); const dir2 = mkdtempSync(join(tmpdir(), 'dhr-new-')); const fresh = new Context({ dataDir: dir2, log: () => {} });
  const f2 = join(dir2, 'usb'); writeFileSync(f2, file); await restoreBackup(fresh, null, f2, pass); fresh.db.close();
  const again = new Context({ dataDir: dir2, log: () => {} }); const who = { id: ids.nurse, name: 'N', facilityId: 1, roles: ['nurse'], deviceId: 'd' };
  assert.ok(sync(again, who, { user: ids.nurse, ops: [] }).changes.some((c) => c.d.firstName === 'Kept')); again.db.close();
  rmSync(join(dir2, 'master.key')); assert.throws(() => new Context({ dataDir: dir2 }), /key not found/); rmSync(dir2, { recursive: true });
});
