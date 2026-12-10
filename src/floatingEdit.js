// src/floatingEdit.js - Floating edit button (options A/B/C) + quick-edit panel.
//
// - Option A: round ✏️ button fixed in the editor (Step 2 + Step 3 edit tab),
//   opens a small actions menu (add question/section, jump, bulk convert,
//   sync, go to preview). It also fills the two gaps the editor had: no
//   add-question and no add-section without going back to Step 1.
// - Option B: "edit on the page" in the Step 3 sheet preview — an ✏️ button
//   on each sheet's toolbar toggles edit mode; clicking a question jumps to
//   its card, clicking a page text (cover title / header / footer / section
//   title) opens the quick-edit panel on that field.
// - Option C: quick-edit slide-in panel with everything editable grouped
//   (questions, sections, page texts) + search; clicking an item scrolls to
//   its card and highlights it.
//
// Navigation between the editor and the preview is decoupled with
// CustomEvents on document ('fab:goto-preview', 'fab:jump-to-question',
// 'fab:jump-to-section', 'fab:settings-changed') so this module never
// imports main.js (which would be circular: main.js imports this module).

import { state, saveSettings } from './state.js';
import { generateQuestionId } from './essay/model.js';
import { esc } from './paper.js';

const HIGHLIGHT_MS = 2200;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function flashElement(el) {
  if (!el) return;
  el.classList.add('fab-highlight');
  if (el._fabTimer) clearTimeout(el._fabTimer);
  el._fabTimer = setTimeout(() => el.classList.remove('fab-highlight'), HIGHLIGHT_MS);
}

