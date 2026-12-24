import { add, h, icon } from './dom.js';
import { fmtDay, has, t } from './i18n.js';
import { RuleError } from '../shared/schema.js';
import { ageParts } from '../shared/util.js';
import * as store from './store.js';

export const fullName = (p) => [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' ');
export function ageText(p, on = store.today()) {
  const a = ageParts(p.dob, on);
  const s = a.days < 60 ? t('age.days', { n: a.days }) : a.years < 2 ? t('age.months', { n: a.months }) : t('age.years', { n: a.years });
  return p.dobEstimated ? t('age.about', { age: s }) : s;
}
export const tag = (tone, ...kids) => h(`span.tag.${tone}`, ...kids);
export const btn = (label, onclick, { kind = '', ic, ...rest } = {}) => h(`button.btn${kind ? `.${kind}` : ''}`, { type: 'button', onclick, ...rest }, ic && icon(ic), h('span', label));
export const link = (label, href, { kind = '', ic } = {}) => h(`a.btn${kind ? `.${kind}` : ''}`, { href }, ic && icon(ic), h('span', label));
export const empty = (text, ...more) => h('div.empty', h('p', text), ...more);
export const section = (title, action, ...body) => h('section.panel', h('header', h('h2', title), action), ...body);
export const pageHead = (title, { back, actions, sub } = {}) => h('div.pagehead', back && h('a.back', { href: back, 'aria-label': t('back') }, icon('back')), h('div', h('h1', { tabindex: '-1' }, title), sub && h('p', sub)), actions && h('div.actions', actions));

export function toast(text, tone = 'good', action) {
  const el = h(`div.toast.${tone}`, icon(tone === 'bad' ? 'alert' : 'check'), h('span', text), action && btn(action.label, () => { el.remove(); action.run(); }, { kind: 'small' }));
  const box = document.getElementById('toasts');
  box.querySelectorAll('.brief').forEach((x) => x.remove()); // one message at a time
  if (!action) el.classList.add('brief');
  box.append(el);
  if (!action) setTimeout(() => el.remove(), tone === 'bad' ? 8000 : 4000);
}
export function errorText(e) {
  const code = e?.code ?? 'unknown';
  if (e instanceof RuleError && e.field) {
    const label = has(`f.${e.field}`) ? t(`f.${e.field}`) : e.field;
    if (['required', 'invalid', 'not_allowed', 'fixed'].includes(code)) return t(`err.field.${code}`, { field: label });
  }
  if (e?.name === 'QuotaExceededError' || e?.message === 'storage_full') return t('err.storage');
  return has(`err.${code}`) ? t(`err.${code}`, e.extra) : t('err.unknown');
}

let nextId = 0;
/** Open a sheet over the page. Returns { close }. */
export function sheet(title, body, { onclose, wide } = {}) {
  const from = document.activeElement;
  const id = `sheet${nextId++}`;
  const d = h(`dialog.sheet${wide ? '.wide' : ''}`, { 'aria-labelledby': id },
    h('header', h('h2', { id }, title), h('button.close', { type: 'button', 'aria-label': t('close'), onclick: () => d.close() }, '×')), body);
  d.addEventListener('close', () => { d.remove(); onclose?.(); if (from?.isConnected) from.focus(); });
  document.body.append(d); d.showModal();
  return { close: () => d.close(), el: d };
}
export const closeSheets = () => document.querySelectorAll('dialog').forEach((d) => d.close());

export function confirm(title, text, yes, run, { danger = true } = {}) {
  const err = h('p.formerr', { role: 'alert', hidden: true });
  const go = btn(yes, async () => {
    go.disabled = true;
    try { await run(); s.close(); } catch (e) { err.hidden = false; err.textContent = errorText(e); go.disabled = false; }
  }, { kind: danger ? 'danger' : 'primary' });
  const s = sheet(title, h('div.formbody', h('p', text), err, h('footer', btn(t('cancel'), () => s.close()), go)));
}

