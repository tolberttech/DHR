import { h } from '../dom.js';
import { fmtDateTime, t } from '../i18n.js';
import { btn, empty, section, tag } from '../ui.js';
import * as store from '../store.js';
import { canCreate } from '../../shared/schema.js';
import { addDiagnosis, addFollowup, addPrescription, editNotes, editVitals, finishVisit, orderLab, showHistory, voidRecord } from './forms.js';
import { clashes, dxRow, fuRow, identity, labRow, missing, rxRow } from './parts.js';
import { vitals } from './patient.js';

export function visitPage(id) {
  if (!store.get(id) && store.state.loaded) return missing();
  const el = h('div'); let logged = false;
  const update = () => {
    const r = store.get(id); const p = r && store.get(r.p);
    if (!p) { el.replaceChildren(empty(t('sync.first'))); return; }
    if (!logged) { logged = true; store.openChart(r.p); }
    const { user } = store.state; const v = r.d; const live = !v.voided; const can = (x) => live && canCreate(user, x);
    const list = (type, row, none) => { const rows = store.ofPatient(r.p, type).filter((x) => x.d.visitId === id).sort((a, b) => (a.ca < b.ca ? -1 : 1)); return rows.length ? h('ul.recs', rows.map(row)) : h('p.quiet', none); };
    const addBtn = (text, run) => btn(text, run, { kind: 'small', ic: 'plus' });
    el.replaceChildren(identity(p, { linked: true }),
      h('div.visithead', h('div', h('h2', `${t(`kind.${v.kind}`)}`), h('p', `${fmtDateTime(v.at)}, ${r.cb}`)), !live ? tag('plain', `${t('void.done')}: ${v.voidReason}`) : v.status === 'open' ? tag('warn', t('visit.open')) : tag('good', `${t(`outcome.${v.outcome}`)}${v.referredTo ? `: ${v.referredTo}` : ''}`)),
      clashes(r) ?? '', r.waiting ? h('p.small.wait', t('sync.notsent')) : '',
      h('div.visitgrid',
        section(t('visit.vitals'), can('visit') && btn(t('edit'), () => editVitals(r), { kind: 'small', ic: 'edit' }), v.complaint && h('p.complaint', v.complaint), v.pregnant && tag('info', t('f.pregnant')), vitals(r) ?? h('p.quiet', t('visit.novitals'))),
        section(t('f.notes'), can('visit') && btn(v.notes ? t('edit') : t('write'), () => editNotes(r), { kind: 'small', ic: 'edit' }), v.notes ? h('p.pre', v.notes) : h('p.quiet', t('notes.none'))),
        section(t('tab.lab'), can('lab') && addBtn(t('lab.order'), () => orderLab(r.p, id)), list('lab', labRow, t('lab.nonevisit'))),
        section(t('tab.dx'), can('diagnosis') && addBtn(t('dx.add'), () => addDiagnosis(r.p, id)), list('diagnosis', dxRow, t('dx.none'))),
        section(t('tab.medicines'), can('prescription') && addBtn(t('rx.add'), () => addPrescription(r.p, id)), list('prescription', rxRow, t('rx.nonevisit'))),
        section(t('tab.followups'), can('followup') && addBtn(t('fu.add'), () => addFollowup(r.p, id)), list('followup', fuRow, t('fu.nonevisit')))),
      h('div.finish', can('visit') && (v.status === 'open' ? btn(t('visit.finish'), () => finishVisit(r), { kind: 'primary', ic: 'check' }) : btn(t('visit.reopen'), () => store.save([{ t: 'visit', id, p: r.p, d: { status: 'open' } }]))),
        h('button.textbtn', { type: 'button', onclick: () => showHistory(r) }, t('history')), can('visit') && h('button.textbtn', { type: 'button', onclick: () => voidRecord(r) }, t('void'))));
  };
  return { el, update };
}
