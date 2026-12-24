import { createReadStream, readFileSync, createWriteStream, existsSync, openSync, readSync, closeSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { HttpError, writePrivate } from './context.js';
import { deriveKeys, hmac, open, passphraseKey, randomToken, seal } from './crypto.js';

/* Backup file: "DHRBAK1\n" | salt 16 | iv 12 | AES-256-GCM( master key 32 | database ) | tag 16
   The recovery passphrase opens it on any computer, so a stolen or burnt server is not the end of the records. */
const MAGIC = Buffer.from('DHRBAK1\n');
const HEAD = MAGIC.length + 28;
const KEEP = 14;
const NAME = /^dhr-[\dTZ-]+\.dhrbackup$/;

export const hasPassphrase = (ctx) => !!ctx.db.setting('backup_pass');
export function setPassphrase(ctx, who, pass) {
  if (typeof pass !== 'string' || pass.length < 14 || pass.length > 200) throw new HttpError(400, 'passphrase_short');
  ctx.db.tx(() => {
    ctx.db.set('backup_pass', seal(ctx.keys.secrets, pass, 'backup_pass').toString('base64'));
    ctx.audit(who, 'backup.passphrase');
  });
}
export function listBackups(ctx) {
  return readdirSync(ctx.backupDir).filter((n) => NAME.test(n)).sort().reverse()
    .map((name) => { const s = statSync(join(ctx.backupDir, name)); return { name, size: s.size, at: s.mtimeMs }; });
}
export function backupPath(ctx, name) {
  const p = NAME.test(name) && join(ctx.backupDir, name);
  if (!p || !existsSync(p)) throw new HttpError(404, 'not_found');
  return p;
}

let busy = false;
async function exclusive(fn) {
  if (busy) throw new HttpError(409, 'busy');
  busy = true;
  try { return await fn(); } finally { busy = false; }
}

export const createBackup = (ctx, who) => exclusive(async () => {
  const saved = ctx.db.setting('backup_pass');
  if (!saved) throw new HttpError(400, 'no_passphrase');
  const pass = open(ctx.keys.secrets, Buffer.from(saved, 'base64'), 'backup_pass');
  const name = `dhr-${new Date(ctx.clock()).toISOString().replace(/[:.]/g, '-')}.dhrbackup`;
  const snap = join(ctx.dataDir, `snapshot-${randomToken(6)}.db`);
  const part = join(ctx.backupDir, `${name}.part`);
  try {
    ctx.audit(who, 'backup.create', { detail: { name } });
    ctx.db.raw.prepare('VACUUM INTO ?').run(snap);
    const salt = randomBytes(16); const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', await passphraseKey(pass, salt), iv).setAAD(MAGIC);
    const master = ctx.master;
    let first = true;
    await pipeline(createReadStream(snap),
      new Transform({ transform(c, _, cb) { if (first) { first = false; this.push(master); } cb(null, c); } }),
      cipher,
      new Transform({
        construct(cb) { this.push(Buffer.concat([MAGIC, salt, iv])); cb(); },
        transform(c, _, cb) { cb(null, c); },
        flush(cb) { cb(null, cipher.getAuthTag()); },
      }),
      createWriteStream(part, { mode: 0o600, flush: true }));
    renameSync(part, join(ctx.backupDir, name));
  } finally { rmSync(snap, { force: true }); rmSync(part, { force: true }); }
  for (const old of listBackups(ctx).slice(KEEP)) rmSync(join(ctx.backupDir, old.name));
  return { name };
});

/** Decrypt and check a backup fully before touching anything. Returns the unpacked database path and key. */
async function unpack(ctx, file, pass) {
  const size = statSync(file).size;
  if (size < HEAD + 48) throw new HttpError(400, 'bad_backup');
  const fd = openSync(file, 'r');
  const head = Buffer.alloc(HEAD); const tag = Buffer.alloc(16);
  try { readSync(fd, head, 0, HEAD, 0); readSync(fd, tag, 0, 16, size - 16); } finally { closeSync(fd); }
  if (!head.subarray(0, 8).equals(MAGIC)) throw new HttpError(400, 'bad_backup');
  const key = await passphraseKey(String(pass), head.subarray(8, 24));
  const d = createDecipheriv('aes-256-gcm', key, head.subarray(24, 36)).setAAD(MAGIC).setAuthTag(tag);
  const out = join(ctx.dataDir, `restore-${randomToken(6)}.db`);
  let master = Buffer.alloc(0);
  try {
    await pipeline(createReadStream(file, { start: HEAD, end: size - 17 }), d, new Transform({
      transform(c, _, cb) {
        if (master.length < 32) { const need = 32 - master.length; master = Buffer.concat([master, c.subarray(0, need)]); c = c.subarray(need); }
        cb(null, c);
      },
    }), createWriteStream(out, { mode: 0o600 }));
  } catch (e) { rmSync(out, { force: true }); throw /auth/i.test(e.message) ? new HttpError(400, 'bad_passphrase') : e; }
  try {
    const db = new DatabaseSync(out);
    try {
      const ok = db.prepare('PRAGMA integrity_check').get().integrity_check === 'ok'
        && db.prepare("SELECT value FROM settings WHERE key='key_check'").get()?.value === hmac(deriveKeys(master).index, 'key-check');
      if (!ok) throw new Error('check failed');
    } finally { db.close(); }
  } catch { rmSync(out, { force: true }); throw new HttpError(400, 'bad_backup'); }
  return { out, master };
}

export const restoreBackup = (ctx, who, file, pass) => exclusive(async () => {
  const { out, master } = await unpack(ctx, file, pass);
  // From here nothing awaits, so no request can see a half-restored system.
  const tag = new Date(ctx.clock()).toISOString().replace(/[:.]/g, '-');
  const oldDb = join(ctx.dataDir, `before-restore-${tag}.db`);
  const oldKey = join(ctx.dataDir, `before-restore-${tag}.key`);
  ctx.db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  ctx.db.close();
  for (const x of ['-wal', '-shm']) rmSync(ctx.dbPath + x, { force: true });
  renameSync(ctx.dbPath, oldDb);
  writePrivate(oldKey, ctx.master.toString('base64'));
  try {
    renameSync(out, ctx.dbPath);
    writeFileSync(ctx.keyFile, master.toString('base64'), { mode: 0o600 });
    ctx.auditHead = undefined;
    ctx.openAll();
  } catch (e) {
    rmSync(ctx.dbPath, { force: true });
    renameSync(oldDb, ctx.dbPath);
    writeFileSync(ctx.keyFile, readFileSync(oldKey));
    ctx.openAll();
    throw e;
  }
  ctx.db.tx(() => {
    ctx.db.run('DELETE FROM sessions');
    ctx.db.set('epoch', randomToken(8)); // every device downloads a fresh copy
    ctx.audit(who, 'backup.restore', { detail: { by: who?.name ?? 'server console', previousKeptAs: `before-restore-${tag}.db` } });
  });
  return { keptAs: oldDb };
});

/** Runs at start and every hour, so a computer switched off at night still gets its daily backup. */
export async function backupIfDue(ctx) {
  if (!hasPassphrase(ctx)) return;
  const last = listBackups(ctx)[0];
  if (last && ctx.clock() - last.at < 23 * 36e5) return;
  try { await createBackup(ctx, null); ctx.log('Daily backup saved.'); } catch (e) { ctx.log(`BACKUP FAILED: ${e.message}`); }
}
