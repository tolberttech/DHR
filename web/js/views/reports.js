import { h } from '../dom.js';
import { fmtMonth, has, t } from '../i18n.js';
import { alertBox, btn, empty, pageHead, section, table, tag, toast } from '../ui.js';
import * as store from '../store.js';
import { buildReport, monthRange } from '../../shared/report.js';
import { VACCINES, byCode } from '../../shared/catalog.js';

export async function download(path, name) {
  const blob = await store.api(path, { as: 'blob', timeout: 600000 });
  const url = URL.createObjectURL(blob); const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export function reportsPage(monthArg) {
  let month = /^\d{4}-\d\d$/.test(monthArg ?? '') ? monthArg : store.today().slice(0, 7);
  const body = h('div.stack'); const { user } = store.state;
  const months = []; for (let i = 0, [y, m] = store.today().split('-').map(Number); i < 24; i++) { months.push(`${y}-${String(m).padStart(2, '0')}`); if (!--m) { m = 12; y--; } }
  const pick = h('select', { 'aria-label': t('report.month'), onchange: () => { month = pick.value; load(); } }, months.map((m) => h('option', { value: m }, fmtMonth(m)))); pick.value = month;
  const el = h('div', pageHead(t('nav.reports'), { sub: user.facility.name, actions: [pick, btn(t('print'), () => print(), { ic: 'print' }), btn(t('report.csv'), () => download(`report.csv?month=${month}`, `report-${user.facility.code}-${month}.csv`).catch((e) => toast(e.status === 0 ? t('needs.connection') : t('err.unknown'), 'bad')), { ic: 'save' })] }), h('p.printonly', h('strong', user.facility.name)), body);
  const cols = [t('report.total'), t('report.u5f'), t('report.u5m'), t('report.o5f'), t('report.o5m')]; // total first: visible on a phone
  const cells = (c) => [h('strong', String(c.total)), c.u5F, c.u5M, c.o5F, c.o5M];
  const lbl = (p, k) => (has(`${p}.${k}`) ? t(`${p}.${k}`) : k);
  const paint = (r, note) => {
    body.replaceChildren(note ?? '', h('dl.keyline', [[t('report.visits'), r.visits.total], [t('report.new'), r.registered], [t('report.malaria'), t('report.of', { a: r.malaria.positive, b: r.malaria.tested })], [t('report.dispensed'), t('report.of', { a: r.prescriptions.dispensed, b: r.prescriptions.written })], [t('report.kept'), t('report.of', { a: r.followups.done, b: r.followups.due })]].map(([k, v]) => h('div', h('dt', k), h('dd', String(v))))),
      section(t('report.dx'), null, r.diagnoses.length ? table([t('f.diagnosis'), ...cols], r.diagnoses.map((d) => [[d.name, ' ', d.notify && tag('bad', t('dx.notifytag'))], ...cells(d)]), 'nums') : empty(t('report.none'))),
      section(t('report.visits'), null, table([t('f.kind'), ...cols], [...Object.entries(r.kinds).map(([k, c]) => [lbl('kind', k), ...cells(c)]), [h('strong', t('report.all')), ...cells(r.visits)]], 'nums')),
      section(t('report.outcomes'), null, Object.keys(r.outcomes).length ? table([t('f.outcome'), ...cols], Object.entries(r.outcomes).map(([k, c]) => [lbl('outcome', k), ...cells(c)]), 'nums') : empty(t('report.none'))),
      section(t('tab.vaccines'), null, Object.keys(r.vaccines).length ? table([t('f.vaccine'), ...cols], Object.entries(r.vaccines).map(([k, c]) => { const [code, dose] = k.split(' '); return [`${byCode(VACCINES, code)?.name ?? code} ${dose}`, ...cells(c)]; }), 'nums') : empty(t('report.none'))),
      section(t('tab.lab'), null, r.labs.length ? table([t('lab.test'), t('report.ordered'), t('report.done'), t('report.positive')], r.labs.map((l) => [l.name, l.ordered, l.done, l.positive]), 'nums') : empty(t('report.none'))));
  };
  async function load() {
    const want = month; body.replaceChildren(empty(t('loading')));
    try {
      const r = await store.api(`report?month=${want}`); await store.remember(`report-${want}`, r);
      if (want === month) paint(r);
    } catch (e) {
      if (want !== month || !store.state.user) return;
      if (e.status !== 0) { if (e.status === 401) { store.syncNow(); } body.replaceChildren(empty(t(e.status === 401 ? 'auth.again' : 'err.unknown'))); return; }
      // No connection: count what is on this device, or show the last copy seen.
      if (store.reads('visit')) {
        const { from, to } = monthRange(want); const docs = []; const patients = new Map(store.all('patient').map((p) => [p.id, p.d]));
        for (const type of ['visit', 'diagnosis', 'vaccination', 'lab', 'prescription', 'followup']) for (const x of store.all(type)) docs.push({ type, patientId: x.p, day: x.day, d: x.d });
        paint(buildReport({ month: want, docs, patients, registered: store.all('patient').filter((p) => p.day >= from && p.day <= to).length }), alertBox('warn', t('report.offline'), t('report.offlinetext')));
        return;
      }
      const old = await store.recall(`report-${want}`);
      if (old) paint(old, alertBox('warn', t('report.offline'), t('report.oldcopy'))); else body.replaceChildren(empty(t('needs.connection')));
    }
  }
  load();
  return { el };
}
