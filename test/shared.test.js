import test from 'node:test';
import assert from 'node:assert/strict';
import { ageParts, looksSame, makeHealthId, searchEntry, searchPatients, soundKey, validHealthId } from '../shared/util.js';
import { allergyMatch } from '../shared/catalog.js';
import { reportCsv, buildReport } from '../shared/report.js';

test('patient numbers catch typing mistakes', () => {
  const id = makeHealthId('JFK', '2A', 127); assert.match(id, /^JFK-2A-0127-.$/); assert.ok(validHealthId(id)); assert.ok(!validHealthId(id.replace('0127', '0172')));
});
test('search finds people by name, spelling, number and phone, quickly', () => {
  const people = [['Korto', 'Kollie', '0770123456'], ['Philip', 'Togba', '0886555111'], ['Musu', 'Flomo', '']].map(([firstName, lastName, phone], i) => searchEntry(String(i), { firstName, lastName, phone, healthId: makeHealthId('GBN', '22', i + 1), community: 'Totota' }));
  const find = (q) => searchPatients(people.values(), q)[0];
  for (const [q, want] of [['kollie korto', '0'], ['Kortu Koli', '0'], ['Filip', '1'], ['+231 770 123', '0'], ['0886555', '1'], ['gbn-22-0003', '2'], ['mus', '2']]) assert.equal(find(q), want, q);
  assert.equal(find('zzz'), undefined); assert.equal(soundKey('Kortu'), soundKey('Korto'));
  const many = Array.from({ length: 50000 }, (_, i) => searchEntry(String(i), { firstName: `Name${i % 977}`, lastName: `Last${i % 3001}`, healthId: `X${i}` })); const t = performance.now(); searchPatients(many, 'name5 last9'); assert.ok(performance.now() - t < 500);
});
test('likely duplicates are found, different people are not', () => {
  const a = { firstName: 'Korto', lastName: 'Kollie', sex: 'F', dob: '1990-01-01' };
  assert.ok(looksSame(a, { ...a, firstName: 'Kortu', dob: '1992-01-01', dobEstimated: true })); assert.ok(!looksSame(a, { ...a, sex: 'M' })); assert.ok(!looksSame(a, { ...a, dob: '1960-01-01' })); assert.ok(!looksSame(a, { ...a, lastName: 'Flomo' }));
});
test('allergy warnings cover the drug family', () => {
  assert.ok(allergyMatch('penicillin', 'Amoxicillin 500 mg capsule')); assert.ok(allergyMatch('Sulfa drugs', 'Cotrimoxazole 480 mg tablet')); assert.ok(allergyMatch('ibuprofen', 'Aspirin 75 mg tablet')); assert.ok(allergyMatch('Metronidazole', 'Metronidazole 400 mg tablet'));
  assert.ok(!allergyMatch('penicillin', 'Paracetamol 500 mg tablet')); assert.ok(!allergyMatch('none known', 'Amoxicillin 500 mg capsule')); assert.ok(!allergyMatch('Sulfa drugs', 'Ferrous sulfate/folic acid tablet'));
});
test('ages near birthdays', () => { assert.equal(ageParts('2021-12-25', '2026-12-24').years, 4); assert.equal(ageParts('2021-12-24', '2026-12-24').years, 5); assert.equal(ageParts('2026-12-01', '2026-12-24').days, 23); });
test('spreadsheet export cannot run formulas', () => {
  const r = buildReport({ month: '2026-12', docs: [{ type: 'diagnosis', patientId: 'x', day: '2026-12-01', d: { name: '=HYPERLINK("x")' } }], patients: new Map(), registered: 0 }); assert.match(reportCsv(r, 'A'), /"'=HYPERLINK\(""x""\)"/);
});