/* One form engine for the whole system.
   field: { name, type, label, hint, unit, options:[[value,label]], quick:[..], suggest:[..], required, when(values), min, max, half }
   Drafts are saved (encrypted) while typing when `draft` is set. */
export async function form({ title, fields, value = {}, draft, submit = t('save'), onsubmit, notes, wide, intro, inline, danger }) {
  const saved = draft ? await store.loadDraft(draft) : null;
  const v = { ...value, ...saved };
  const rows = new Map(); let saveTimer;
  const err = h('p.formerr', { role: 'alert', hidden: true });
  const noteBox = h('div.notes', { 'aria-live': 'polite' });
  const go = h(`button.btn.${danger ? 'danger' : 'primary'}`, { type: 'submit' }, h('span', submit));

  const changed = () => {
    for (const f of fields) if (f.when) rows.get(f.name).hidden = !f.when(v);
    if (notes) { const n = notes(v); noteBox.replaceChildren(...[n].flat().filter(Boolean)); }
  };
  const set = (name, val) => {
    v[name] = val; changed();
    rows.get(name)?.classList.remove('bad'); err.hidden = true;
    if (draft) { clearTimeout(saveTimer); saveTimer = setTimeout(() => store.saveDraft(draft, v), 400); }
  };
  const control = (f, id) => {
    const cur = v[f.name];
    const common = { id, name: f.name, 'aria-describedby': f.hint ? `${id}h` : null };
    if (f.type === 'choice') {
      return h('div.choices', { role: 'radiogroup', 'aria-label': f.label }, f.options.map(([val, label]) => h('label.choice',
        h('input', { type: 'radio', name: `${id}r`, checked: cur === val, onchange: () => set(f.name, val) }), h('span', label))));
    }
    if (f.type === 'checks') {
      const has = new Set(cur ?? []);
      return h('div.checks', { role: 'group', 'aria-label': f.label }, f.options.map(([val, label, hint]) => h('label.check',
        h('input', { type: 'checkbox', checked: has.has(val), onchange: (e) => { if (e.target.checked) has.add(val); else has.delete(val); set(f.name, [...has]); } }), h('span', label, hint && h('small', hint)))));
    }
    if (f.type === 'tick') return h('label.check', h('input', { ...common, type: 'checkbox', checked: !!cur, onchange: (e) => set(f.name, e.target.checked) }), h('span', f.label));
    if (f.type === 'select') {
      const s = h('select', { ...common, onchange: (e) => set(f.name, e.target.value) }, h('option', { value: '' }, t('choose')), f.options.map(([val, label]) => h('option', { value: val }, label)));
      s.value = cur ?? ''; return s;
    }
    if (f.type === 'textarea') return h('textarea', { ...common, rows: f.rows ?? 3, maxlength: f.max, value: cur ?? '', oninput: (e) => set(f.name, e.target.value) });
    const input = h('input', { ...common, type: { number: 'text', suggest: 'text' }[f.type] ?? f.type ?? 'text', value: cur ?? '', maxlength: f.type === 'number' ? 8 : f.max ?? 200,
      inputmode: f.type === 'number' ? 'decimal' : f.type === 'tel' ? 'tel' : null, autocomplete: f.autocomplete ?? 'off', autocapitalize: f.caps ?? null, spellcheck: f.type === 'suggest' ? 'false' : null,
      list: f.suggest ? `${id}l` : null, oninput: (e) => set(f.name, e.target.value) });
    const parts = [f.unit ? h('div.unit', input, h('span', f.unit)) : input];
    if (f.suggest) parts.push(h('datalist', { id: `${id}l` }, f.suggest.map((x) => h('option', { value: x }))));
    if (f.quick) parts.unshift(h('div.quick', f.quick.map((x) => h('button', { type: 'button', onclick: () => { input.value = x; set(f.name, x); } }, x))));
    return parts;
  };
  const body = h('div.fields', fields.map((f) => {
    if (f.type === 'heading') { const el = h('h3', f.label); rows.set(f.name, el); return el; }
    const id = `f${nextId++}`;
    const group = ['choice', 'checks'].includes(f.type);
    const row = h(`div.field${f.half ? '.half' : ''}`, f.type !== 'tick' && h(group ? 'span.label' : 'label.label', group ? {} : { for: id }, f.label, !f.required && !f.quiet && [' ', h('small', t('optional'))]),
      f.hint && h('small.hint', { id: `${id}h` }, f.hint), control(f, id), h('p.fielderr', { hidden: true }));
    rows.set(f.name, row); return row;
  }));
  const fail = (name, text) => {
    const row = rows.get(name);
    if (!row || row.hidden) { err.hidden = false; err.textContent = text; err.scrollIntoView({ block: 'nearest' }); return; }
    row.classList.add('bad'); const p = row.querySelector('.fielderr'); p.hidden = false; p.textContent = text;
    row.scrollIntoView({ block: 'center' }); row.querySelector('input,select,textarea')?.focus();
  };
  const el = h('form.formbody', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    el.querySelectorAll('.fielderr').forEach((x) => { x.hidden = true; }); el.querySelectorAll('.bad').forEach((x) => x.classList.remove('bad')); err.hidden = true;
    const out = {};
    for (const f of fields) {
      if (f.type === 'heading') continue;
      if (f.when && !f.when(v)) { out[f.name] = null; continue; }
      let x = v[f.name]; if (typeof x === 'string' && f.type !== 'password') x = x.trim();
      if (x === '' || x === undefined || x === null || (Array.isArray(x) && !x.length)) {
        if (f.required) return fail(f.name, t(f.type === 'choice' || f.type === 'select' || f.type === 'checks' ? 'err.choose' : 'err.fill', { field: f.label }));
        out[f.name] = null; continue;
      }
      if (f.type === 'number') {
        x = Number(String(x).replace(',', '.'));
        if (Number.isNaN(x) || x < f.min || x > f.max) return fail(f.name, t('err.range', { field: f.label, min: f.min, max: f.max }));
      }
      out[f.name] = x;
    }
    go.disabled = true;
    try {
      clearTimeout(saveTimer);
      const keepOpen = await onsubmit(out);
      if (draft) await store.clearDraft(draft);
      if (!keepOpen) s?.close();
    } catch (ex) {
      if (!(ex instanceof RuleError || ex instanceof store.ApiError)) console.error(ex);
      fail(ex.field, errorText(ex));
    } finally { go.disabled = false; }
  } }, intro && (intro instanceof Node ? intro : h('p.intro', intro)), saved && h('p.draftnote', t('draft.restored'), ' ', h('button.textbtn', { type: 'button', onclick: async () => { await store.clearDraft(draft); s?.close(); form({ title, fields, value, draft, submit, onsubmit, notes, wide, intro, danger }); } }, t('draft.discard'))),
  body, noteBox, err, h('footer', !inline && btn(t('cancel'), async () => { clearTimeout(saveTimer); if (draft) await store.clearDraft(draft); s.close(); }), go));
  changed();
  let s;
  if (inline) return el;
  s = sheet(title, el, { wide });
  return s;
}
export const alertBox = (tone, title, ...body) => h(`div.alert.${tone}`, icon(tone === 'good' ? 'check' : 'alert'), h('div', title && h('strong', title), add(h('div'), body)));
export const table = (head, rows, cls = '') => h('div.scroll', h(`table${cls ? `.${cls}` : ''}`, h('thead', h('tr', head.map((x) => h('th', { scope: 'col' }, x)))), h('tbody', rows.map((r) => h('tr', r.map((c, i) => h('td', { 'data-label': typeof head[i] === 'string' ? head[i] : '' }, c)))))));
export const dl = (pairs) => h('dl.facts', pairs.filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false).map(([k, v]) => h('div', h('dt', k), h('dd', v))));
export { fmtDay };
