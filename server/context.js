import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { Db } from './db.js';
import { deriveKeys, hmac, randomToken } from './crypto.js';

export class HttpError extends Error {
  constructor(status, code, extra) { super(code); this.status = status; this.code = code; this.extra = extra; }
}

export function writePrivate(path, data) { writeFileSync(path, data, { mode: 0o600 }); }

/** Everything the server needs, in one object. */
export class Context {
  constructor({ dataDir, keyFile, backupDir, clock = Date.now, log = console.log }) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.dataDir = dataDir;
    this.dbPath = join(dataDir, 'dhr.db');
    this.keyFile = keyFile ?? join(dataDir, 'master.key');
    this.backupDir = backupDir ?? join(dataDir, 'backups');
    mkdirSync(this.backupDir, { recursive: true, mode: 0o700 });
    this.clock = clock;
    this.log = log;
    this.openAll();
  }
  openAll() {
    if (!existsSync(this.keyFile)) {
      // Making a new key beside an existing database would hide the real problem: a lost key.
      if (existsSync(this.dbPath)) throw new Error(`Encryption key not found at ${this.keyFile}. Put it back, or restore from a backup.`);
      writePrivate(this.keyFile, randomBytes(32).toString('base64'));
    }
    this.master = Buffer.from(readFileSync(this.keyFile, 'utf8').trim(), 'base64');
    if (this.master.length !== 32) throw new Error(`The encryption key at ${this.keyFile} is damaged.`);
    this.keys = deriveKeys(this.master);
    this.db = new Db(this.dbPath);
    const mark = hmac(this.keys.index, 'key-check');
    const seen = this.db.setting('key_check');
    if (seen && seen !== mark) { this.db.close(); throw new Error('This encryption key does not belong to this database.'); }
    if (!seen) this.db.set('key_check', mark);
    if (!this.db.setting('epoch')) this.db.set('epoch', randomToken(8));
  }

  auditHash(prev, r) {
    return hmac(this.keys.audit, JSON.stringify([prev, r.n, r.at, r.facility_id, r.user_id, r.device_id, r.ip, r.action, r.type, r.record_id, r.patient_id, r.detail]));
  }
  /** Append to the audit log. Each entry is chained to the one before it. Never put clinical values in detail. */
  audit(who, action, { type = null, recordId = null, patientId = null, detail = {} } = {}) {
    const last = this.db.get('SELECT n, hash FROM audit ORDER BY n DESC LIMIT 1');
    const r = { n: (last?.n ?? 0) + 1, at: new Date(this.clock()).toISOString(), facility_id: who?.facilityId ?? null, user_id: who?.id ?? null,
      device_id: who?.deviceId ?? null, ip: who?.ip ?? null, action, type, record_id: recordId, patient_id: patientId, detail: JSON.stringify(detail) };
    this.db.run('INSERT INTO audit VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', r.n, r.at, r.facility_id, r.user_id, r.device_id, r.ip, r.action, r.type, r.record_id, r.patient_id, r.detail, this.auditHash(last?.hash ?? '', r));
    this.auditHead = r.n;
  }
  verifyAudit() {
    let prev = ''; let n = 0;
    for (const r of this.db.raw.prepare('SELECT * FROM audit ORDER BY n').iterate()) {
      n++;
      if (r.n !== n || r.hash !== this.auditHash(prev, r)) return { ok: false, brokenAt: n };
      prev = r.hash;
    }
    // Also notices entries cut from the end while this server has been running.
    if (this.auditHead && n < this.auditHead) return { ok: false, brokenAt: n + 1 };
    return { ok: true, count: n };
  }
}
