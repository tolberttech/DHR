// Liberia is on GMT all year, so every calendar date in the system is a UTC date.
// This keeps records correct even when a phone has the wrong time zone.
export const dayStr = (ms) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (day, n) => dayStr(Date.parse(day) + n * 864e5);
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

/** Whole years and months between a birth date and another day. */
export function ageParts(dob, onDay) {
  const [y, m, d] = dob.split('-').map(Number);
  const [Y, M, D] = onDay.split('-').map(Number);
  let months = (Y - y) * 12 + (M - m) - (D < d ? 1 : 0);
  if (months < 0) months = 0;
  return { years: Math.floor(months / 12), months, days: Math.max(0, daysBetween(dob, onDay)) };
}

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // no 0/O or 1/I
export function deviceCode(n) {
  let s = '';
  do { s = ALPHABET[n % 32] + s; n = Math.floor(n / 32); } while (n);
  return s.padStart(2, '2');
}
// Weights below a prime catch any single wrong character and any two neighbours swapped.
function checkChar(s) {
  let sum = 0;
  for (let i = 0; i < s.length; i++) sum += (i + 1) * (s[i] === '-' ? 0 : parseInt(s[i], 36) % 31);
  return ALPHABET[sum % 31];
}
/** FACILITY-DEVICE-NUMBER-CHECK, unique without needing a connection. */
export function makeHealthId(facility, device, n) {
  const body = `${facility}-${device}-${String(n).padStart(4, '0')}`;
  return `${body}-${checkChar(body)}`;
}
export function validHealthId(id) {
  const i = id.lastIndexOf('-');
  return /^[A-Z0-9]{2,6}-[A-Z0-9]{2,5}-\d{4,}-[A-Z0-9]$/.test(id) && checkChar(id.slice(0, i)) === id.slice(i + 1);
}

// ---- Search -------------------------------------------------------------
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Spelling-tolerant key: "Kortu"/"Korto", "Phillip"/"Filip", "Tolbert"/"Tolbart" match. */
export function soundKey(word) {
  const w = norm(word).replace(/ /g, '').replace(/ph/g, 'f').replace(/gb/g, 'b').replace(/kp/g, 'p').replace(/ck|q|c/g, 'k')
    .replace(/z/g, 's').replace(/[aeiouyh]+/g, (m, i) => (i === 0 ? 'a' : ''));
  return w.replace(/(.)\1+/g, '$1');
}

export function searchEntry(id, p) {
  const names = norm([p.firstName, p.middleName, p.lastName].filter(Boolean).join(' '));
  return {
    id,
    name: names,
    text: ` ${names} ${norm(p.healthId).replace(/ /g, '')} ${norm(p.community)} `,
    phone: `${p.phone ?? ''} ${p.kinPhone ?? ''}`.replace(/[^\d ]/g, ''),
    sound: ` ${names.split(' ').map(soundKey).join(' ')} `,
  };
}

export function searchPatients(entries, query, limit = 40) {
  const q = norm(query);
  if (!q) return [];
  const digits = String(query).replace(/\D/g, '').replace(/^(231|0)/, '');
  const compact = q.replace(/ /g, '');
  const tokens = q.split(' ');
  const hits = [];
  entries = [...entries]; // read more than once below
  for (const e of entries) {
    let score = 0;
    if (e.name === q) score = 100;
    else if (tokens.every((t) => e.text.includes(` ${t}`))) score = 80 + (e.name.startsWith(q) ? 10 : 0);
    else if (compact.length > 3 && /\d/.test(compact) && e.text.includes(compact)) score = 75;
    else if (digits.length >= 4 && /^[\d +()-]+$/.test(query) && e.phone.includes(digits)) score = 70;
    if (score) hits.push([score, e]);
  }
  if (hits.length < 5) {
    const seen = new Set(hits.map((x) => x[1].id));
    const sounds = tokens.map(soundKey).filter((s) => s.length > 1);
    if (sounds.length) for (const e of entries) {
      if (!seen.has(e.id) && sounds.every((s) => e.sound.includes(` ${s}`))) hits.push([40, e]);
    }
  }
  hits.sort((a, b) => b[0] - a[0] || (a[1].name < b[1].name ? -1 : 1));
  return hits.slice(0, limit).map((x) => x[1].id);
}

/** Likely the same person: similar names and close birth year, or same phone and first name. */
export function looksSame(a, b) {
  const first = soundKey(a.firstName) === soundKey(b.firstName);
  const last = soundKey(a.lastName) === soundKey(b.lastName);
  const swapped = soundKey(a.firstName) === soundKey(b.lastName) && soundKey(a.lastName) === soundKey(b.firstName);
  if (a.sex && b.sex && a.sex !== b.sex) return false;
  const near = !a.dob || !b.dob || Math.abs(a.dob.slice(0, 4) - b.dob.slice(0, 4)) <= (a.dobEstimated || b.dobEstimated ? 3 : 1);
  if (((first && last) || swapped) && near) return true;
  const phone = (x) => String(x.phone ?? '').replace(/\D/g, '').slice(-7);
  return first && near && phone(a).length === 7 && phone(a) === phone(b);
}