function attrId(id) {
  const s = String(id || '');
  if (/^[\w-]+$/.test(s)) return s;
  if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(s);
  return s.replace(/["\\]/g, '');
}

/** The editor container that is currently visible (Step 2 host or Step 3 view). */
function editorRoot() {
  if (typeof document === 'undefined') return null;
  const s2 = document.getElementById('step2');
  const s3 = document.getElementById('step3');
  if (s2 && !s2.hidden) return document.getElementById('editorHost');
  if (s3 && !s3.hidden && state.view === 'edit') return document.getElementById('view');
  return null;
}

async function toast(msg) {
  try {
    const { showToast } = await import('./export.js');
    showToast(msg);
  } catch (e) { /* toast is best-effort */ }
}

// ---------------------------------------------------------------------------
// Add question / add section (Option A gaps)
// ---------------------------------------------------------------------------

/**
 * A blank MCQ question. Options are prefilled with placeholders (not empty):
 * an all-empty question would not survive the text round-trip — the parser
 * drops questions with fewer than 2 options — so placeholders keep the new
 * question alive until the user types the real options. It is flagged
 * "no answer" until an answer is picked.
 */
export function createBlankQuestion(num) {
  return {
    id: generateQuestionId(),
    num: num || 1,
    stem: '',
    opts: ['خيار 1', 'خيار 2', 'خيار 3', 'خيار 4'],
    ans: null,
    expl: '',
    type: 'mcq',
    parts: [],
    answer: ''
  };
}

/** Appends a blank question to section `sIdx` (last section by default). */
export function addQuestionToSection(sIdx) {
  const secs = state.data.sections;
  let s = (sIdx == null ? secs.length - 1 : sIdx);
  if (s < 0 || !secs[s]) {
    secs.push({ name: 'مادة جديدة', qs: [] });
    s = secs.length - 1;
  }
  const q = createBlankQuestion(secs[s].qs.length + 1);
  secs[s].qs.push(q);
  return { s, q: secs[s].qs.length - 1, id: q.id };
}

/** Adds a new section with one blank question. */
export function addSection() {
  const secs = state.data.sections;
  secs.push({ name: 'مادة جديدة', qs: [] });
  const s = secs.length - 1;
  const q = createBlankQuestion(1);
  secs[s].qs.push(q);
  return { s, q: 0, id: q.id };
}

// ---------------------------------------------------------------------------
// Jump to a card / section (used by A, B and C)
// ---------------------------------------------------------------------------

/**
 * Scrolls to a question card and highlights it. `root` defaults to the
 * currently visible editor container; pass the editor host explicitly when
 * the caller knows it (FAB actions). Falls back to section/question indices
 * when the question has no id. Returns true when the card was found.
 */
export function jumpToQuestion(qid, root = null, opts = {}) {
  const scope = root || editorRoot();
  if (!scope) return false;
  let card = null;
  if (qid) card = scope.querySelector(`.ecard[data-qid="${attrId(qid)}"]`);
  if (!card && opts.s != null && opts.q != null) {
    const anchor = scope.querySelector(`[data-s="${opts.s}"][data-q="${opts.q}"]`);
    if (anchor) card = anchor.closest('.ecard');
  }
  if (!card) return false;
  if (card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  flashElement(card);
  if (opts.focusStem) {
    const stem = card.querySelector('.ecard-stem');
    if (stem) stem.focus({ preventScroll: true });
  }
  return true;
}

/** Scrolls to a section card and highlights it; optionally focuses its name. */
export function jumpToSection(sIdx, root = null, opts = {}) {
  const scope = root || editorRoot();
  if (!scope || sIdx == null) return false;
  const input = scope.querySelector(`.sec-name-input[data-s="${sIdx}"]`);
  if (!input) return false;
  const card = input.closest('.edit-sec-card') || input;
  if (card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  flashElement(card);
  if (opts.focusName) {
    input.focus({ preventScroll: true });
    if (input.select) input.select();
  }
  return true;
}

// ---------------------------------------------------------------------------
// Option A — floating actions menu in the editor
// ---------------------------------------------------------------------------

export function renderFabHTML() {
  return `
  <div class="fab-edit-wrap">
    <div class="fab-menu" hidden>
      <button type="button" class="fab-menu-item" data-fab-act="addq">➕ إضافة سؤال</button>
      <button type="button" class="fab-menu-item" data-fab-act="addsec">📁 إضافة مادة</button>
      <button type="button" class="fab-menu-item" data-fab-act="jump">🔍 قفز لسؤال / مادة</button>
      <button type="button" class="fab-menu-item" data-fab-act="mcq">كله اختيار من متعدد</button>
      <button type="button" class="fab-menu-item" data-fab-act="essay">كله مقالي</button>
      <button type="button" class="fab-menu-item" data-fab-act="sync">💾 حدّث النص من التعديلات</button>
      <button type="button" class="fab-menu-item" data-fab-act="preview">👁️ روح للمعاينة</button>
    </div>
    <button type="button" class="fab-edit-btn" data-fab-act="toggle" aria-label="تعديل سريع" title="تعديل سريع">✏️</button>
  </div>`;
}

export function closeFabMenus(root = document) {
  // The FAB lives at body level, so a passed editor container no longer
  // contains it — fall back to the document scope in that case.
  const scope = (root && root.querySelector && root.querySelector('.fab-edit-wrap')) ? root : document;
  if (!scope || !scope.querySelectorAll) return;
  scope.querySelectorAll('.fab-menu').forEach(m => { m.hidden = true; });
  scope.querySelectorAll('.fab-edit-wrap.open').forEach(w => {
    w.classList.remove('open');
    const b = w.querySelector('.fab-edit-btn');
    if (b) b.textContent = '✏️';
  });
}

/**
 * Finds the FAB wrap. It lives at body level (see mountFab), so prefer the
 * document-wide lookup; a wrap inside `container` is only a fallback for
 * old markup.
 */
function fabWrap(container) {
  if (typeof document !== 'undefined') {
    const w = document.querySelector('.fab-edit-wrap');
    if (w) return w;
  }
  return container && container.querySelector ? container.querySelector('.fab-edit-wrap') : null;
}

function toggleFabMenu(container) {
  const wrap = fabWrap(container);
  if (!wrap) return false;
  const menu = wrap.querySelector('.fab-menu');
  if (!menu) return false;
  const willOpen = menu.hidden;
  menu.hidden = !willOpen;
  wrap.classList.toggle('open', willOpen);
  const btn = wrap.querySelector('.fab-edit-btn');
  if (btn) btn.textContent = willOpen ? '✕' : '✏️';
  return willOpen;
}

/**
 * Handles one FAB menu action. `ctx` carries the editor container (for the
 * header bulk/sync buttons) and `onUpdate` (re-render after a mutation).
 * Returns true when the action was handled.
 */
export function handleFabAction(act, ctx = {}) {
  const { container, onUpdate } = ctx;
  if (act === 'toggle') {
    toggleFabMenu(container);
    return true;
  }
  closeFabMenus(container || document);
  if (act === 'addq') {
    const { id } = addQuestionToSection();
    if (onUpdate) onUpdate();
    jumpToQuestion(id, container, { focusStem: true });
    return true;
  }
  if (act === 'addsec') {
    const { s } = addSection();
    if (onUpdate) onUpdate();
    jumpToSection(s, container, { focusName: true });
    return true;
  }
  if (act === 'jump') {
    openQuickEditPanel({ focusSearch: true });
    return true;
  }
  if (act === 'mcq' || act === 'essay') {
    const btn = container && container.querySelector(act === 'mcq' ? '#btnBulkToMCQ' : '#btnBulkToEssay');
    if (btn) btn.click();
    else toast('مفيش أسئلة لتعديلها');
    return true;
  }
  if (act === 'sync') {
    const btn = container && container.querySelector('#btnSync');
    if (btn) btn.click();
    else toast('مفيش أسئلة لتعديلها');
    return true;
  }
  if (act === 'preview') {
    document.dispatchEvent(new CustomEvent('fab:goto-preview'));
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Option A — mounting: the FAB lives at body level, not inside the editor.
// ---------------------------------------------------------------------------
// The editor HTML used to be rendered inside `.glass-card` containers whose
// `backdrop-filter` makes them the containing block for fixed-position
// descendants — so a `position: fixed` button inside the editor positioned
// itself against the card and scrolled away with the content instead of
// following the viewport. Mounting the button once as a direct child of
// <body> (no transformed/filtered ancestor above it) restores real
// viewport-fixed behavior in both Step 2 and the Step 3 edit tab.

let fabMounted = false;
let fabUpdateHandler = null;

/**
 * The re-render callback for FAB mutations (add question / add section).
 * Set once by main.js; it re-renders whichever editor is visible.
 */
export function setFabUpdateHandler(fn) {
  fabUpdateHandler = typeof fn === 'function' ? fn : null;
}

/**
 * Mounts the FAB once as a direct child of <body> and wires a single
 * document-level click handler for it. Safe to call repeatedly: a second
 * call reuses the existing wrap (moving it out of the editor if some old
 * markup rendered it there) and never registers a second listener.
 */
export function mountFab() {
  if (typeof document === 'undefined') return null;
  let wrap = document.querySelector('.fab-edit-wrap');
  if (!wrap) {
    const tmp = document.createElement('div');
    tmp.innerHTML = renderFabHTML().trim();
    wrap = tmp.firstElementChild;
    if (!wrap) return null;
    document.body.appendChild(wrap);
  } else if (wrap.parentElement !== document.body) {
    // Defensive: a copy rendered inside the editor (old markup) is moved
    // out so its fixed positioning is relative to the viewport again.
    document.body.appendChild(wrap);
  }
  if (!fabMounted) {
    fabMounted = true;
    document.addEventListener('click', (e) => {
      if (!e.target || !e.target.closest) return;
      const fabBtn = e.target.closest('[data-fab-act]');
      if (fabBtn) {
        handleFabAction(fabBtn.dataset.fabAct, { container: editorRoot(), onUpdate: fabUpdateHandler });
        return;
      }
      // Clicking anywhere outside the button/menu closes an open menu —
      // this also covers clicks inside the editor (the old behavior).
      if (!e.target.closest('.fab-edit-wrap')) closeFabMenus(document);
    });
  }
  return wrap;
}

/**
 * Shows the FAB only while an editor is visible (Step 2, or the Step 3
 * edit tab); hides it on Step 1 and on the Step 3 preview/export views.
 * Call after every step/view change. The `hidden` attribute needs the
 * `.fab-edit-wrap[hidden]` CSS rule — the wrap's own `display: flex`
 * would otherwise override the UA `[hidden]` style.
 */
export function syncFabVisibility() {
  if (typeof document === 'undefined') return;
  const wrap = document.querySelector('.fab-edit-wrap');
  if (!wrap) return;
  wrap.hidden = !editorRoot();
}

// ---------------------------------------------------------------------------
// Option C — quick-edit slide-in panel
// ---------------------------------------------------------------------------

export const PAGE_TEXT_FIELDS = [
  { key: 'title', label: 'عنوان ورقة الأسئلة', type: 'text' },
  { key: 'answersTitle', label: 'عنوان ورقة الإجابات', type: 'text' },
  { key: 'subtitle', label: 'العنوان الفرعي', type: 'text' },
  { key: 'header', label: 'نص الهيدر العلوي', type: 'text' },
  { key: 'footer', label: 'نص الفوتر السفلي', type: 'text' },
  { key: 'by', label: 'سطر الإعداد / الفريق', type: 'text' },
  { key: 'joinText', label: 'نص الانضمام', type: 'text' },
  { key: 'coverDate', label: 'التاريخ / الدفعة', type: 'text' },
  { key: 'coverExamInfo', label: 'معلومات الامتحان', type: 'text' },
  { key: 'wmText', label: 'نص العلامة المائية', type: 'text' },
  { key: 'wmSub', label: 'سطر العلامة المائية', type: 'text' },
  { key: 'wmOp', label: 'شفافية العلامة', type: 'range', min: 0.05, max: 0.5, step: 0.01 },
  { key: 'wmSize', label: 'حجم العلامة', type: 'range', min: 120, max: 600, step: 10 },
  { key: 'wmPos', label: 'مكان العلامة', type: 'select', options: [['center', 'في المنتصف'], ['top', 'فوق'], ['bottom', 'تحت'], ['tile', 'متكررة']] }
];

/** Pure row filter for the panel search + "no answer only" toggle. */
export function qepMatches(haystack, noAns, query, noAnsOnly) {
  if (noAnsOnly && !noAns) return false;
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  return String(haystack || '').toLowerCase().includes(q);
}

export function buildQuickEditPanelHTML() {
  const secs = state.data.sections;
  const S = state.settings;
  let qRows = '';
  secs.forEach((s, si) => {
    const secName = s.name || `مادة #${si + 1}`;
    qRows += `<div class="qep-sec">
      <button type="button" class="qep-srow" data-s="${si}" data-search="${esc(secName.toLowerCase())}">
        <span class="qep-srow-name">📁 ${esc(secName)}</span>
        <span class="qep-srow-count">${(s.qs || []).length} سؤال</span>
      </button>`;
    (s.qs || []).forEach((q, qi) => {
      const isEssay = q.type && q.type !== 'mcq';
      const noAns = !isEssay && q.ans == null;
      const label = q.label || `سؤال ${qi + 1}`;
      const stem = String(q.stem || '').replace(/\s+/g, ' ').trim();
      const snippet = stem.length > 60 ? stem.slice(0, 60) + '…' : stem;
      const hay = `${label} ${stem} ${secName}`.toLowerCase();
      qRows += `<button type="button" class="qep-qrow" data-qid="${esc(q.id || '')}" data-s="${si}" data-q="${qi}" data-noans="${noAns ? '1' : '0'}" data-search="${esc(hay)}">
        <span class="qep-qrow-label">${esc(label)}</span>
        <span class="qep-qrow-stem">${esc(snippet || '(سؤال بلا نص)')}</span>
        ${noAns ? '<span class="qep-qrow-warn">⚠️ بلا إجابة</span>' : ''}
      </button>`;
    });
    qRows += `</div>`;
  });
  if (!secs.length) {
    qRows = `<p class="qep-empty">مفيش أسئلة — الصق الأسئلة في الخطوة الأولى أو ضيف مادة من الزرار العائم.</p>`;
  }

  const pageFields = PAGE_TEXT_FIELDS.map(f => {
    const val = S[f.key];
    if (f.type === 'select') {
      return `<label class="qep-field"><span>${f.label}</span><select data-qep-key="${f.key}">${f.options.map(([v, l]) => `<option value="${v}"${String(val) === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`;
    }
    if (f.type === 'range') {
      const cur = val ?? f.min;
      return `<label class="qep-field"><span>${f.label} (<b class="qep-range-val" data-qep-val="${f.key}">${cur}</b>)</span><input type="range" data-qep-key="${f.key}" min="${f.min}" max="${f.max}" step="${f.step}" value="${cur}"></label>`;
    }
    return `<label class="qep-field"><span>${f.label}</span><input type="text" data-qep-key="${f.key}" value="${esc(val ?? '')}"></label>`;
  }).join('');

  return `
    <section class="qep-group" data-group="questions">
      <h3 class="qep-group-title">❓ الأسئلة والمواد</h3>
      ${qRows}
    </section>
    <section class="qep-group" data-group="page">
      <h3 class="qep-group-title">📄 نصوص الصفحة</h3>
      ${pageFields}
      <p class="qep-note">التعديل هنا بيتحفظ فورًا وبيتحدث في المعاينة.</p>
    </section>`;
}

let panelEl = null;
let panelWired = false;
let settingsTimer = null;

export function closeQuickEditPanel() {
  if (panelEl) panelEl.hidden = true;
  if (typeof document !== 'undefined') document.body.classList.remove('qep-open');
}

function ensurePanel() {
  if (panelEl) return panelEl;
  const overlay = document.createElement('div');
  overlay.className = 'qep-overlay';
  overlay.hidden = true;
  overlay.innerHTML = `
    <aside class="qep-panel" role="dialog" aria-label="تعديل سريع">
      <div class="qep-head">
        <strong>⚡ تعديل سريع</strong>
        <button type="button" class="qep-close" aria-label="إغلاق">✕</button>
      </div>
      <div class="qep-tools">
        <input type="search" class="qep-search" placeholder="ابحث عن سؤال أو مادة..." aria-label="بحث">
        <label class="qep-filter"><input type="checkbox" class="qep-noans-only"> ⚠️ بلا إجابة فقط</label>
      </div>
      <div class="qep-body"></div>
    </aside>`;
  document.body.appendChild(overlay);
  panelEl = overlay;

  if (!panelWired) {
    panelWired = true;
    const applyFilter = () => {
      const query = panelEl.querySelector('.qep-search')?.value || '';
      const noAnsOnly = !!panelEl.querySelector('.qep-noans-only')?.checked;
      panelEl.querySelectorAll('.qep-qrow').forEach(row => {
        row.hidden = !qepMatches(row.dataset.search || '', row.dataset.noans === '1', query, noAnsOnly);
      });
      panelEl.querySelectorAll('.qep-sec').forEach(sec => {
        const anyVisible = [...sec.querySelectorAll('.qep-qrow')].some(r => !r.hidden);
        const srow = sec.querySelector('.qep-srow');
        if (srow) srow.hidden = !anyVisible;
        sec.hidden = !anyVisible;
      });
    };
    panelEl.querySelector('.qep-search')?.addEventListener('input', applyFilter);
    panelEl.querySelector('.qep-noans-only')?.addEventListener('change', applyFilter);

    panelEl.addEventListener('click', (e) => {
      if (e.target === panelEl) { closeQuickEditPanel(); return; }
      if (e.target.closest('.qep-close')) { closeQuickEditPanel(); return; }
      const qrow = e.target.closest('.qep-qrow');
      if (qrow) {
        const qid = qrow.dataset.qid;
        const s = qrow.dataset.s != null ? +qrow.dataset.s : null;
        const q = qrow.dataset.q != null ? +qrow.dataset.q : null;
        closeQuickEditPanel();
        if (qid && jumpToQuestion(qid, null, { s, q })) return;
        if (qid) {
          document.dispatchEvent(new CustomEvent('fab:jump-to-question', { detail: { qid } }));
        } else if (s != null && q != null) {
          if (!jumpToQuestion('', null, { s, q })) {
            document.dispatchEvent(new CustomEvent('fab:jump-to-question', { detail: { qid: '', s, q } }));
          }
        }
        return;
      }
      const srow = e.target.closest('.qep-srow');
      if (srow) {
        const s = +srow.dataset.s;
        closeQuickEditPanel();
        if (!jumpToSection(s)) {
          document.dispatchEvent(new CustomEvent('fab:jump-to-section', { detail: { s } }));
        }
        return;
      }
    });

    const onFieldInput = (e) => {
      const field = e.target.closest ? e.target.closest('[data-qep-key]') : null;
      if (!field) return;
      const key = field.dataset.qepKey;
      const def = PAGE_TEXT_FIELDS.find(f => f.key === key);
      if (!def) return;
      let val = field.value;
      if (def.type === 'range') val = parseFloat(val);
      state.settings[key] = val;
      saveSettings();
      const valLabel = panelEl.querySelector(`[data-qep-val="${key}"]`);
      if (valLabel) valLabel.textContent = val;
      clearTimeout(settingsTimer);
      settingsTimer = setTimeout(() => {
        document.dispatchEvent(new CustomEvent('fab:settings-changed'));
      }, 250);
    };
    panelEl.addEventListener('input', onFieldInput);
    panelEl.addEventListener('change', onFieldInput);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && panelEl && !panelEl.hidden) closeQuickEditPanel();
    });
  }
  return panelEl;
}

export function openQuickEditPanel(opts = {}) {
  if (typeof document === 'undefined') return null;
  ensurePanel();
  const body = panelEl.querySelector('.qep-body');
  body.innerHTML = buildQuickEditPanelHTML();
  const search = panelEl.querySelector('.qep-search');
  if (search) search.value = '';
  const noAns = panelEl.querySelector('.qep-noans-only');
  if (noAns) noAns.checked = false;
  panelEl.hidden = false;
  document.body.classList.add('qep-open');
  if (opts.focusKey) {
    const field = panelEl.querySelector(`[data-qep-key="${opts.focusKey}"]`);
    if (field) {
      field.scrollIntoView({ behavior: 'smooth', block: 'center' });
      field.focus({ preventScroll: true });
      const row = field.closest('.qep-field');
      if (row) flashElement(row);
    }
  } else if (opts.focusSearch !== false) {
    if (search) search.focus();
  }
  return panelEl;
}

// ---------------------------------------------------------------------------
// Option B — "edit on the page" in the Step 3 sheet preview
// ---------------------------------------------------------------------------

export function togglePageEditMode(pageEl) {
  if (!pageEl) return false;
  const was = pageEl.classList.contains('fab-editing');
  document.querySelectorAll('.page.fab-editing').forEach(p => p.classList.remove('fab-editing'));
  document.querySelectorAll('[data-fab-edit-page].active').forEach(b => b.classList.remove('active'));
  if (was) return false;
  pageEl.classList.add('fab-editing');
  const btn = pageEl.querySelector('[data-fab-edit-page]');
  if (btn) btn.classList.add('active');
  toast('وضع التعديل: دوس على أي نص في الورقة عشان تعدّله');
  return true;
}

/**
 * Handles a click inside a sheet that is in edit mode. Returns true when
 * the click hit an editable element. Questions jump to their card; section
 * titles jump to the section name input; cover/header/footer open the
 * quick-edit panel on that field.
 */
export function handlePageEditClick(e, pageEl) {
  if (!pageEl || !e.target || !e.target.closest) return false;
  const qEl = e.target.closest('[data-qid]');
  if (qEl && qEl.dataset.qid) {
    if (!jumpToQuestion(qEl.dataset.qid)) {
      document.dispatchEvent(new CustomEvent('fab:jump-to-question', { detail: { qid: qEl.dataset.qid } }));
    }
    return true;
  }
  const tEl = e.target.closest('[data-page-text]');
  if (tEl) {
    const kind = tEl.dataset.pageText;
    if (kind === 'section') {
      const s = parseInt(tEl.dataset.s, 10);
      if (!Number.isNaN(s)) {
        if (!jumpToSection(s)) {
          document.dispatchEvent(new CustomEvent('fab:jump-to-section', { detail: { s } }));
        }
      }
      return true;
    }
    const keyMap = { title: 'title', header: 'header', footer: 'footer' };
    let focusKey = keyMap[kind] || 'title';
    // The answers cover has its own title: clicking its title while the
    // answers sheet is shown must open the answers title, not the
    // questions title (otherwise the edit would leak into the other sheet).
    if (kind === 'title' && state.view === 'as') focusKey = 'answersTitle';
    openQuickEditPanel({ focusKey });
    return true;
  }
  return false;
}
