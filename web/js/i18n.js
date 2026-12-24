import en from '../locales/en.js';

/* To add a language: copy locales/en.js, translate the right-hand side, and add one line here.
   Any text not yet translated is shown in English. See docs/TRANSLATING.md. */
export const LANGUAGES = {
  en: { name: 'English', load: async () => en },
};

let words = en;
export let lang = 'en';
export async function setLanguage(code) {
  if (!LANGUAGES[code]) code = 'en';
  words = await LANGUAGES[code].load();
  lang = code;
  document.documentElement.lang = code;
  try { localStorage.setItem('lang', code); } catch { /* private mode */ }
}
export async function initLanguage() {
  let saved; try { saved = localStorage.getItem('lang'); } catch { /* private mode */ }
  await setLanguage(saved || 'en');
}
export function t(key, vars) {
  let s = words[key] ?? en[key] ?? key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
  return s;
}
/** Picks "key.one" or "key.many". */
export const tn = (key, n) => t(`${key}.${n === 1 ? 'one' : 'many'}`, { n });
export const has = (key) => key in words || key in en;

export function fmtDay(day) {
  if (!day) return '';
  const [y, m, d] = day.slice(0, 10).split('-').map(Number);
  return `${d} ${t('months').split(' ')[m - 1]} ${y}`;
}
export const fmtTime = (iso) => iso.slice(11, 16);
export const fmtDateTime = (iso) => (iso ? `${fmtDay(iso)}, ${fmtTime(iso)}` : '');
export function fmtMonth(m) { const [y, n] = m.split('-').map(Number); return `${t('months').split(' ')[n - 1]} ${y}`; }
