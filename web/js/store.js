import { Box, dropBox, importKey, nextNumber, open, openDevice, seal, unwrapKey, wrapKey } from './vault.js';
import { RuleError, applyPatch, canRead, dayOf } from '../shared/schema.js';
import { addDays, dayStr, makeHealthId, searchEntry, searchPatients } from '../shared/util.js';

const OFFLINE_LOGIN_DAYS = 14;
const SYNC_EVERY = 45000;

export const state = {
  user: null, net: 'offline', // ok | offline | auth (session ended, password needed)
  syncing: false, lastSync: 0, loaded: false, clockOff: 0,
};
let device; let box; let key; let cursor = 0; let epoch = ''; let timer; let account;
let docs = new Map();    // what the server has confirmed
let eff = new Map();     // confirmed records plus this device's waiting changes
let byPatient = new Map(); let byType = new Map(); let index = new Map();
let outbox = [];         // changes waiting to be sent, oldest first

const listeners = new Set();
export const onChange = (fn) => listeners.add(fn);
let queued = false;
export function emit() {
  if (queued) return;
  queued = true;
  queueMicrotask(() => { queued = false; for (const f of listeners) f(); });
}
export const now = () => Date.now() + state.clockOff;
export const today = () => dayStr(now());

// ---- Talking to the server ----------------------------------------------
export class ApiError extends Error {
  constructor(status, code, extra) { super(code); this.status = status; this.code = code; this.extra = extra; }
}
/** status 0 means "no connection". */
export async function api(path, { method = 'GET', body, headers, timeout = 60000, as = 'json' } = {}) {
  const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), timeout);
  try {
    const raw = body instanceof Blob;
    const r = await fetch(`/api/${path}`, { method, signal: ac.signal, cache: 'no-store', credentials: 'same-origin',
      headers: { ...(method !== 'GET' && { 'x-dhr': '1' }), ...(body && !raw && { 'content-type': 'application/json' }), ...headers },
      body: body && !raw ? JSON.stringify(body) : body });
    if (!r.ok) {
      let e = null; try { e = await r.json(); } catch { /* not ours */ }
      // A gateway or captive page without our error format means the server was not reached.
      throw e?.error ? new ApiError(r.status, e.error, e) : new ApiError(0, 'offline');
    }
    return as === 'blob' ? await r.blob() : await r.json();
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(0, 'offline');
  } finally { clearTimeout(tm); }
}

// ---- Sign in, lock ------------------------------------------------------
export async function initDevice() {
  device = await openDevice();
  navigator.storage?.persist?.(); // ask the browser not to clear our records when space is low
  return { accounts: (await device.get('kv', 'accounts')) ?? {} };
}
const accounts = async () => (await device.get('kv', 'accounts')) ?? {};
async function saveAccount(username, a) { const all = await accounts(); if (a) all[username] = a; else delete all[username]; await device.put('kv', 'accounts', all); }

export async function checkBlocked() {
  try {
    const { revoked, closed } = await api(`device?id=${await device.get('kv', 'id')}`, { timeout: 10000 });
    if (revoked) { await wipeDevice(); emit(); return true; }
    for (const [name, a] of Object.entries(await accounts())) {
      if (!closed.includes(a.user.id)) continue;
      if (state.user && state.user.id !== a.user.id) { await dropBox(`dhr-u${a.user.id}`); await saveAccount(name, null); } else { await wipeUser(name, a.user.id); emit(); }
    }
  } catch { /* offline */ }
  return false;
}
export async function wipeDevice() {
  forget();
  for (const a of Object.values(await accounts())) await dropBox(`dhr-u${a.user.id}`);
  await device.put('kv', 'accounts', {});
}
async function wipeUser(username, id) { forget(); await dropBox(`dhr-u${id}`); await saveAccount(username, null); }

const deviceLabel = () => {
  const ua = navigator.userAgent;
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Device';
  const br = /Edg/.test(ua) ? 'Edge' : /Firefox/.test(ua) ? 'Firefox' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'browser';
  return `${os}, ${br}`;
};

