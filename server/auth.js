import { randomBytes } from 'node:crypto';
import { HttpError } from './context.js';
import { hashPassword, open, randomToken, seal, sha256, verifyPassword } from './crypto.js';
import { ROLES, isUuid } from '../shared/schema.js';
import { deviceCode } from '../shared/util.js';

const SESSION_MAX = 12 * 36e5;
const SESSION_IDLE = 30 * 6e4;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 6e4;

export function checkNewPassword(pw, username = '') {
  if (typeof pw !== 'string' || pw.length < 10 || pw.length > 200) throw new HttpError(400, 'password_short');
  const low = pw.toLowerCase();
  if (/^(.)\1+$/.test(low) || /password|1234567|qwerty|liberia123/.test(low) || (username && low.includes(username))) throw new HttpError(400, 'password_weak');
}
export function publicUser(ctx, u) {
  const f = ctx.db.get('SELECT * FROM facilities WHERE id=?', u.facility_id);
  return { id: u.id, username: u.username, name: u.name, roles: JSON.parse(u.roles), mustChange: !!u.must_change, active: !!u.active,
    facility: { id: f.id, code: f.code, name: f.name, county: f.county }, lastLogin: u.last_login };
}
const actor = (u, deviceId, ip) => ({ id: u.id, name: u.name, facilityId: u.facility_id, roles: JSON.parse(u.roles), deviceId, ip });

export async function createUser(ctx, who, { username, name, roles, facilityId, password }, { mustChange = true } = {}) {
  username = String(username ?? '').trim().toLowerCase();
  name = String(name ?? '').trim();
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new HttpError(400, 'bad_username');
  if (!name || name.length > 100) throw new HttpError(400, 'bad_name');
  checkRoles(roles);
  if (!ctx.db.get('SELECT 1 FROM facilities WHERE id=?', facilityId)) throw new HttpError(400, 'bad_facility');
  checkNewPassword(password, username);
  const hash = await hashPassword(password);
  if (ctx.db.get('SELECT 1 FROM users WHERE username=?', username)) throw new HttpError(409, 'username_taken');
  return ctx.db.tx(() => {
    const id = Number(ctx.db.run('INSERT INTO users (facility_id,username,name,roles,password,must_change,created_at) VALUES (?,?,?,?,?,?,?)',
      facilityId, username, name, JSON.stringify(roles), hash, mustChange ? 1 : 0, ctx.clock()).lastInsertRowid);
    ctx.audit(who, 'user.create', { detail: { user: username, roles } });
    return id;
  });
}
export function checkRoles(roles) {
  if (!Array.isArray(roles) || !roles.length || new Set(roles).size !== roles.length || roles.some((r) => !ROLES.includes(r))) throw new HttpError(400, 'bad_roles');
}

// A guess against a name that does not exist takes as long as a real one.
const decoy = hashPassword(randomToken());

