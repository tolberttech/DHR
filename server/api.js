import { createReadStream, createWriteStream, rmSync, statSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { join } from 'node:path';
import { HttpError } from './context.js';
import { changePassword, checkRoles, createUser, login, publicUser, resetPassword, sessionUser, tempPassword } from './auth.js';
import { fullChart, healthIdOf, history, monthlyReport, sync } from './records.js';
import { backupPath, createBackup, hasPassphrase, listBackups, restoreBackup, setPassphrase } from './backup.js';
import { randomToken } from './crypto.js';
import { hasRole, isUuid } from '../shared/schema.js';
import { reportCsv } from '../shared/report.js';

export const needsSetup = (ctx) => !ctx.db.get('SELECT 1 FROM users LIMIT 1');
const text = (v, max, code) => {
  const s = String(v ?? '').trim();
  if (!s || s.length > max) throw new HttpError(400, code);
  return s;
};
function addFacility(ctx, { code, name, county }) {
  code = String(code ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9]{2,6}$/.test(code)) throw new HttpError(400, 'bad_code');
  if (ctx.db.get('SELECT 1 FROM facilities WHERE code=?', code)) throw new HttpError(409, 'code_taken');
  return Number(ctx.db.run('INSERT INTO facilities (code,name,county) VALUES (?,?,?)', code, text(name, 100, 'bad_name'), String(county ?? '').slice(0, 40)).lastInsertRowid);
}

