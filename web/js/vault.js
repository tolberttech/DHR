// Everything kept on the device: encrypted with AES-256-GCM before it is written.
const enc = new TextEncoder(); const dec = new TextDecoder();
export const b64 = (b) => { let s = ''; for (const x of new Uint8Array(b)) s += String.fromCharCode(x); return btoa(s); };
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const ITERATIONS = 600000;

export async function seal(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(value))));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return out;
}
export async function open(key, blob) {
  return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: blob.slice(0, 12) }, key, blob.slice(12))));
}
export const importKey = (raw) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
async function passwordKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
/** Lock the device key with the person's password, so it can be opened again with no connection. */
export async function wrapKey(password, keyB64) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { salt: b64(salt), iterations: ITERATIONS, wrapped: b64(await seal(await passwordKey(password, salt, ITERATIONS), keyB64)) };
}
export async function unwrapKey(password, w) {
  try { return await open(await passwordKey(password, unb64(w.salt), w.iterations), unb64(w.wrapped)); } catch { return null; }
}

// ---- IndexedDB ----------------------------------------------------------
const done = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
export class Box {
  static async open(name, stores) {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => { for (const s of stores) r.result.createObjectStore(s, s === 'seg' ? { autoIncrement: true } : undefined); };
    const b = new Box(); b.name = name; b.db = await done(r);
    b.db.onversionchange = () => b.db.close();
    return b;
  }
  get(store, key) { return done(this.db.transaction(store).objectStore(store).get(key)); }
  async entries(store) {
    const s = this.db.transaction(store).objectStore(store);
    const [keys, values] = await Promise.all([done(s.getAllKeys()), done(s.getAll())]);
    return keys.map((k, i) => [k, values[i]]);
  }
  /** Run several writes as one: all are saved, or none. */
  write(stores, fn) {
    return new Promise((ok, no) => {
      const tx = this.db.transaction(stores, 'readwrite');
      tx.oncomplete = () => ok(); tx.onerror = () => no(tx.error); tx.onabort = () => no(tx.error ?? new Error('storage_full'));
      fn(...stores.map((s) => tx.objectStore(s)));
    });
  }
  put(store, key, value) { return this.write([store], (s) => s.put(value, key)); }
  del(store, key) { return this.write([store], (s) => s.delete(key)); }
  close() { this.db.close(); }
}
export const dropBox = (name) => new Promise((ok) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = r.onerror = r.onblocked = () => ok(); });
export async function openDevice() {
  const box = await Box.open('dhr-device', ['kv']);
  if (!(await box.get('kv', 'id'))) await box.put('kv', 'id', crypto.randomUUID());
  return box;
}
/** Next patient number on this device. The database makes this safe even with two tabs open. */
export function nextNumber(box) {
  return new Promise((ok, no) => {
    const tx = box.db.transaction('kv', 'readwrite'); const s = tx.objectStore('kv'); let n;
    const r = s.get('counter');
    r.onsuccess = () => { n = (r.result ?? 0) + 1; s.put(n, 'counter'); };
    tx.oncomplete = () => ok(n); tx.onerror = () => no(tx.error);
  });
}
