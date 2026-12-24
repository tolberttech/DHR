// Drives the real app in a browser. Run: npm run test:e2e   (needs Playwright with Chromium)
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { Context } from '../server/context.js';
import { createApp } from '../server/app.js';
import { DEMO_PASSWORD, seedDemo } from '../server/demo.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const part = process.argv[2] ?? 'care'; // care | admin | edge | setup: independent, so they can run side by side
const dir = mkdtempSync(join(tmpdir(), 'dhr-e2e-'));
const out = 'test/output'; mkdirSync(out, { recursive: true });
const ctx = new Context({ dataDir: dir, log: (m) => console.log('[server]', m) });
if (part !== 'setup') await seedDemo(ctx);
const { server, setupCode } = createApp(ctx);
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://localhost:${server.address().port}`;
const browser = await chromium.launch();
const errors = [];
const PHONE = { viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true };
const DESK = { viewport: { width: 1280, height: 800 } };

async function person(name, opts = DESK) {
  const c = await browser.newContext(opts); const page = await c.newPage(); page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  await page.goto(base); await signIn(page, name);
  return { c, page };
}
async function signIn(page, name, pw = DEMO_PASSWORD) {
  await page.getByLabel('Username').fill(name); await page.getByLabel('Password').fill(pw);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('.shell').waitFor({ timeout: 30000 });
}
const shot = async (page, name, full = false) => {
  await page.waitForTimeout(250);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(wide <= 0, `${name} scrolls sideways by ${wide}px`);
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: full });
};
const sheet = (page) => page.locator('dialog[open]');
const pick = (page, name) => sheet(page).getByRole('radio', { name, exact: true }).check();
const synced = async (page) => { // the queue on the device is really empty, not just about to be filled
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  await page.evaluate(async () => { const s = await import('/js/store.js'); const until = Date.now() + 8000; do await new Promise((r) => setTimeout(r, 100)); while (s.waiting().length && Date.now() < until); });
  await page.locator('.syncstate', { hasText: 'All saved' }).waitFor();
};
const step = (s) => console.log('✓', s);