export function createApi(ctx, { secureCookie }) {
  // Shown once on the server's own screen, so only the person installing it can create the first account.
  const setupCode = needsSetup(ctx) ? tempPassword() : null;
  const tries = new Map();
  /** At most `max` calls a minute from one address. */
  function limit(ip, name, max) {
    const minute = Math.floor(ctx.clock() / 6e4);
    const k = `${name}|${ip}`;
    const t = tries.get(k);
    if (tries.size > 5000) tries.clear();
    if (!t || t.minute !== minute) tries.set(k, { minute, n: 1 });
    else if (++t.n > max) throw new HttpError(429, 'slow_down');
  }
  const cookie = (token, age) => `dhr_s=${token}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=${age}${secureCookie ? '; Secure' : ''}`;

  const open = {
    'GET /api/status': () => ({ needsSetup: needsSetup(ctx), time: ctx.clock() }),
    'GET /api/device': ({ url }) => {
      const id = url.searchParams.get('id');
      if (!isUuid(id)) throw new HttpError(400, 'bad_request');
      // Lets a device learn, without signing in, that its copy must be erased. The device id is an unguessable secret.
      const closed = ctx.db.all('SELECT u.id FROM device_keys k JOIN users u ON u.id=k.user_id WHERE k.device_id=? AND u.active=0', id).map((u) => u.id);
      return { revoked: !!ctx.db.get('SELECT 1 FROM devices WHERE id=? AND revoked=1', id), closed };
    },
    'POST /api/setup': async ({ body, ip }) => {
      limit(ip, 'setup', 10);
      if (!needsSetup(ctx)) throw new HttpError(409, 'already_setup');
      if (!setupCode || body.code !== setupCode) throw new HttpError(403, 'bad_setup_code');
      const f = body.facility ?? {};
      let facilityId = ctx.db.get('SELECT id FROM facilities LIMIT 1')?.id;
      if (!facilityId) facilityId = addFacility(ctx, f);
      await createUser(ctx, { ip }, { ...body.user, roles: ['admin', 'system'], facilityId }, { mustChange: false });
      return { ok: true };
    },
    'POST /api/login': async ({ body, ip, res }) => {
      limit(ip, 'login', 60);
      const { token, body: out } = await login(ctx, body, ip);
      res.setHeader('set-cookie', cookie(token, 12 * 3600));
      return out;
    },
    'POST /api/logout': ({ token, ip, res }) => {
      try {
        const who = sessionUser(ctx, token, ip);
        ctx.db.run('DELETE FROM sessions WHERE token_hash=?', who.tokenHash);
        ctx.audit(who, 'logout');
      } catch (e) { if (!(e instanceof HttpError)) throw e; }
      res.setHeader('set-cookie', cookie('', 0));
      return { ok: true };
    },
  };

  /** A user this administrator may manage. */
  const managed = (who, id) => {
    const u = ctx.db.get('SELECT * FROM users WHERE id=?', Number(id) || 0);
    if (!u || (!hasRole(who, ['system']) && (u.facility_id !== who.facilityId || JSON.parse(u.roles).includes('system')))) throw new HttpError(404, 'not_found');
    return u;
  };
  const mayGrant = (who, roles) => {
    checkRoles(roles);
    if (roles.includes('system') && !hasRole(who, ['system'])) throw new HttpError(403, 'not_allowed');
  };
  // null = every facility (system owner), otherwise only their own.
  const scope = (who) => (hasRole(who, ['system']) ? null : who.facilityId);

  // [roles allowed (null = any signed-in user), handler]
  const routes = {
    'GET /api/me': [null, ({ who }) => ({ user: publicUser(ctx, who.row) })],
    'POST /api/password': [null, async ({ who, body }) => { await changePassword(ctx, who, body); return { ok: true }; }],
    'POST /api/sync': [null, ({ who, body }) => sync(ctx, who, body)],
    'GET /api/chart/:id': [['clerk', 'nurse', 'clinician', 'lab', 'pharmacy'], ({ who, id }) => fullChart(ctx, who, id)],
    'GET /api/history/:id': [['nurse', 'clinician'], ({ who, id }) => history(ctx, who, id)],
    'GET /api/report': [['manager', 'clinician', 'nurse'], ({ who, url }) => monthlyReport(ctx, who, url.searchParams.get('month'))],
    'GET /api/report.csv': [['manager', 'clinician', 'nurse'], ({ who, url, res }) => {
      const month = url.searchParams.get('month');
      const r = monthlyReport(ctx, who, month);
      ctx.audit(who, 'report.export', { detail: { month } });
      const f = ctx.db.get('SELECT * FROM facilities WHERE id=?', who.facilityId);
      res.setHeader('content-type', 'text/csv; charset=utf-8');
      res.setHeader('content-disposition', `attachment; filename="report-${f.code}-${month}.csv"`);
      return reportCsv(r, f.name);
    }],

    'GET /api/facilities': [['admin', 'system'], ({ who }) => ({ facilities: ctx.db.all('SELECT * FROM facilities WHERE ? IS NULL OR id=? ORDER BY name', scope(who), scope(who)) })],
    'POST /api/facilities': [['system'], ({ who, body }) => ctx.db.tx(() => {
      const id = addFacility(ctx, body);
      ctx.audit(who, 'facility.create', { detail: { code: String(body.code).toUpperCase() } });
      return { id };
    })],

    'GET /api/users': [['admin', 'system'], ({ who }) => ({ users: ctx.db.all('SELECT * FROM users WHERE ? IS NULL OR facility_id=? ORDER BY active DESC, name', scope(who), scope(who)).map((u) => publicUser(ctx, u)) })],
    'POST /api/users': [['admin', 'system'], async ({ who, body }) => {
      mayGrant(who, body.roles);
      const password = tempPassword();
      const facilityId = hasRole(who, ['system']) && body.facilityId ? Number(body.facilityId) : who.facilityId;
      const id = await createUser(ctx, who, { ...body, facilityId, password });
      return { id, password };
    }],
    'PATCH /api/users/:id': [['admin', 'system'], ({ who, id, body }) => {
      const u = managed(who, id);
      const roles = body.roles ?? JSON.parse(u.roles);
      mayGrant(who, roles);
      const active = body.active === undefined ? !!u.active : body.active === true;
      const name = body.name === undefined ? u.name : text(body.name, 100, 'bad_name');
      const owners = ctx.db.all('SELECT id, roles FROM users WHERE active=1').filter((x) => x.id !== u.id && JSON.parse(x.roles).includes('system'));
      if (!owners.length && (!active || !roles.includes('system'))) throw new HttpError(400, 'last_owner');
      ctx.db.tx(() => {
        ctx.db.run('UPDATE users SET name=?, roles=?, active=? WHERE id=?', name, JSON.stringify(roles), active ? 1 : 0, u.id);
        if (!active) ctx.db.run('DELETE FROM sessions WHERE user_id=?', u.id);
        ctx.audit(who, 'user.update', { detail: { user: u.username, roles, active } });
      });
      return { ok: true };
    }],
    'POST /api/users/:id/reset': [['admin', 'system'], async ({ who, id }) => ({ password: await resetPassword(ctx, who, managed(who, id).id) })],

    'GET /api/devices': [['admin', 'system'], ({ who }) => ({ devices: ctx.db.all(`SELECT d.id, d.code, d.label, d.revoked, d.created_at, d.seen_at, f.name facility,
        (SELECT group_concat(u.name, ', ') FROM device_keys k JOIN users u ON u.id=k.user_id WHERE k.device_id=d.id) users
        FROM devices d JOIN facilities f ON f.id=d.facility_id WHERE ? IS NULL OR d.facility_id=? ORDER BY d.seen_at DESC`, scope(who), scope(who)), current: who.deviceId })],
    'POST /api/devices/:id/block': [['admin', 'system'], ({ who, id, body }) => {
      const d = ctx.db.get('SELECT * FROM devices WHERE id=?', id);
      if (!d || (scope(who) && d.facility_id !== who.facilityId)) throw new HttpError(404, 'not_found');
      const blocked = body.blocked !== false;
      if (blocked && id === who.deviceId) throw new HttpError(400, 'own_device');
      ctx.db.tx(() => {
        ctx.db.run('UPDATE devices SET revoked=? WHERE id=?', blocked ? 1 : 0, id);
        if (blocked) { ctx.db.run('DELETE FROM sessions WHERE device_id=?', id); ctx.db.run('DELETE FROM device_keys WHERE device_id=?', id); }
        ctx.audit(who, blocked ? 'device.block' : 'device.unblock', { detail: { code: d.code } });
      });
      return { ok: true };
    }],

    'GET /api/audit': [['admin', 'system', 'manager'], ({ who, url }) => {
      const q = url.searchParams;
      const before = Number(q.get('before')) || Number.MAX_SAFE_INTEGER;
      const group = /^[a-z]{0,12}$/.test(q.get('group') ?? '') ? q.get('group') ?? '' : '';
      const user = Number(q.get('user')) || null;
      const ids = new Map();
      const rows = ctx.db.all(`SELECT a.*, u.name uname, d.code dcode FROM audit a LEFT JOIN users u ON u.id=a.user_id LEFT JOIN devices d ON d.id=a.device_id
        WHERE a.n<? AND (? IS NULL OR a.facility_id=? OR a.user_id IS NULL) AND a.action LIKE ? AND (? IS NULL OR a.user_id=?) ORDER BY a.n DESC LIMIT 100`,
      before, scope(who), scope(who), `${group}%`, user, user);
      return { rows: rows.map((r) => {
        if (r.patient_id && !ids.has(r.patient_id)) ids.set(r.patient_id, healthIdOf(ctx, r.patient_id));
        return { n: r.n, at: r.at, user: r.uname, device: r.dcode, ip: r.ip, action: r.action, type: r.type, healthId: ids.get(r.patient_id) ?? null, detail: JSON.parse(r.detail) };
      }) };
    }],
    'GET /api/audit/verify': [['admin', 'system', 'manager'], () => ctx.verifyAudit()],

    'GET /api/backups': [['system'], () => ({ backups: listBackups(ctx), hasPassphrase: hasPassphrase(ctx) })],
    'POST /api/backups': [['system'], ({ who }) => createBackup(ctx, who)],
    'POST /api/backups/passphrase': [['system'], ({ who, body }) => { setPassphrase(ctx, who, body.passphrase); return { ok: true }; }],
    'GET /api/backups/:id': [['system'], async ({ who, id, res }) => {
      const p = backupPath(ctx, id);
      ctx.audit(who, 'backup.download', { detail: { name: id } });
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': statSync(p).size, 'content-disposition': `attachment; filename="${id}"`, 'cache-control': 'no-store' });
      await pipeline(createReadStream(p), res);
    }],
    'POST /api/restore': [['system'], async ({ who, req, res }) => {
      let pass;
      try { pass = decodeURIComponent(req.headers['x-passphrase'] ?? ''); } catch { throw new HttpError(400, 'bad_request'); }
      const tmp = join(ctx.dataDir, `upload-${randomToken(6)}`);
      let size = 0;
      try {
        await pipeline(req, new Transform({ transform(c, _, cb) { size += c.length; cb(size > 8e9 ? new Error('too big') : null, c); } }), createWriteStream(tmp, { mode: 0o600 }));
        await restoreBackup(ctx, who, tmp, pass);
      } finally { rmSync(tmp, { force: true }); }
      res.setHeader('set-cookie', cookie('', 0));
      return { ok: true };
    }, { raw: true }],
  };
  const patterns = Object.entries(routes).map(([k, def]) => {
    const [method, path] = k.split(' ');
    return { method, re: new RegExp(`^${path.replace('.', '\\.').replace(':id', '([\\w.-]+)')}$`), def };
  });

  async function handle({ req, res, url, ip, readBody }) {
    const token = /(?:^|;\s*)dhr_s=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
    const write = req.method !== 'GET';
    // Browsers cannot add this header across sites without permission, which we never give.
    if (write && req.headers['x-dhr'] !== '1') throw new HttpError(403, 'bad_request');
    const pub = Object.hasOwn(open, `${req.method} ${url.pathname}`) && open[`${req.method} ${url.pathname}`];
    if (pub) return pub({ req, res, url, ip, token, body: write ? await readBody() : null });
    let hit;
    const p = patterns.find((x) => x.method === req.method && (hit = x.re.exec(url.pathname)));
    if (!p) throw new HttpError(404, 'not_found');
    const [roles, fn, opts] = p.def;
    let who = sessionUser(ctx, token, ip);
    const check = () => {
      if (who.mustChange && !['/api/password', '/api/me'].includes(url.pathname)) throw new HttpError(403, 'must_change');
      if (roles && !hasRole(who, roles)) {
        ctx.audit(who, 'access.denied', { detail: { path: `${req.method} ${url.pathname}`.slice(0, 120) } });
        throw new HttpError(403, 'not_allowed');
      }
    };
    check();
    const body = write && !opts?.raw ? await readBody() : null;
    if (body) { who = sessionUser(ctx, token, ip); check(); } // access may have been removed during a slow upload
    return fn({ req, res, url, ip, who, body, id: hit[1] });
  }
  return { handle, setupCode };
}
