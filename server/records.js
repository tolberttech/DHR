import { HttpError } from './context.js';
import { hmac, open, seal } from './crypto.js';
import { RuleError, TYPES, applyPatch, canRead, dayOf, isUuid, readableTypes, redact, hasRole } from '../shared/schema.js';
import { addDays, dayStr, makeHealthId, validHealthId } from '../shared/util.js';
import { buildReport, monthRange } from '../shared/report.js';

export const OFFLINE_DAYS = 180; // clinical records this recent are kept on devices; older ones load on request
const PAGE = 500;

const readRow = (ctx, r) => open(ctx.keys.records, r.data, `${r.id}:${r.v}`);

function names(ctx) {
  const m = new Map();
  return (id) => {
    if (!m.has(id)) m.set(id, ctx.db.get('SELECT name FROM users WHERE id=?', id)?.name ?? '');
    return m.get(id);
  };
}
/** The form a record takes on the wire, with hidden fields removed. */
function present(ctx, who, r, nameOf = names(ctx)) {
  const { _clash, ...data } = readRow(ctx, r);
  const out = { id: r.id, t: r.type, p: r.patient_id, day: r.day, v: r.v, ca: r.created_at, cb: nameOf(r.created_by), ua: r.updated_at, ub: nameOf(r.updated_by), d: redact(who, r.type, data) };
  const clash = _clash?.filter((c) => { const f = TYPES[r.type].fields[c.field]; return !f.r || hasRole(who, f.r); });
  if (clash?.length) out.clash = clash;
  return out;
}