try {
  if (part === 'care') {
  // ---- Nurse, small phone, with and without a connection
  const nurse = await person('nurse', PHONE); const n = nurse.page;
  await synced(n); await shot(n, 'phone-today');
  await n.evaluate(() => navigator.serviceWorker.ready); await n.waitForTimeout(500);
  step('nurse signs in on a small phone');

  await nurse.c.setOffline(true);
  await n.getByRole('button', { name: 'Register patient' }).click();
  const f = sheet(n);
  await f.getByLabel('First name').fill('Kebbeh'); await f.getByLabel('Last name').fill('Gbowee');
  await pick(n, 'Female'); await pick(n, 'Only age is known');
  await f.getByLabel('Years').fill('27'); await f.getByLabel('Allergies').fill('Penicillin');
  await shot(n, 'phone-register');
  await f.getByRole('button', { name: 'Register' }).click();
  await n.getByRole('heading', { name: 'Kebbeh Gbowee' }).waitFor();
  await n.locator('.syncstate', { hasText: 'waiting to send' }).waitFor();
  const hid = await n.locator('.who .hid').textContent();
  await n.getByRole('button', { name: 'Start visit' }).first().click();
  await sheet(n).getByLabel('Why they came').fill('Fever and headache since Monday');
  await sheet(n).getByLabel('Temperature').fill('39,2'); await sheet(n).getByLabel('Blood pressure, top').fill('150'); await sheet(n).getByLabel('Blood pressure, bottom').fill('95');
  await sheet(n).getByText('High blood pressure').waitFor();
  await shot(n, 'phone-vitals');
  await sheet(n).getByRole('button', { name: 'Start visit' }).click();
  await n.locator('.vitals').waitFor(); await shot(n, 'phone-visit', true);
  await n.getByRole('button', { name: 'Order test' }).click(); await sheet(n).getByText('Malaria rapid test').click(); await sheet(n).getByRole('button', { name: 'Save' }).click();
  await n.getByText('Malaria rapid test').waitFor();
  step(`registered ${hid}, started a visit and ordered a test with no connection`);

  // A half-typed note survives closing the app; the app itself opens with no connection.
  await n.getByRole('button', { name: 'Write' }).click(); await sheet(n).getByRole('textbox', { name: 'Notes' }).fill('Neck soft, no rash'); await n.waitForTimeout(700);
  await n.reload(); await signIn(n, 'nurse');
  await n.locator('.syncstate', { hasText: 'waiting to send' }).waitFor();
  await n.goto(`${base}/#/patients`); await n.getByLabel('Find a patient').fill('kebeh gbowe');
  await n.getByRole('link', { name: /Kebbeh Gbowee/ }).first().click();
  await n.getByRole('link', { name: 'Continue open visit' }).click(); await n.getByRole('button', { name: 'Write' }).click();
  assert.equal(await sheet(n).getByRole('textbox', { name: 'Notes' }).inputValue(), 'Neck soft, no rash');
  await sheet(n).getByRole('button', { name: 'Save' }).click();
  await n.getByText('Neck soft, no rash').waitFor();
  step('app reopened offline, spelling-tolerant search worked, draft was kept');

  // Nothing readable is left in the browser's storage.
  const leak = await n.evaluate(async () => {
    const dump = []; const txt = new TextDecoder('latin1');
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise((ok) => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); });
      for (const s of db.objectStoreNames) for (const v of await new Promise((ok) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => ok(r.result); })) dump.push(v instanceof Uint8Array ? txt.decode(v) : JSON.stringify(v));
      db.close();
    }
    return { size: dump.join('').length, found: ['Kebbeh', 'Gbowee', 'Penicillin', 'Kollie'].filter((w) => dump.join('\n').includes(w)) };
  });
  assert.ok(leak.size > 1000); assert.deepEqual(leak.found, []);
  step('device storage holds no readable patient data');

  await nurse.c.setOffline(false);
  // The old session is still valid, so sending resumes without a new sign in... or asks for the password.
  await n.evaluate(() => dispatchEvent(new Event('online')));
  await synced(n); step('changes sent when the connection returned');

  // ---- Lab, doctor, pharmacy
  const lab = (await person('lab')).page; await synced(lab); await shot(lab, 'desk-lab');
  assert.equal(await lab.getByText('Fever and headache').count(), 0);
  await lab.locator('.person', { hasText: 'Kebbeh Gbowee' }).getByRole('button', { name: 'Enter result' }).click();
  await pick(lab, 'Positive'); await pick(lab, 'Not normal'); await sheet(lab).getByRole('button', { name: 'Save' }).click(); await synced(lab);

  const doc = (await person('doctor')).page; await synced(doc);
  await doc.getByText('New lab results').waitFor(); await shot(doc, 'desk-today');
  await doc.getByRole('link', { name: /Kebbeh Gbowee/ }).first().click(); await doc.waitForTimeout(400);
  await doc.goto(`${base}/#/today`); await doc.getByLabel('Find a patient').fill(hid); await doc.getByRole('link', { name: /Kebbeh/ }).first().click();
  await doc.getByRole('link', { name: 'Continue open visit' }).click();
  await doc.getByRole('button', { name: 'Add diagnosis' }).click(); await sheet(doc).getByRole('button', { name: 'Malaria, uncomplicated' }).click(); await sheet(doc).getByRole('button', { name: 'Save' }).click();
  await doc.locator('.rec', { hasText: 'Malaria, uncomplicated' }).waitFor();
  await doc.getByRole('button', { name: 'Add medicine' }).click();
  await sheet(doc).getByRole('button', { name: 'Amoxicillin 500' }).click(); await sheet(doc).getByText('Allergy warning').waitFor(); await shot(doc, 'desk-allergy');
  await sheet(doc).getByRole('button', { name: 'Save' }).click(); assert.equal(await sheet(doc).count(), 1);
  await sheet(doc).getByRole('button', { name: 'Artemether' }).click(); await sheet(doc).getByRole('button', { name: '4 tablets' }).click(); await sheet(doc).getByRole('button', { name: '2 times a day' }).click(); await sheet(doc).getByLabel('For how many days').fill('3');
  await sheet(doc).getByRole('button', { name: 'Save' }).click(); await doc.locator('.rec', { hasText: 'Artemether' }).waitFor();
  await shot(doc, 'desk-visit', true); await synced(doc);
  await doc.getByRole('button', { name: 'Changes' }).last().click(); await sheet(doc).getByText('Comfort Flomo').first().waitFor(); await doc.keyboard.press('Escape');
  await doc.locator('.who a').click(); await shot(doc, 'desk-patient', true); await doc.getByRole('link', { name: 'Patient summary' }).click(); await shot(doc, 'desk-summary', true);
  await doc.goto(`${base}/#/reports`); await doc.getByText('Malaria, uncomplicated').waitFor(); await shot(doc, 'desk-report', true);
  step('lab result, diagnosis, allergy warning, prescription, summary and report');

  const ph = (await person('pharmacy', PHONE)).page; await synced(ph);
  await ph.locator('.person', { hasText: 'Kebbeh' }).getByRole('button', { name: 'Give' }).click(); await shot(ph, 'phone-give');
  await sheet(ph).getByRole('button', { name: 'Save' }).click(); await synced(ph); step('pharmacy gave the medicine');

  const child = [...ctx.db.all("SELECT patient_id p FROM records WHERE type='vaccination' LIMIT 1")][0].p;
  await n.goto(`${base}/#/patient/${child}/vaccination`); await n.locator('.vacgrid').waitFor(); await shot(n, 'phone-vaccines', true);
  await n.goto(`${base}/#/reports`); await n.getByText('Diagnoses').first().waitFor(); await shot(n, 'phone-report', true);

  }
  if (part === 'admin') {
  const n = (await person('nurse', PHONE)).page; await synced(n);
  // ---- Administrator
  const ow = await person('owner'); const o = ow.page; await shot(o, 'desk-staff');
  assert.equal(await o.getByRole('link', { name: 'Patients' }).count(), 0);
  await o.getByRole('button', { name: 'Add staff' }).click(); await sheet(o).getByLabel('Full name').fill('Yassah Paye'); await sheet(o).getByLabel('Username').fill('ypaye'); await sheet(o).getByText('Sees test orders and enters results.').click();
  await shot(o, 'desk-addstaff'); await sheet(o).getByRole('button', { name: 'Save' }).click(); const temp = await o.locator('.bigcode').textContent(); await sheet(o).getByRole('button', { name: 'Done' }).click();
  const nc = await browser.newContext(PHONE); const np = await nc.newPage(); await np.goto(base);
  await np.getByLabel('Username').fill('ypaye'); await np.getByLabel('Password').fill(temp); await np.getByRole('button', { name: 'Sign in' }).click();
  await np.getByLabel('Password you have now').fill(temp); await shot(np, 'phone-change'); await np.getByLabel('New password', { exact: true }).fill('mango boat lamp'); await np.getByLabel('New password again').fill('mango boat lamp'); await np.getByRole('button', { name: 'Change password' }).click();
  await np.locator('.shell').waitFor(); step('new staff member signed in and chose a password');
  await o.goto(`${base}/#/audit`); await o.getByRole('button', { name: 'Check the log' }).click(); await o.getByText('The log is complete').waitFor(); await shot(o, 'desk-audit');
  await o.goto(`${base}/#/backup`); await o.getByRole('button', { name: 'Set passphrase' }).click(); await sheet(o).getByLabel('Recovery passphrase').fill('rice farm by the old bridge'); await sheet(o).getByRole('button', { name: 'Save' }).click();
  await o.getByRole('button', { name: 'Back up now' }).click(); await o.getByText('Backups are up to date').waitFor(); await shot(o, 'desk-backup', true);
  const [dl] = await Promise.all([o.waitForEvent('download'), o.getByRole('button', { name: 'Download' }).click()]); const file = join(dir, 'usb.dhrbackup'); await dl.saveAs(file);
  await o.locator('#bkfile').setInputFiles(file); await o.locator('#bkpass').fill('rice farm by the old bridge');
  await o.getByRole('button', { name: 'Restore' }).click(); await sheet(o).getByRole('button', { name: 'Restore' }).click(); await o.getByLabel('Username').waitFor({ timeout: 20000 });
  step('backup downloaded and restored');

  // Everyone was signed out; the nurse keeps working and signs in again without losing the page.
  await n.evaluate(() => dispatchEvent(new Event('online'))); await n.getByRole('button', { name: 'Sign in again' }).click(); await sheet(n).getByLabel('Password').fill(DEMO_PASSWORD); await sheet(n).getByRole('button', { name: 'Sign in again' }).click(); await synced(n);
  step('nurse signed in again after the restore');

  // ---- A lost phone
  await signIn(o, 'owner'); await o.goto(`${base}/#/devices`); await shot(o, 'desk-devices');
  await o.locator('.rec', { hasText: 'Comfort Flomo' }).first().getByRole('button', { name: 'Block device' }).click(); await sheet(o).getByRole('button', { name: 'Block device' }).click(); await o.getByText('Blocked').waitFor();
  await n.evaluate(() => dispatchEvent(new Event('online'))); await n.getByLabel('Username').waitFor();
  assert.ok(!(await n.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).some((x) => x.startsWith('dhr-u')));
  await shot(n, 'phone-signin'); step('blocked phone was signed out and erased');

  }
  if (part === 'edge') {
  const [a, b] = await Promise.all([person('nurse', PHONE), person('oic', PHONE)]); await Promise.all([synced(a.page), synced(b.page)]);
  const id = ctx.db.get("SELECT patient_id p FROM records WHERE type='prescription' ORDER BY seq LIMIT 1").p;
  for (const x of [a, b]) await x.page.evaluate(() => navigator.serviceWorker.ready);
  // Two phones with no connection change the same phone number.
  await Promise.all([a.c.setOffline(true), b.c.setOffline(true)]);
  for (const [x, phone] of [[a, '0770000001'], [b, '0880000002']]) {
    await x.page.goto(`${base}/#/patient/${id}/patient`); await x.page.getByRole('button', { name: 'Edit details' }).click();
    await sheet(x.page).getByRole('textbox', { name: 'Phone optional', exact: true }).fill(phone); await sheet(x.page).getByRole('button', { name: 'Save' }).click();
    await x.page.locator('.syncstate', { hasText: '1 waiting to send' }).waitFor();
  }
  const back = async (x) => { await x.c.setOffline(false); await x.page.evaluate(() => dispatchEvent(new Event('online'))); };
  await back(a); await synced(a.page); await back(b); await b.page.getByText('Two devices recorded different answers').waitFor(); await shot(b.page, 'phone-clash');
  await b.page.getByRole('button', { name: /Use “0770000001”/ }).click(); await b.page.getByText('Two devices recorded').waitFor({ state: 'detached' }); await synced(b.page);
  await b.page.getByRole('link', { name: '0770000001' }).waitFor(); step('two phones disagreed; staff chose the right answer');

  // A medicine is given twice by mistake: once here offline, once by someone else.
  const rx = ctx.db.get("SELECT * FROM records WHERE type='prescription' AND day=(SELECT max(day) FROM records WHERE type='prescription') ORDER BY seq DESC LIMIT 1");
  await b.c.setOffline(true); await b.page.goto(`${base}/#/today`); const give = b.page.locator('.panel', { hasText: 'Medicines to give' }).getByRole('button', { name: 'Give' }).first();
  await give.click(); const who = await sheet(b.page).locator('.intro').textContent(); await sheet(b.page).getByRole('button', { name: 'Save' }).click(); await b.page.locator('.syncstate', { hasText: 'waiting' }).waitFor();
  const other = await person('pharmacy'); await synced(other.page); await other.page.locator('.person', { hasText: who.split(', ').at(-1) }).getByRole('button', { name: 'Give' }).click(); await sheet(other.page).getByRole('button', { name: 'Save' }).click(); await synced(other.page);
  await back(b); await b.page.locator('.syncstate', { hasText: '1 needs attention' }).click(); await b.page.getByText('already given by someone else').waitFor(); await shot(b.page, 'phone-problem'); assert.ok(rx);
  await b.page.getByRole('button', { name: 'Remove' }).click(); await sheet(b.page).getByRole('button', { name: 'Remove' }).click(); await synced(b.page); step('giving a medicine twice was caught and explained');

  // Locking hides everything; the wrong password does not open the offline copy.
  await a.c.setOffline(true); await a.page.getByRole('button', { name: 'Lock' }).click(); await a.page.getByLabel('Password').fill('not the password'); await a.page.getByRole('button', { name: 'Sign in' }).click(); await a.page.getByText('Wrong username or password').waitFor();
  await signIn(a.page, 'nurse'); await a.page.goto(`${base}/#/reports`); await a.page.getByText('Not the final report').waitFor(); await shot(a.page, 'phone-offline-report'); step('lock, wrong password, offline sign in, offline report');
  // Turned off by the owner: the copy on the phone is erased at the next contact.
  ctx.db.run("UPDATE users SET active=0 WHERE username='nurse'"); ctx.db.run('DELETE FROM sessions'); await back(a); await a.page.getByLabel('Username').waitFor(); assert.ok(!(await a.page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).some((x) => x.startsWith('dhr-u'))); step('turned-off account erased from the phone');
  }
  if (part === 'setup') {
  const c = await browser.newContext(PHONE); const p = await c.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(base);
  await p.getByLabel('Setup code').fill('wrong'); await shot(p, 'phone-setup', true); await p.getByLabel('Name', { exact: true }).fill('Ganta Clinic'); await p.getByLabel('Short code').fill('gnt'); await p.getByLabel('County').selectOption('Nimba'); await p.getByLabel('Full name').fill('Test Owner'); await p.getByLabel('Username').fill('towner');
  await p.getByLabel('Password', { exact: true }).fill('mango boat lamp'); await p.getByLabel('New password again').fill('mango boat lamp'); await p.getByRole('button', { name: 'Finish set up' }).click(); await p.getByText('The setup code is not right').waitFor();
  await p.getByLabel('Setup code').fill(setupCode); await p.getByRole('button', { name: 'Finish set up' }).click(); await p.getByRole('heading', { name: 'Staff' }).waitFor(); await p.getByText('Ganta Clinic').first().waitFor(); step('first-time setup');
  }

  assert.deepEqual(errors, []);
  console.log(`\nBrowser checks passed: ${part}. Screenshots are in test/output.`);
} catch (e) {
  console.error(String(e.stack).slice(0, 1500), errors); process.exitCode = 1;
  let i = 0; for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: `${out}/failed-${part}-${i++}.png` }).catch(() => {});
} finally { await browser.close(); server.closeAllConnections(); server.close(); ctx.db.close(); rmSync(dir, { recursive: true, force: true }); }
