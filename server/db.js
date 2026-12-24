import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS facilities (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, county TEXT NOT NULL DEFAULT '') STRICT;
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, facility_id INTEGER NOT NULL REFERENCES facilities(id),
  username TEXT NOT NULL UNIQUE, name TEXT NOT NULL, roles TEXT NOT NULL, password TEXT NOT NULL,
  must_change INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1,
  fails INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, last_login INTEGER) STRICT;
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), device_id TEXT NOT NULL,
  created_at INTEGER NOT NULL, seen_at INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY, facility_id INTEGER NOT NULL, code TEXT NOT NULL UNIQUE, label TEXT NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, seen_at INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS device_keys (
  device_id TEXT NOT NULL, user_id INTEGER NOT NULL, key BLOB NOT NULL, PRIMARY KEY (device_id, user_id)) STRICT;
CREATE TABLE IF NOT EXISTS records (
  id TEXT PRIMARY KEY, facility_id INTEGER NOT NULL, type TEXT NOT NULL, patient_id TEXT NOT NULL, day TEXT NOT NULL,
  v INTEGER NOT NULL, seq INTEGER NOT NULL, created_by INTEGER NOT NULL, created_at TEXT NOT NULL,
  updated_by INTEGER NOT NULL, updated_at TEXT NOT NULL, hid TEXT UNIQUE, data BLOB NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS rec_sync ON records(facility_id, seq);
CREATE INDEX IF NOT EXISTS rec_patient ON records(patient_id);
CREATE INDEX IF NOT EXISTS rec_day ON records(facility_id, day);
CREATE TABLE IF NOT EXISTS versions (
  id TEXT NOT NULL, v INTEGER NOT NULL, user_id INTEGER NOT NULL, device_id TEXT NOT NULL,
  at TEXT NOT NULL, received_at TEXT NOT NULL, patch BLOB NOT NULL, PRIMARY KEY (id, v)) STRICT;
CREATE TABLE IF NOT EXISTS ops (op_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, record_id TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS audit (
  n INTEGER PRIMARY KEY, at TEXT NOT NULL, facility_id INTEGER, user_id INTEGER, device_id TEXT, ip TEXT,
  action TEXT NOT NULL, type TEXT, record_id TEXT, patient_id TEXT, detail TEXT NOT NULL, hash TEXT NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS audit_patient ON audit(patient_id);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS versions_no_update BEFORE UPDATE ON versions BEGIN SELECT RAISE(ABORT, 'history is append-only'); END;
CREATE TRIGGER IF NOT EXISTS versions_no_delete BEFORE DELETE ON versions BEGIN SELECT RAISE(ABORT, 'history is append-only'); END;
`;

export class Db {
  constructor(path) {
    this.path = path;
    this.raw = new DatabaseSync(path);
    // FULL sync: a saved record survives a sudden power cut.
    this.raw.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    this.raw.exec(SCHEMA);
    this.cache = new Map();
  }
  stmt(sql) {
    let s = this.cache.get(sql);
    if (!s) this.cache.set(sql, s = this.raw.prepare(sql));
    return s;
  }
  get(sql, ...a) { return this.stmt(sql).get(...a); }
  all(sql, ...a) { return this.stmt(sql).all(...a); }
  run(sql, ...a) { return this.stmt(sql).run(...a); }
  /** Everything in fn happens, or none of it. Nested calls use savepoints. */
  tx(fn) {
    const depth = this.depth ?? 0;
    this.raw.exec(depth ? `SAVEPOINT s${depth}` : 'BEGIN IMMEDIATE');
    this.depth = depth + 1;
    try {
      const out = fn();
      this.raw.exec(depth ? `RELEASE s${depth}` : 'COMMIT');
      return out;
    } catch (e) {
      this.raw.exec(depth ? `ROLLBACK TO s${depth}; RELEASE s${depth}` : 'ROLLBACK');
      throw e;
    } finally { this.depth = depth; }
  }
  setting(key) { return this.get('SELECT value FROM settings WHERE key=?', key)?.value; }
  set(key, value) { this.run('INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value)); }
  next(key) {
    const n = Number(this.setting(key) ?? 0) + 1;
    this.set(key, n);
    return n;
  }
  close() { this.cache.clear(); this.raw.close(); }
}