export async function login(username, password) {
  username = username.trim().toLowerCase();
  const local = (await accounts())[username];
  let res;
  try {
    res = await api('login', { method: 'POST', timeout: 25000, body: { username, password, deviceId: await device.get('kv', 'id'), deviceLabel: deviceLabel() } });
  } catch (e) {
    if (e.code === 'device_revoked') await wipeDevice();
    if (e.code === 'disabled' && local) await wipeUser(username, local.user.id);
    if (e.status !== 0) throw e;
    // No connection: open the copy already on this device.
    if (!local) throw new ApiError(0, 'offline_first');
    const raw = await unwrapKey(password, local);
    if (!raw) throw new ApiError(0, 'bad_login');
    if (Date.now() - local.lastOnline > OFFLINE_LOGIN_DAYS * 864e5) throw new ApiError(0, 'offline_too_long');
    if (local.user.mustChange) throw new ApiError(0, 'offline_first');
    account = local; state.net = 'offline';
    await start(local.user, raw);
    return;
  }
  state.clockOff = Math.abs(res.time - Date.now()) > 30000 ? res.time - Date.now() : 0;
  await device.put('kv', 'code', res.deviceCode);
  let raw = res.deviceKey;
  const b = await openUserBox(res.user.id);
  const check = await b.get('kv', 'check');
  if (check) {
    const opens = async (k) => { try { return k && await open(await importKey(Uint8Array.from(atob(k), (c) => c.charCodeAt(0))), check) === 'ok'; } catch { return false; } };
    if (!(await opens(raw))) {
      const old = local && await unwrapKey(password, local);
      if (await opens(old)) raw = old; // the server was restored from a backup and issued a new key; keep ours
      else { b.close(); await dropBox(b.name); }
    }
  }
  b.close();
  account = { user: res.user, ...(await wrapKey(password, raw)), raw: undefined, lastOnline: Date.now() };
  await saveAccount(username, account);
  state.net = 'ok';
  await start(res.user, raw);
}
const openUserBox = (id) => Box.open(`dhr-u${id}`, ['seg', 'out', 'kv']);

export async function changePassword(current, next) {
  await api('password', { method: 'POST', body: { current, next } });
  const raw = await unwrapKey(current, account);
  const user = { ...state.user, mustChange: false };
  if (raw) { account = { user, ...(await wrapKey(next, raw)), lastOnline: Date.now() }; await saveAccount(user.username, account); }
  state.user = user;
  emit(); syncNow();
}

async function start(user, raw) {
  forget();
  key = await importKey(Uint8Array.from(atob(raw), (c) => c.charCodeAt(0)));
  box = await openUserBox(user.id);
  if (!(await box.get('kv', 'check'))) await box.put('kv', 'check', await seal(key, 'ok'));
  const meta = await box.get('kv', 'sync');
  if (meta) { const m = await open(key, meta); cursor = m.cursor; epoch = m.epoch; state.lastSync = m.lastSync; }
  const segs = await box.entries('seg');
  for (let i = 0; i < segs.length; i += 8) {
    for (const part of await Promise.all(segs.slice(i, i + 8).map((s) => open(key, s[1])))) for (const r of part) keep(r);
  }
  if (segs.length > 40) await compact(segs.map((s) => s[0]));
  outbox = (await Promise.all((await box.entries('out')).map(async ([, v]) => open(key, v)))).sort((a, b) => a.n - b.n);
  for (const id of docs.keys()) refresh(id);
  for (const o of outbox) if (o.k === 'put') refresh(o.id);
  state.loaded = cursor > 0;
  state.user = user;
  emit();
  syncNow();
}
async function compact(oldKeys) {
  const all = [...docs.values()]; const parts = [];
  for (let i = 0; i < all.length; i += 500) parts.push(await seal(key, all.slice(i, i + 500)));
  await box.write(['seg'], (s) => { for (const k of oldKeys) s.delete(k); for (const p of parts) s.add(p); });
}
function forget() {
  clearTimeout(timer); box?.close(); box = key = undefined;
  docs = new Map(); eff = new Map(); byPatient = new Map(); byType = new Map(); index = new Map(); outbox = [];
  cursor = 0; epoch = ''; viewed.clear();
  Object.assign(state, { user: null, lastSync: 0, loaded: false, syncing: false });
}
/** Hide everything. Unsent work stays safely encrypted on the device. */
export function lock() {
  if (!state.user) return;
  forget(); emit();
  api('logout', { method: 'POST', body: {}, timeout: 8000 }).catch(() => {});
}