/** Apply one change sent by a device. Safe to repeat: the same op id is only ever applied once. */
function applyOp(ctx, who, op, nameOf) {
  if (!op || !isUuid(op.op) || !isUuid(op.id) || !isUuid(op.p)) throw new RuleError('bad_request');
  const { db } = ctx;
  const done = db.get('SELECT user_id, record_id FROM ops WHERE op_id=?', op.op);
  if (done) {
    if (done.user_id !== who.id) throw new RuleError('bad_request');
    const row = db.get('SELECT * FROM records WHERE id=?', done.record_id);
    return row && canRead(who, row.type) ? present(ctx, who, row, nameOf) : null;
  }
  const now = ctx.clock();
  const asked = Date.parse(op.at);
  // Work done offline keeps the time it was done; a wrong clock cannot put it in the future.
  const at = new Date(Number.isNaN(asked) ? now : Math.min(asked, now)).toISOString();
  const remember = (id) => db.run('INSERT INTO ops VALUES (?,?,?)', op.op, who.id, id);

  if (op.k === 'view') {
    const p = db.get("SELECT id FROM records WHERE id=? AND type='patient' AND facility_id=?", op.p, who.facilityId);
    if (!p || !canRead(who, 'patient')) throw new RuleError('not_found');
    remember(op.p);
    ctx.audit(who, 'patient.view', { type: 'patient', recordId: op.p, patientId: op.p, detail: { viewedAt: at } });
    return null;
  }

  if (!Object.hasOwn(TYPES, op.t)) throw new RuleError('bad_type');
  const row = db.get('SELECT * FROM records WHERE id=?', op.id);
  if (row && (row.facility_id !== who.facilityId || row.type !== op.t || row.patient_id !== op.p)) throw new RuleError('not_found');
  if (!row && op.base > 0) throw new RuleError('not_found');
  if (!row) {
    if (op.t === 'patient' ? op.p !== op.id : !db.get("SELECT 1 FROM records WHERE id=? AND type='patient' AND facility_id=?", op.p, who.facilityId)) throw new RuleError('no_patient');
  }
  const full = row ? readRow(ctx, row) : null;
  const { _clash: oldClash, ...prev } = full ?? {};
  let patch = op.d;

  // Someone else changed this record since the device last saw it. Different fields simply combine.
  // For the same field, the newest arrival is kept and the other value is shown to staff for review.
  let clash = oldClash ?? [];
  if (row && patch && typeof patch === 'object') {
    clash = clash.filter((c) => !(c.field in patch));
    if (row.v > op.base) {
      const theirs = new Map();
      for (const v of db.all('SELECT * FROM versions WHERE id=? AND v>? ORDER BY v', row.id, op.base)) {
        if (v.device_id === who.deviceId && v.user_id === who.id) continue;
        for (const k of Object.keys(open(ctx.keys.records, v.patch, `${v.id}:${v.v}:patch`))) theirs.set(k, v);
      }
      for (const [k, v] of theirs) {
        if (!Object.hasOwn(patch, k) || !Object.hasOwn(TYPES[op.t].fields, k) || prev[k] === undefined || prev[k] === patch[k]) continue;
        if (TYPES[op.t].fields[k].join && typeof patch[k] === 'string') {
          if (prev[k].includes(patch[k])) patch = { ...patch, [k]: prev[k] };
          else if (!patch[k].includes(prev[k])) patch = { ...patch, [k]: `${prev[k]}\n${patch[k]}` };
        } else if (TYPES[op.t].fields[k].join) {
          patch = { ...patch }; delete patch[k]; // never erase a note the device had not seen
        } else if (!['status', 'reviewed', 'voided', 'voidReason'].includes(k)) {
          clash.push({ field: k, other: prev[k], by: nameOf(v.user_id), at: v.at });
        }
      }
      if (!Object.keys(patch).length) { remember(row.id); return present(ctx, who, row, nameOf); }
    }
  }

  const next = applyPatch(op.t, row ? prev : null, patch, who, now);
  let hid = row?.hid ?? null;
  if (op.t === 'patient' && !row) {
    const taken = (h) => db.get('SELECT 1 FROM records WHERE hid=?', hmac(ctx.keys.index, h));
    const code = db.get('SELECT code FROM facilities WHERE id=?', who.facilityId).code;
    if (!validHealthId(next.healthId) || !next.healthId.startsWith(`${code}-`) || taken(next.healthId)) {
      do next.healthId = makeHealthId(code, 'SRVR', db.next('server_ids')); while (taken(next.healthId));
    }
    hid = hmac(ctx.keys.index, next.healthId);
  }
  const v = (row?.v ?? 0) + 1;
  const seq = db.next('seq');
  const day = dayOf(op.t, next, row?.created_at ?? at);
  const blob = seal(ctx.keys.records, clash.length ? { ...next, _clash: clash } : next, `${op.id}:${v}`);
  if (row) db.run('UPDATE records SET day=?, v=?, seq=?, updated_by=?, updated_at=?, data=? WHERE id=?', day, v, seq, who.id, at, blob, op.id);
  else db.run('INSERT INTO records VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', op.id, who.facilityId, op.t, op.p, day, v, seq, who.id, at, who.id, at, hid, blob);
  db.run('INSERT INTO versions VALUES (?,?,?,?,?,?,?)', op.id, v, who.id, who.deviceId, at, new Date(now).toISOString(), seal(ctx.keys.records, patch, `${op.id}:${v}:patch`));
  remember(op.id);
  ctx.audit(who, !row ? 'record.create' : patch.voided ? 'record.void' : 'record.update',
    { type: op.t, recordId: op.id, patientId: op.p, detail: { fields: Object.keys(patch), v, madeAt: at } });
  return present(ctx, who, db.get('SELECT * FROM records WHERE id=?', op.id), nameOf);
}

