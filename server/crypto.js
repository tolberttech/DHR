import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptP = promisify(scrypt);
export const randomToken = (n = 32) => randomBytes(n).toString('base64url');
export const sha256 = (s) => createHash('sha256').update(s).digest('hex');

/** Separate keys for separate jobs, all derived from the one master key. */
export function deriveKeys(master) {
  const sub = (name) => Buffer.from(hkdfSync('sha256', master, 'liberia-dhr', name, 32));
  return { records: sub('records'), audit: sub('audit'), secrets: sub('secrets'), index: sub('index') };
}

// AES-256-GCM. `context` ties a ciphertext to its row, so rows cannot be swapped in the database file.
export function seal(key, value, context) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
export function open(key, blob, context) {
  const b = Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength);
  const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)).setAAD(Buffer.from(context)).setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
}
export const hmac = (key, s) => createHmac('sha256', key).update(s).digest('hex');

export const SCRYPT = { N: 2 ** 15, r: 8, p: 3, maxmem: 96 * 1024 * 1024 };
export async function hashPassword(password) {
  const salt = randomBytes(16);
  const h = await scryptP(password.normalize('NFKC'), salt, 32, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${h.toString('base64')}`;
}
export async function verifyPassword(password, stored) {
  const [, N, r, p, salt, want] = stored.split('$');
  const h = await scryptP(password.normalize('NFKC'), Buffer.from(salt, 'base64'), 32, { N: +N, r: +r, p: +p, maxmem: SCRYPT.maxmem });
  return timingSafeEqual(h, Buffer.from(want, 'base64'));
}
export const passphraseKey = (pass, salt) => scryptP(pass.normalize('NFKC'), salt, 32, { N: 2 ** 16, r: 8, p: 2, maxmem: 160 * 1024 * 1024 });