export async function login(ctx, { username, password, deviceId, deviceLabel }, ip) {
  username = String(username ?? '').trim().toLowerCase();
  if (!isUuid(deviceId) || typeof password !== 'string' || password.length > 200) throw new HttpError(400, 'bad_request');
  const dev = ctx.db.get('SELECT * FROM devices WHERE id=?', deviceId);
  if (dev?.revoked) throw new HttpError(403, 'device_revoked');
  const find = () => ctx.db.get('SELECT * FROM users WHERE username=?', username);
  let u = find();
  const now = ctx.clock();
  if (u && u.locked_until > now) throw new HttpError(429, 'locked', { minutes: Math.ceil((u.locked_until - now) / 6e4) });
  const ok = await verifyPassword(password, u?.password ?? await decoy);
  if (u) u = find(); // may have changed while hashing
  if (!u || !ok) {
    ctx.db.tx(() => {
      if (u) {
        const locks = u.fails + 1 >= MAX_FAILS;
        ctx.db.run('UPDATE users SET fails=?, locked_until=? WHERE id=?', locks ? 0 : u.fails + 1, locks ? now + LOCK_MS : 0, u.id);
        ctx.audit(actor(u, deviceId, ip), locks ? 'login.locked' : 'login.failed');
      } else ctx.audit({ ip, deviceId }, 'login.failed', { detail: { unknownUser: true } });
    });
    throw new HttpError(401, 'bad_login');
  }
  if (u.locked_until > now) throw new HttpError(429, 'locked', { minutes: Math.ceil((u.locked_until - now) / 6e4) });
  if (!u.active) throw new HttpError(403, 'disabled');

  return ctx.db.tx(() => {
    ctx.db.run('UPDATE users SET fails=0, locked_until=0, last_login=? WHERE id=?', now, u.id);
    const label = String(deviceLabel ?? '').slice(0, 80) || 'Unknown device';
    let device = ctx.db.get('SELECT * FROM devices WHERE id=?', deviceId);
    if (!device) {
      const code = deviceCode(ctx.db.next('device_counter'));
      ctx.db.run('INSERT INTO devices (id,facility_id,code,label,created_at,seen_at) VALUES (?,?,?,?,?,?)', deviceId, u.facility_id, code, label, now, now);
      device = { code };
      ctx.audit(actor(u, deviceId, ip), 'device.new', { detail: { code, label } });
    } else ctx.db.run('UPDATE devices SET seen_at=?, label=? WHERE id=?', now, label, deviceId);

    // The key that protects this person's offline copy on this device. The server keeps it (encrypted)
    // so that a password reset never destroys records still waiting on the phone.
    const kctx = `device:${deviceId}:${u.id}`;
    const row = ctx.db.get('SELECT key FROM device_keys WHERE device_id=? AND user_id=?', deviceId, u.id);
    let deviceKey;
    if (row) deviceKey = open(ctx.keys.secrets, row.key, kctx);
    else {
      deviceKey = randomBytes(32).toString('base64');
      ctx.db.run('INSERT INTO device_keys VALUES (?,?,?)', deviceId, u.id, seal(ctx.keys.secrets, deviceKey, kctx));
    }
    const token = randomToken();
    ctx.db.run('DELETE FROM sessions WHERE created_at < ? OR seen_at < ?', now - SESSION_MAX, now - SESSION_IDLE);
    ctx.db.run('INSERT INTO sessions VALUES (?,?,?,?,?)', sha256(token), u.id, deviceId, now, now);
    ctx.audit(actor(u, deviceId, ip), 'login.ok');
    return { token, body: { user: publicUser(ctx, u), deviceCode: device.code, deviceKey, time: now } };
  });
}

export function sessionUser(ctx, token, ip) {
  if (!token) throw new HttpError(401, 'no_session');
  const now = ctx.clock();
  const hash = sha256(token);
  const s = ctx.db.get('SELECT * FROM sessions WHERE token_hash=?', hash);
  if (!s) throw new HttpError(401, 'no_session');
  const u = ctx.db.get('SELECT * FROM users WHERE id=?', s.user_id);
  if (ctx.db.get('SELECT revoked FROM devices WHERE id=?', s.device_id)?.revoked) throw new HttpError(403, 'device_revoked');
  if (!u.active) throw new HttpError(403, 'disabled');
  if (s.created_at < now - SESSION_MAX || s.seen_at < now - SESSION_IDLE) {
    ctx.db.run('DELETE FROM sessions WHERE token_hash=?', hash);
    throw new HttpError(401, 'no_session');
  }
  if (now - s.seen_at > 6e4) {
    ctx.db.run('UPDATE sessions SET seen_at=? WHERE token_hash=?', now, hash);
    ctx.db.run('UPDATE devices SET seen_at=? WHERE id=?', now, s.device_id);
  }
  return { ...actor(u, s.device_id, ip), row: u, tokenHash: hash, mustChange: !!u.must_change };
}

export async function changePassword(ctx, who, { current, next }) {
  if (typeof current !== 'string' || !(await verifyPassword(current, who.row.password))) throw new HttpError(400, 'wrong_current');
  checkNewPassword(next, who.row.username);
  if (current === next) throw new HttpError(400, 'password_same');
  const hash = await hashPassword(next);
  ctx.db.tx(() => {
    ctx.db.run('UPDATE users SET password=?, must_change=0 WHERE id=?', hash, who.id);
    ctx.db.run('DELETE FROM sessions WHERE user_id=? AND token_hash<>?', who.id, who.tokenHash);
    ctx.audit(who, 'password.change');
  });
}
export function tempPassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  while (s.length < 12) { const b = randomBytes(1)[0]; if (b < 248) s += abc[b % 31]; }
  return s.replace(/(.{4})(?=.)/g, '$1-');
}
export async function resetPassword(ctx, who, userId) {
  const temp = tempPassword();
  const hash = await hashPassword(temp);
  ctx.db.tx(() => {
    const u = ctx.db.get('SELECT username FROM users WHERE id=?', userId);
    ctx.db.run('UPDATE users SET password=?, must_change=1, fails=0, locked_until=0 WHERE id=?', hash, userId);
    ctx.db.run('DELETE FROM sessions WHERE user_id=?', userId);
    ctx.audit(who, 'password.reset', { detail: { user: u.username } });
  });
  return temp;
}