// ---- Records ------------------------------------------------------------
function keep(rec) { const old = docs.get(rec.id); if (!old || rec.v >= old.v) docs.set(rec.id, rec); }
const bucket = (map, k) => { let s = map.get(k); if (!s) map.set(k, s = new Set()); return s; };
function refresh(id) {
  let r = docs.get(id); let waiting = false;
  for (const o of outbox) {
    if (o.id !== id || o.k !== 'put' || o.error) continue;
    try {
      const d = applyPatch(o.t, r?.d ?? null, o.d, state.user ?? account.user, Date.parse(o.at));
      const name = (state.user ?? account.user).name;
      r = { id, t: o.t, p: o.p, v: r?.v ?? 0, ca: r?.ca ?? o.at, cb: r?.cb ?? name, ua: o.at, ub: name, d, clash: r?.clash?.filter((c) => !(c.field in o.d)) };
      r.day = dayOf(o.t, d, r.ca); waiting = true;
    } catch { /* the server will explain why */ }
  }
  if (!r) {
    const old = eff.get(id);
    if (old) { eff.delete(id); byType.get(old.t)?.delete(id); byPatient.get(old.p)?.delete(id); index.delete(id); }
    return;
  }
  if (waiting) r.waiting = true;
  eff.set(id, r); bucket(byType, r.t).add(id); bucket(byPatient, r.p).add(id);
  if (r.t === 'patient') index.set(id, searchEntry(id, r.d));
}
export const get = (id) => eff.get(id);
export const patient = (id) => eff.get(id)?.d;
export const all = (type) => [...(byType.get(type) ?? [])].map((id) => eff.get(id)).filter((r) => !r.d.voided);
export const ofPatient = (pid, type) => [...(byPatient.get(pid) ?? [])].map((id) => eff.get(id)).filter((r) => (!type || r.t === type));
export const findPatients = (q) => searchPatients(index.values(), q).map((id) => eff.get(id));
export const waiting = () => outbox.filter((o) => !o.error && o.k === 'put');
export const problems = () => outbox.filter((o) => o.error);

let opNumber = 0;
/** Save changes on this device at once; they are sent when there is a connection.
    changes: [{ t, id?, p?, d }]. Returns the record ids. Throws RuleError if a change is not allowed. */
export async function save(changes) {
  const at = new Date(now()).toISOString();
  const trial = new Map(); const ops = [];
  for (const c of changes) {
    const id = c.id ?? crypto.randomUUID();
    const prev = trial.get(id) ?? eff.get(id)?.d ?? null;
    const d = {};
    for (const [k, v] of Object.entries(c.d)) {
      if (v === undefined || (v === null && prev?.[k] === undefined) || (prev && prev[k] === v && !c.resolve)) continue;
      d[k] = v;
    }
    if (!Object.keys(d).length) { if (prev) continue; throw new RuleError('empty'); }
    trial.set(id, applyPatch(c.t, prev, d, state.user, now()));
    ops.push({ op: crypto.randomUUID(), n: Date.now() * 1000 + (opNumber++ % 1000), k: 'put', t: c.t, id, p: c.t === 'patient' ? id : c.p, base: docs.get(id)?.v ?? 0, d, at });
  }
  await enqueue(ops);
  return ops.map((o) => o.id);
}
async function enqueue(ops) {
  if (!ops.length) return;
  const blobs = await Promise.all(ops.map((o) => seal(key, o)));
  await box.write(['out'], (s) => ops.forEach((o, i) => s.put(blobs[i], o.op)));
  outbox.push(...ops);
  for (const o of ops) if (o.k === 'put') refresh(o.id);
  emit(); soon(800);
}
export async function newHealthId() {
  return makeHealthId(state.user.facility.code, await device.get('kv', 'code'), await nextNumber(device));
}
export async function dropProblem(op) {
  await box.del('out', op); outbox = outbox.filter((o) => o.op !== op); emit();
}
export async function retryProblem(op) {
  const o = outbox.find((x) => x.op === op); if (!o) return;
  delete o.error; delete o.field; o.base = docs.get(o.id)?.v ?? 0;
  await box.put('out', o.op, await seal(key, o)); refresh(o.id); emit(); await syncNow();
}

const viewed = new Map();
/** Opening a chart is always logged: directly when online, or later when the device syncs. */
export async function openChart(pid) {
  if (Date.now() - (viewed.get(pid) ?? 0) < 6e5) return;
  viewed.set(pid, Date.now());
  const mine = box;
  if (state.net === 'ok' && docs.has(pid)) {
    try { const { records } = await api(`chart/${pid}`, { timeout: 30000 }); if (box === mine) await absorb(records); return; } catch { /* log it below instead */ }
  }
  if (box === mine && box) await enqueue([{ op: crypto.randomUUID(), n: Date.now() * 1000 + (opNumber++ % 1000), k: 'view', id: pid, p: pid, at: new Date(now()).toISOString() }]);
}
async function absorb(records) {
  const fresh = records.filter((r) => !(docs.get(r.id)?.v >= r.v));
  if (!fresh.length) return;
  const blob = await seal(key, fresh);
  await box.write(['seg'], (s) => s.add(blob));
  for (const r of fresh) { keep(r); refresh(r.id); }
  emit();
}