/** One round trip: send waiting changes, receive everything new. */
export function sync(ctx, who, body) {
  if (body.user !== who.id) throw new HttpError(401, 'other_user');
  const ops = Array.isArray(body.ops) ? body.ops.slice(0, 100) : [];
  const { db } = ctx;
  const nameOf = names(ctx);
  return db.tx(() => {
    const results = ops.map((op) => {
      try {
        const rec = db.tx(() => applyOp(ctx, who, op, nameOf));
        return { op: op.op, ok: true, rec };
      } catch (e) {
        if (!(e instanceof RuleError)) throw e;
        ctx.audit(who, 'record.refused', { type: String(op?.t ?? '').slice(0, 20), detail: { reason: e.code, field: e.field } });
        return { op: op?.op, ok: false, error: e.code, field: e.field };
      }
    });
    // A new epoch (restore, or a change of role) tells the device to throw its copy away and download again.
    const epoch = [db.setting('epoch'), who.facilityId, ...[...who.roles].sort()].join('.');
    const cursor = body.epoch === epoch && Number.isSafeInteger(body.cursor) ? body.cursor : 0;
    const types = readableTypes(who);
    let rows = [];
    if (types.length) {
      rows = db.all(`SELECT * FROM records WHERE facility_id=? AND seq>? AND type IN (${types.map(() => '?').join()})
        AND (type IN ('patient','vaccination') OR day>=?) ORDER BY seq LIMIT ${PAGE}`,
      who.facilityId, cursor, ...types, addDays(dayStr(ctx.clock()), -OFFLINE_DAYS));
    }
    const sent = new Map(results.filter((r) => r.rec).map((r) => [r.rec.id, r.rec.v]));
    return {
      results, epoch, time: ctx.clock(), more: rows.length === PAGE,
      cursor: rows.length ? rows.at(-1).seq : cursor,
      changes: rows.filter((r) => sent.get(r.id) !== r.v).map((r) => present(ctx, who, r, nameOf)),
    };
  });
}

function patientRow(ctx, who, id) {
  const p = isUuid(id) && canRead(who, 'patient') && ctx.db.get("SELECT * FROM records WHERE id=? AND type='patient' AND facility_id=?", id, who.facilityId);
  if (!p) throw new HttpError(404, 'not_found');
  return p;
}
export function fullChart(ctx, who, patientId) {
  patientRow(ctx, who, patientId);
  const nameOf = names(ctx);
  const recs = ctx.db.all('SELECT * FROM records WHERE patient_id=?', patientId).filter((r) => canRead(who, r.type)).map((r) => present(ctx, who, r, nameOf));
  ctx.audit(who, 'patient.view', { type: 'patient', recordId: patientId, patientId, detail: { full: true } });
  return { records: recs };
}
export function history(ctx, who, id) {
  const r = isUuid(id) && ctx.db.get('SELECT * FROM records WHERE id=? AND facility_id=?', id, who.facilityId);
  if (!r || !canRead(who, r.type)) throw new HttpError(404, 'not_found');
  const nameOf = names(ctx);
  ctx.audit(who, 'record.history', { type: r.type, recordId: id, patientId: r.patient_id });
  return { versions: ctx.db.all('SELECT * FROM versions WHERE id=? ORDER BY v DESC', id).map((v) => ({
    v: v.v, by: nameOf(v.user_id), at: v.at, received: v.received_at, d: redact(who, r.type, open(ctx.keys.records, v.patch, `${v.id}:${v.v}:patch`)),
  })).filter((v) => Object.keys(v.d).length) };
}
export function healthIdOf(ctx, patientId) {
  const r = ctx.db.get("SELECT * FROM records WHERE id=? AND type='patient'", patientId);
  return r ? readRow(ctx, r).healthId : null;
}

export function monthlyReport(ctx, who, month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? '')) throw new HttpError(400, 'bad_request');
  const { from, to } = monthRange(month);
  const rows = ctx.db.all("SELECT * FROM records WHERE facility_id=? AND type<>'patient' AND day BETWEEN ? AND ?", who.facilityId, from, to);
  const patients = new Map();
  for (const r of rows) if (!patients.has(r.patient_id)) patients.set(r.patient_id, readRow(ctx, ctx.db.get('SELECT * FROM records WHERE id=?', r.patient_id)));
  const registered = ctx.db.get("SELECT count(*) c FROM records WHERE facility_id=? AND type='patient' AND day BETWEEN ? AND ?", who.facilityId, from, to).c;
  const docs = rows.map((r) => ({ type: r.type, patientId: r.patient_id, day: r.day, d: readRow(ctx, r) }));
  ctx.audit(who, 'report.view', { detail: { month } });
  return buildReport({ month, docs, patients, registered });
}
