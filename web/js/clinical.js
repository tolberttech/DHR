// Vital-sign flags. They draw attention; they do not diagnose.
import { t } from './i18n.js';
import { ageParts } from '../shared/util.js';
import { EPI_SCHEDULE, VACCINES, byCode } from '../shared/catalog.js';
import { addDays } from '../shared/util.js';

/** Returns [{ field, tone: 'bad'|'warn', text }] */
export function vitalFlags(v, dob, day) {
  const out = []; const f = (field, tone, key) => out.push({ field, tone, text: t(`vital.${key}`) });
  const { years, months } = ageParts(dob, day);
  if (v.temp >= 39.5) f('temp', 'bad', 'highfever'); else if (v.temp >= 38) f('temp', 'warn', 'fever'); else if (v.temp < 35.5) f('temp', 'bad', 'cold');
  if (v.spo2 < 90) f('spo2', 'bad', 'oxygenlow'); else if (v.spo2 < 94) f('spo2', 'warn', 'oxygen');
  if (years >= 13) {
    if (v.sys >= 180 || v.dia >= 110) f('sys', 'bad', 'bpveryhigh'); else if (v.sys >= 140 || v.dia >= 90) f('sys', 'warn', 'bphigh'); else if (v.sys < 90) f('sys', 'bad', 'bplow');
    if (v.pulse > 120) f('pulse', 'bad', 'pulsehigh'); else if (v.pulse > 100) f('pulse', 'warn', 'pulsefast'); else if (v.pulse < 50) f('pulse', 'warn', 'pulseslow');
    if (v.resp >= 25) f('resp', 'bad', 'breathfast');
  } else {
    const fast = months < 2 ? 60 : months < 12 ? 50 : years < 5 ? 40 : 30;
    if (v.resp >= fast) f('resp', 'bad', 'breathfast');
  }
  if (months >= 6 && months < 60) { if (v.muac < 11.5) f('muac', 'bad', 'sam'); else if (v.muac < 12.5) f('muac', 'warn', 'mam'); }
  return out;
}

/** What is due from the infant schedule. Only for children under 5. */
export function vaccineStatus(dob, given, today) {
  if (ageParts(dob, today).years >= 5) return null;
  const have = new Set(given.map((g) => `${g.vaccine} ${g.dose}`));
  return EPI_SCHEDULE.map((s) => {
    const due = addDays(dob, s.days);
    const done = given.find((g) => `${g.vaccine} ${g.dose}` === `${s.vaccine} ${s.dose}`);
    return { ...s, name: byCode(VACCINES, s.vaccine).name, due, done, state: have.has(`${s.vaccine} ${s.dose}`) ? 'done' : due <= today ? 'due' : 'later' };
  });
}