// ---- Drafts: a half-filled form survives a call, a flat battery or the screen lock --------
export const saveDraft = async (id, v) => { if (box) await box.put('kv', `draft:${id}`, await seal(key, v)); };
export const loadDraft = async (id) => { const b = await box.get('kv', `draft:${id}`); return b ? open(key, b) : null; };
export const clearDraft = (id) => box?.del('kv', `draft:${id}`);
/** Small encrypted notes to self, such as the last report seen. */
export const remember = async (id, v) => { if (box) await box.put('kv', `keep:${id}`, await seal(key, v)); };
export const recall = async (id) => { const b = await box.get('kv', `keep:${id}`); return b ? open(key, b) : null; };

// ---- Sync ---------------------------------------------------------------
export function soon(ms) { clearTimeout(timer); timer = setTimeout(syncNow, ms); }
let again = false;
export async function syncNow() {
  if (!state.user || state.user.mustChange) return;
  if (state.syncing) { again = true; return; }
  clearTimeout(timer);
  state.syncing = true; again = false; emit();
  const mine = box; let delay = SYNC_EVERY;
  try {
    let more = true;
    while (more) {
      const ops = outbox.filter((o) => !o.error).slice(0, 50);
      const res = await api('sync', { method: 'POST', timeout: 120000, body: { user: state.user.id, cursor, epoch, ops: ops.map(({ n, error, field, ...o }) => o) } });
      if (box !== mine) return; // locked while waiting
      await take(res);
      more = box === mine && (res.more || outbox.some((o) => !o.error));
    }
    state.net = 'ok';
    if (account) { account.lastOnline = Date.now(); await saveAccount(state.user.username, account); }
  } catch (e) {
    if (box !== mine) return;
    if (!(e instanceof ApiError)) { console.error(e); state.net = 'offline'; }
    else if (e.code === 'device_revoked') { await wipeDevice(); emit(); return; }
    else if (e.code === 'disabled') { await wipeUser(state.user.username, state.user.id); emit(); return; }
    else if (e.status === 401 || e.code === 'must_change') { state.net = 'auth'; delay = 0; checkBlocked(); }
    else { state.net = 'offline'; delay = 20000; }
  } finally { if (box === mine) { state.syncing = false; emit(); } }
  if (box === mine && delay && !document.hidden) soon(again ? 200 : delay);
}
async function take(res) {
  const reset = res.epoch !== epoch;
  const recs = [...res.results.filter((r) => r.rec).map((r) => r.rec), ...res.changes];
  const byOp = new Map(res.results.map((r) => [r.op, r]));
  const bad = []; const finished = [];
  for (const o of outbox) {
    const r = byOp.get(o.op); if (!r) continue;
    if (r.ok) finished.push(o); else bad.push({ ...o, error: r.error, field: r.field });
  }
  state.lastSync = Date.now();
  state.clockOff = Math.abs(res.time - Date.now()) > 30000 ? res.time - Date.now() : 0;
  const [seg, meta, ...badBlobs] = await Promise.all([seal(key, recs), seal(key, { cursor: res.cursor, epoch: res.epoch, lastSync: state.lastSync }), ...bad.map((o) => seal(key, o))]);
  // New records arrive and sent changes leave in a single step, so a power cut cannot lose either.
  await box.write(['seg', 'out', 'kv'], (s, out, kv) => {
    if (reset) s.clear();
    if (recs.length) s.add(seg);
    for (const o of finished) out.delete(o.op);
    bad.forEach((o, i) => out.put(badBlobs[i], o.op));
    kv.put(meta, 'sync');
  });
  const touched = new Set(recs.map((r) => r.id));
  if (reset) { for (const id of eff.keys()) touched.add(id); docs.clear(); }
  for (const o of [...finished, ...bad]) touched.add(o.id);
  for (const r of recs) keep(r);
  const gone = new Set(finished.map((o) => o.op)); const badMap = new Map(bad.map((o) => [o.op, o]));
  outbox = outbox.filter((o) => !gone.has(o.op)).map((o) => badMap.get(o.op) ?? o);
  for (const id of touched) refresh(id);
  cursor = res.cursor; epoch = res.epoch;
  if (!res.more) state.loaded = true;
  emit();
}
addEventListener('online', () => (state.user ? syncNow() : checkBlocked()));
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.user && state.net !== 'auth') syncNow(); });

export const since = (n) => addDays(today(), n);
export const reads = (type) => canRead(state.user, type);
