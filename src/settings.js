// src/settings.js - Deep Customization UI Engine with Presets, Palettes, Undo/Redo, and Logo Manager

import { SETTINGS_SCHEMA, PRESETS, PALETTES, TEMPLATES, getGroupDefaults } from './settings.schema.js';
import {
  state,
  saveSettings,
  resetSettings,
  pushStyleState,
  undoStyle,
  redoStyle,
  getSavedCustomStyles,
  saveCustomStyle,
  deleteCustomStyle,
  exportStylesJSON,
  importStylesJSON,
  normalizeSettingValue
} from './state.js';
import { processLogoFile, removeCustomLogo, DEFAULT_MEDSCOPE_LOGO } from './imageHelper.js';
import { showToast } from './export.js';

let updateDebounceTimer = null;
let currentSettingsTab = 'all';
let currentSettingsSearch = '';

function debouncedUpdate(onUpdate) {
  clearTimeout(updateDebounceTimer);
  updateDebounceTimer = setTimeout(() => {
    if (onUpdate) onUpdate();
  }, 40);
}

// Studio beginner-fixes (fix #16): filter chips match the section titles 1:1 —
// one tab per schema group, labelled with the group's own icon + title.
export const SETTINGS_TABS = [
  { tab: 'all', label: '✨ الكل' },
  ...SETTINGS_SCHEMA.map(g => ({ tab: g.group, label: `${g.icon} ${g.title}` }))
];

// Studio beginner-fixes (fix #7): round a range/number value to the field's
// step precision so stored values never carry float artifacts.
function roundToStep(val, step) {
  const s = Number(step) || 1;
  const decimals = (String(s).split('.')[1] || '').length;
  const f = Math.pow(10, decimals);
  return Math.round(val * f) / f;
}

// Studio beginner-fixes (fix #3): validate a typed hex colour; expands
// 3-digit codes (#abc -> #aabbcc). Returns the normalized code or null.
function normalizeHexInput(v) {
  const t = String(v || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(t)) return t.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(t)) {
    return ('#' + t.slice(1).split('').map(c => c + c).join('')).toLowerCase();
  }
  return null;
}

// Studio beginner-fixes (fix #13): scroll the live preview to a part of the
// sheet — cover, first divider, answer key, first question, or first page.
// Switches the preview view when the target lives in another view.
function findPreviewPage(target) {
  const view = document.getElementById('view');
  if (!view) return null;
  let el = null;
  if (target === 'cover') el = view.querySelector('.cover-content');
  else if (target === 'divider') el = view.querySelector('.section-cover-page');
  else if (target === 'key') el = view.querySelector('.keygrid');
  else if (target === 'first-question') el = view.querySelector('.q');
  else if (target === 'first-page') el = view.querySelector('.page[data-page="1"]');
  if (!el) return null;
  return el.closest ? (el.closest('.page') || el) : el;
}

function flashPreviewPage(page) {
  if (!page) return false;
  if (typeof page.scrollIntoView === 'function') {
    page.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  page.classList.add('preview-jump-flash');
  setTimeout(() => page.classList.remove('preview-jump-flash'), 1600);
  return true;
}

export function jumpPreviewTo(target, onUpdate) {
  const needView = target === 'key' ? 'as' : 'qs';
  const doJump = () => flashPreviewPage(findPreviewPage(target));
  if (state.view !== needView) {
    state.view = needView;
    if (onUpdate) onUpdate();
    setTimeout(doJump, 250);
    return;
  }
  if (!doJump() && onUpdate) {
    onUpdate();
    setTimeout(doJump, 250);
  }
}

export function jumpPreviewToQuestion(sectionIdx, onUpdate) {
  const sec = state.data?.sections?.[sectionIdx];
  const firstQ = sec?.qs?.[0];
  const doJump = () => {
    const view = document.getElementById('view');
    if (!view) return false;
    let el = null;
    if (firstQ?.id) {
      const qid = (typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(firstQ.id) : String(firstQ.id).replace(/"/g, '\\"');
      el = view.querySelector(`[data-qid="${qid}"]`);
    }
    if (!el) {
      el = view.querySelector(`.section-cover-page h1[data-s="${sectionIdx}"]`) || view.querySelector('.q');
    }
    if (!el) return false;
    return flashPreviewPage(el.closest ? (el.closest('.page') || el) : el);
  };
  if (state.view !== 'qs') {
    state.view = 'qs';
    if (onUpdate) onUpdate();
    setTimeout(doJump, 250);
    return;
  }
  if (!doJump() && onUpdate) {
    onUpdate();
    setTimeout(doJump, 250);
  }
}

/**
 * Applies a one-click design template (Gold Band / Classic Frame / Editorial).
 * Sets the template id + every visual setting it owns, saves, and rebuilds the
 * settings UI + preview. Header/footer text is deliberately NOT touched by
 * templates (presets own those keys).
 */
export function applyTemplate(templateId, onUpdate) {
  const t = TEMPLATES[templateId];
  if (!t) return;
  pushStyleState();
  Object.assign(state.settings, { template: templateId }, t.settings);
  saveSettings();
  buildSettingsUI(onUpdate);
  onUpdate && onUpdate();
  showToast(`تم تطبيق قالب "${t.name}" ✓`);
}

export function buildSettingsUI(onUpdate) {
  const host = document.getElementById('advSettingsHost') || document.getElementById('settings');
  if (!host) return;

  // Preserve scroll position
  const prevScroll = host.scrollTop;

  // Studio beginner-fixes (fix #12): remember which sections are open BEFORE
  // clearing the host, so a rebuild (e.g. after a section reset) does not
  // collapse them.
  const openGroups = new Set();
  host.querySelectorAll('.settings-group-accordion').forEach(d => { if (d.open) openGroups.add(d.dataset.group); });
  const isFirstSettingsBuild = openGroups.size === 0 && host.querySelectorAll('.settings-group-accordion').length === 0;

  host.innerHTML = '';

  const S = state.settings;

  // Studio beginner-fixes (fix #5): enable/disable dependent controls from
  // their master toggle, without rebuilding the whole panel.
  function isDepSatisfied(dep) {
    const v = S[dep.key];
    if (dep.values) return dep.values.includes(v);
    if (dep.min !== undefined) return Number(v) >= dep.min;
    return !!v;
  }
  function refreshDependents() {
    host.querySelectorAll('[data-dep-key]').forEach(el => {
      const dep = {
        key: el.dataset.depKey,
        values: el.dataset.depValues ? JSON.parse(el.dataset.depValues) : undefined,
        min: el.dataset.depMin !== undefined ? +el.dataset.depMin : undefined
      };
      const ok = isDepSatisfied(dep);
      el.classList.toggle('is-disabled', !ok);
      el.querySelectorAll('input, select, button, textarea').forEach(c => { c.disabled = !ok; });
    });
  }

  // Studio beginner-fixes (fix #14): update a control's displayed value in
  // place, so quick actions (A+/A-) never destroy the button just clicked.
  function syncFieldControl(key, value) {
    host.querySelectorAll(`[data-key="${key}"]`).forEach(el => { el.value = value; });
  }

  // =========================================================================
  // 1. Top Bento Quick Toolbar (History, Sheet Mode, Font Scaling, Styles)
  // =========================================================================
  const topToolbar = document.createElement('div');
  topToolbar.className = 'settings-top-toolbar';
  topToolbar.innerHTML = `
    <!-- Row 1: Fast Sheet View & Font Quick Scale -->
    <div class="settings-quick-bar">
      <div class="quick-view-pills" title="تبديل معاينة الورقة المباشرة فورًا بدون صعود أو نزول">
        <span class="quick-bar-label">👁️ المعاينة:</span>
        <button type="button" class="btn-quick-pill ${state.view === 'qs' ? 'active' : ''}" data-setview="qs">📄 أسئلة</button>
        <button type="button" class="btn-quick-pill ${state.view === 'as' ? 'active' : ''}" data-setview="as">🔴 إجابات</button>
        <button type="button" class="btn-quick-pill ${state.view === 'spaces' ? 'active' : ''}" data-setview="spaces">📝 مساحات حل</button>
      </div>

      <div class="quick-font-scaler" title="اختصار سريع: نفس حجم خط السؤال والخيارات في قسم «الخطوط والأحجام»">
        <span class="quick-bar-label">🔤 الخط:</span>
        <button type="button" class="btn-font-step" id="btnFontDec" title="تصغير الخط 1pt" aria-label="تصغير حجم الخط 1pt">A−</button>
        <span class="font-current-val" id="lblCurrentFs">${S.fsStem || 15} pt</span>
        <button type="button" class="btn-font-step" id="btnFontInc" title="تكبير الخط 1pt" aria-label="تكبير حجم الخط 1pt">A+</button>
      </div>
    </div>

    <!-- Row 2: Undo / Redo / Reset / Custom Styles -->
    <div class="settings-actions-bar">
      <div class="style-history-actions">
        <button type="button" class="btn-toolbar-action" id="btnStyleUndo" title="تراجع عن آخر تعديل">↶ تراجع</button>
        <button type="button" class="btn-toolbar-action" id="btnStyleRedo" title="إعادة التعديل">↷ إعادة</button>
        <button type="button" class="btn-toolbar-action danger" id="btnStyleResetAll" title="استرجاع كل الإعدادات الافتراضية">↺ استرجاع الافتراضي</button>
      </div>
      <div class="custom-style-actions">
        <button type="button" class="btn-toolbar-action primary" id="btnSaveCustomStyle">💾 احفظ شكلي</button>
        <button type="button" class="btn-toolbar-action" id="btnExportStyles" title="تصدير إعداداتك لملف JSON">تصدير</button>
        <label class="btn-toolbar-action" style="cursor:pointer;" title="استيراد إعدادات من ملف JSON">
          استيراد
          <input type="file" id="btnImportStylesFile" accept=".json" style="display:none">
        </label>
      </div>
    </div>
  `;
  host.appendChild(topToolbar);

  // Wire Quick View Pills
  topToolbar.querySelectorAll('[data-setview]').forEach(btn => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.setview;
      state.view = v;
      topToolbar.querySelectorAll('[data-setview]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const mainViews = document.querySelectorAll('#views button, #paperViewToggle button');
      mainViews.forEach(b => {
        if (b.dataset.v === v || b.dataset.view === v) b.classList.add('active');
        else b.classList.remove('active');
      });
      if (onUpdate) onUpdate();
      showToast(`تم التبديل إلى: ${v === 'qs' ? 'ورقة الأسئلة' : (v === 'as' ? 'ورقة الإجابات' : 'ورقة بمساحات حل')} ✓`);
    });
  });

  // Wire Font Scalers
  topToolbar.querySelector('#btnFontDec')?.addEventListener('click', () => {
    pushStyleState();
    const curStem = S.fsStem || 15;
    const curOpt = S.fsOpt || 14.5;
    if (curStem > 10) {
      S.fsStem = Math.max(10, curStem - 1);
      S.fsOpt = Math.max(9.5, curOpt - 1);
      saveSettings();
      // Studio beginner-fixes (fix #14): update the controls in place instead
      // of rebuilding the whole panel, so the button just clicked (and any
      // reference to it) never goes stale.
      syncFieldControl('fsStem', S.fsStem);
      syncFieldControl('fsOpt', S.fsOpt);
      topToolbar.querySelector('#lblCurrentFs').textContent = `${S.fsStem} pt`;
      onUpdate && onUpdate();
      showToast(`تم تصغير الخط إلى ${S.fsStem} pt`);
    }
  });

  topToolbar.querySelector('#btnFontInc')?.addEventListener('click', () => {
    pushStyleState();
    const curStem = S.fsStem || 15;
    const curOpt = S.fsOpt || 14.5;
    if (curStem < 24) {
      S.fsStem = Math.min(24, curStem + 1);
      S.fsOpt = Math.min(23, curOpt + 1);
      saveSettings();
      // Studio beginner-fixes (fix #14): see the A- handler above.
      syncFieldControl('fsStem', S.fsStem);
      syncFieldControl('fsOpt', S.fsOpt);
      topToolbar.querySelector('#lblCurrentFs').textContent = `${S.fsStem} pt`;
      onUpdate && onUpdate();
      showToast(`تم تكبير الخط إلى ${S.fsStem} pt`);
    }
  });

  // Wire History Actions
  topToolbar.querySelector('#btnStyleUndo')?.addEventListener('click', () => {
    if (undoStyle()) {
      buildSettingsUI(onUpdate);
      onUpdate && onUpdate();
      showToast('تم التراجع عن التعديل ↶');
    }
  });

  topToolbar.querySelector('#btnStyleRedo')?.addEventListener('click', () => {
    if (redoStyle()) {
      buildSettingsUI(onUpdate);
      onUpdate && onUpdate();
      showToast('تمت إعادة التعديل ↷');
    }
  });

  topToolbar.querySelector('#btnStyleResetAll')?.addEventListener('click', () => {
    if (confirm('هل أنت متأكد من استرجاع كافة الإعدادات إلى الوضع الافتراضي؟')) {
      pushStyleState();
      resetSettings();
      buildSettingsUI(onUpdate);
      onUpdate && onUpdate();
      showToast('تم استرجاع الإعدادات الافتراضية بالكامل ✓');
    }
  });

  topToolbar.querySelector('#btnSaveCustomStyle')?.addEventListener('click', () => {
    const name = prompt('اكتب اسمًا لهذا التنسيق:');
    if (name && saveCustomStyle(name)) {
      buildSettingsUI(onUpdate);
      showToast(`تم حفظ التنسيق "${name}" بنجاح ✓`);
    }
  });

  topToolbar.querySelector('#btnExportStyles')?.addEventListener('click', () => {
    const jsonStr = exportStylesJSON();
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `medscope-sheet-styles-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    showToast('تم تصدير ملف الإعدادات بنجاح ✓');
  });

  const importInput = topToolbar.querySelector('#btnImportStylesFile');
  importInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      pushStyleState();
      importStylesJSON(text);
      buildSettingsUI(onUpdate);
      onUpdate && onUpdate();
      showToast('تم استيراد الإعدادات وتطبيقها بنجاح ✓');
    } catch (err) {
      showToast(err.message || 'فشل استيراد الملف');
    }
  });

  // =========================================================================
  // 2. Saved Custom Presets List
  // =========================================================================
  const savedStyles = getSavedCustomStyles();
  if (savedStyles.length > 0) {
    const customSection = document.createElement('div');
    customSection.className = 'custom-presets-bar';
    customSection.innerHTML = `
      <span class="custom-presets-title">🌟 التنسيقات المحفوظة:</span>
      <div class="custom-presets-chips">
        ${savedStyles.map(st => `
          <div class="custom-preset-chip">
            <button type="button" class="chip-apply-btn" data-apply-id="${st.id}">★ ${escapeHTML(st.name)}</button>
            <button type="button" class="chip-del-btn" data-del-id="${st.id}" title="حذف هذا التنسيق">✕</button>
          </div>
        `).join('')}
      </div>
    `;

    customSection.addEventListener('click', (e) => {
      const applyBtn = e.target.closest('[data-apply-id]');
      if (applyBtn) {
        const id = applyBtn.dataset.applyId;
        const target = savedStyles.find(s => s.id === id);
        if (target) {
          pushStyleState();
          Object.assign(state.settings, target.settings);
          saveSettings();
          buildSettingsUI(onUpdate);
          onUpdate && onUpdate();
          showToast(`تم تطبيق التنسيق "${target.name}" ✓`);
        }
        return;
      }

      const delBtn = e.target.closest('[data-del-id]');
      if (delBtn) {
        const id = delBtn.dataset.delId;
        deleteCustomStyle(id);
        buildSettingsUI(onUpdate);
        showToast('تم حذف التنسيق المحفوظ');
      }
    });

    host.appendChild(customSection);
  }

  // =========================================================================
  // 3. Category Navigation Tabs + Live Search Filter
  // =========================================================================
  const navFilterWrap = document.createElement('div');
  navFilterWrap.className = 'settings-nav-filter-wrap';
  navFilterWrap.innerHTML = `
    <div class="settings-search-box">
      <span class="search-icon">🔍</span>
      <input type="text" id="settingsSearchInput" class="settings-search-input" placeholder="ابحث عن أي خيار (لوجو، غلاف، خط، لون، هامش، مقالي...)" value="${escapeHTML(currentSettingsSearch)}" autocomplete="off">
      <button type="button" id="btnClearSettingsSearch" class="btn-clear-search" ${currentSettingsSearch ? '' : 'hidden'} title="مسح البحث">✕</button>
    </div>
    <div class="settings-nav-tabs" role="tablist">
      ${SETTINGS_TABS.map(t => `<button type="button" class="settings-tab-btn ${currentSettingsTab === t.tab ? 'active' : ''}" data-tab="${t.tab}">${t.label}</button>`).join('')}
    </div>
  `;
  host.appendChild(navFilterWrap);

  // Rebuild/clean-ui: the actions bar (undo/redo/reset/save/export/import) sits
  // under the tabs + search, so the top toolbar keeps only the view pills +
  // font stepper. Its listeners were wired above on the same nodes, so moving
  // the node keeps them working.
  const actionsBar = topToolbar.querySelector('.settings-actions-bar');
  if (actionsBar) host.appendChild(actionsBar);

  // =========================================================================
  // 4. Iterate Schema Groups and Build Enhanced Controls
  // =========================================================================
  SETTINGS_SCHEMA.forEach((groupObj, groupIdx) => {
    const details = document.createElement('details');
    details.className = 'settings-group-accordion';
    details.dataset.group = groupObj.group;
    details.open = isFirstSettingsBuild
      ? (groupIdx === 0 || groupIdx === 1 || groupObj.group === 'watermark')
      : openGroups.has(groupObj.group);

    const summary = document.createElement('summary');
    summary.className = 'group-summary';
    summary.innerHTML = `
      <div class="group-summary-left">
        <span class="group-chevron">▾</span>
        <span class="group-title">
          <span class="group-icon-pill">${groupObj.icon}</span>
          <span class="group-title-text">${groupObj.title}</span>
        </span>
      </div>
      <span class="group-summary-actions">
        ${groupObj.previewTarget ? `<button type="button" class="btn-group-jump" data-jump="${groupObj.previewTarget}" title="عرض هذا الجزء في المعاينة">👁 عرض</button>` : ''}
        <button type="button" class="btn-group-reset" data-group="${groupObj.group}" title="استرجاع افتراضيات هذه المجموعة فقط">↺ رجّع الافتراضي</button>
      </span>
    `;

    summary.querySelector('.btn-group-jump')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      jumpPreviewTo(groupObj.previewTarget, onUpdate);
    });

    summary.querySelector('.btn-group-reset')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      pushStyleState();
      // Studio beginner-fixes (fix #1): reset ONLY this group's own keys.
      // getGroupDefaults is derived from this group's schema fields, so a
      // reset can never leak into another section (the watermark group used
      // to own the cover-logo keys).
      Object.assign(S, getGroupDefaults(groupObj.group));
      saveSettings();
      buildSettingsUI(onUpdate);
      onUpdate && onUpdate();
      showToast(`تم استرجاع افتراضيات ${groupObj.title} ✓`);
    });

    details.appendChild(summary);

    const groupBody = document.createElement('div');
    groupBody.className = 'settings-group-body';
    if (groupObj.hint) {
      const hintEl = document.createElement('div');
      hintEl.className = 'group-hint';
      hintEl.textContent = `💡 ${groupObj.hint}`;
      groupBody.appendChild(hintEl);
    }

    groupObj.fields.forEach(field => {
      // ---------------------------------------------------------------------
      // 1. Preset Cards (Upgraded with Radio Circles, Badges, and Hover Glow)
      // ---------------------------------------------------------------------
      if (field.type === 'preset-cards') {
        const cardsWrap = document.createElement('div');
        cardsWrap.className = 'preset-cards-grid';

        const presetIcons = {
          soft: '🌿',
          classic: '🏛️',
          minimal: '⚡',
          modern: '💎',
          large: '📱'
        };

        cardsWrap.innerHTML = field.options.map(p => {
          // Studio beginner-fixes (fix #2): the active preset tracks the
          // last preset the user picked (S.preset), NOT the theme — applying
          // a template changes the theme but must not move this indicator.
          const isActive = (S.preset !== undefined)
            ? (S.preset === p.id)
            : (S.theme === p.id || (p.id === 'large' && S.fsStem >= 18));
          const icon = presetIcons[p.id] || '🎨';
          return `
            <div class="preset-card ${isActive ? 'active' : ''}" data-preset="${p.id}" role="radio" aria-checked="${isActive}">
              <div class="preset-card-header">
                <div class="card-radio-box ${isActive ? 'checked' : ''}">
                  ${isActive ? '<span class="radio-check-icon">✓</span>' : ''}
                </div>
                <div class="preset-name">${icon} ${p.name}</div>
                ${isActive ? '<span class="preset-active-badge">مُفعّل الآن</span>' : ''}
              </div>
              <div class="preset-desc">${p.desc}</div>
              <div class="preset-mini-features">
                <span class="preset-feature-tag">${p.settings?.fontStem ? p.settings.fontStem.split(',')[0].replace(/['"]/g, '') : 'Calibri'}</span>
                <span class="preset-feature-swatch" style="background:${p.settings?.bgColor || '#ffffff'}"></span>
              </div>
            </div>
          `;
        }).join('');

        cardsWrap.addEventListener('click', (e) => {
          const card = e.target.closest('[data-preset]');
          if (!card) return;
          const pId = card.dataset.preset;
          const pObj = PRESETS[pId];
          if (pObj) {
            pushStyleState();
            Object.assign(S, pObj.settings);
            S.preset = pId;
            saveSettings();
            buildSettingsUI(onUpdate);
            onUpdate && onUpdate();
            showToast(`تم تطبيق ستايل "${pObj.name}" بنجاح ✓`);
          }
        });

        groupBody.appendChild(cardsWrap);
        const presetHint = document.createElement('div');
        presetHint.className = 'group-hint';
        presetHint.textContent = '💡 قالب التصميم (بالأسفل) شكل كامل مستقل: اختياره يطبّق ألوانًا وخطوطًا وتخطيطًا دون تغيير الستايل المختار هنا.';
        groupBody.appendChild(presetHint);
        return;
      }

      // ---------------------------------------------------------------------
      // 2. Palette Grid (Upgraded with Active Badges, Swatches, and Radios)
      // ---------------------------------------------------------------------
      if (field.type === 'palette-grid') {
        const palWrap = document.createElement('div');
        palWrap.className = 'palettes-grid';

        palWrap.innerHTML = field.options.map(pal => {
          const isPalActive = (S.accent === pal.accent && S.qColor === pal.qColor);
          return `
            <div class="palette-card ${isPalActive ? 'active' : ''}" data-pal="${pal.id}" title="${pal.name}" role="radio" aria-checked="${isPalActive}">
              <div class="palette-card-top">
                <div class="card-radio-box ${isPalActive ? 'checked' : ''}">
                  ${isPalActive ? '<span class="radio-check-icon">✓</span>' : ''}
                </div>
                ${isPalActive ? '<span class="pal-active-badge">نشط</span>' : ''}
              </div>
              <div class="pal-colors">
                <span style="background:${pal.qColor}" title="لون الأسئلة"></span>
                <span style="background:${pal.accent}" title="اللون المميز"></span>
                <span style="background:${pal.ansColor}" title="لون الإجابات"></span>
                <span style="background:${pal.bg}" title="لون الصفحة"></span>
              </div>
              <div class="pal-name">${pal.name}</div>
            </div>
          `;
        }).join('');

        palWrap.addEventListener('click', (e) => {
          const card = e.target.closest('[data-pal]');
          if (!card) return;
          const palId = card.dataset.pal;
          const palObj = PALETTES.find(p => p.id === palId);
          if (palObj) {
            pushStyleState();
            S.accent = palObj.accent;
            S.qColor = palObj.qColor;
            S.ansColor = palObj.ansColor;
            S.stemColor = palObj.stemColor;
            S.optColor = palObj.optColor;
            S.headColor = palObj.qColor;
            S.bgColor = palObj.bg;
            saveSettings();
            buildSettingsUI(onUpdate);
            onUpdate && onUpdate();
            showToast(`تم تطبيق بالتة "${palObj.name}" ✓`);
          }
        });

        groupBody.appendChild(palWrap);
        const palHint = document.createElement('div');
        palHint.className = 'group-hint';
        palHint.textContent = '💡 اختصار سريع — يضبط نفس ألوان قسم «تخصيص الألوان بالتفصيل» دفعة واحدة.';
        groupBody.appendChild(palHint);
        return;
      }

      // ---------------------------------------------------------------------
      // 3. Logo Uploader (Strict Containment Box, Clean Buttons, Preview)
      // ---------------------------------------------------------------------
      if (field.type === 'logo-uploader') {
        const uploaderWrap = document.createElement('div');
        uploaderWrap.className = 'logo-uploader-card';
        if (field.dependsOn) {
          uploaderWrap.dataset.depKey = field.dependsOn.key;
          if (field.dependsOn.values) uploaderWrap.dataset.depValues = JSON.stringify(field.dependsOn.values);
        }
        const currentLogo = S.wmImg || DEFAULT_MEDSCOPE_LOGO;

        uploaderWrap.innerHTML = `
          <div class="logo-preview-row">
            <div class="logo-thumb-box" title="معاينة اللوجو أو العلامة المائية">
              <img src="${currentLogo}" loading="eager" class="logo-thumb-img" alt="Logo preview" id="logoThumbImg">
            </div>
            <div class="logo-actions-col">
              <label class="btn-logo-upload" id="lblLogoFile" title="اختيار صورة أو لوجو مخصص من جهازك">
                <span>📁 رفع لوجو جديد</span>
                <input type="file" id="logoFileInput" accept="image/png,image/jpeg,image/webp,image/svg+xml" style="display:none">
              </label>
              <div class="logo-secondary-actions">
                <button type="button" class="btn-logo-secondary reset" id="btnResetDefaultLogo" title="استرجاع لوجو ميدسكوب الرسمي">↺ لوجو ميدسكوب الافتراضي</button>
                <button type="button" class="btn-logo-secondary danger" id="btnRemoveLogo" title="إزالة اللوجو المخصص">✕ إزالة اللوجو</button>
              </div>
            </div>
          </div>
          <div class="logo-help-hint">
            💡 يدعم PNG الشفاف، JPG، WebP، و SVG. يتم ضغط ومعالجة الصور المرفوعة تلقائيًا بدقة عالية.
          </div>
        `;

        const fileInput = uploaderWrap.querySelector('#logoFileInput');
        fileInput?.addEventListener('change', async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;

          try {
            pushStyleState();
            const result = await processLogoFile(file);
            S.wmImg = result.dataUrl;
            S.wmType = 'image';
            saveSettings();
            buildSettingsUI(onUpdate);
            onUpdate && onUpdate();
            showToast('تم تحميل وحفظ اللوجو بنجاح ✓');
          } catch (err) {
            console.error('Logo upload error:', err);
            showToast(err.message || 'الصورة كبيرة أو تالفة');
          }
        });

        uploaderWrap.querySelector('#btnRemoveLogo')?.addEventListener('click', async () => {
          pushStyleState();
          await removeCustomLogo();
          S.wmImg = DEFAULT_MEDSCOPE_LOGO;
          S.wmType = 'image';
          saveSettings();
          buildSettingsUI(onUpdate);
          onUpdate && onUpdate();
          showToast('تمت إزالة الصورة والرجوع للافتراضي ✓');
        });

        uploaderWrap.querySelector('#btnResetDefaultLogo')?.addEventListener('click', async () => {
          pushStyleState();
          await removeCustomLogo();
          S.wmImg = DEFAULT_MEDSCOPE_LOGO;
          S.wmType = 'image';
          saveSettings();
          buildSettingsUI(onUpdate);
          onUpdate && onUpdate();
          showToast('تم استرجاع لوجو ميدسكوب الافتراضي ✓');
        });

        groupBody.appendChild(uploaderWrap);
        return;
      }

      // ---------------------------------------------------------------------
      // 4. Standard Form Controls (Selects, Modern Toggles, Color, Range)
      // ---------------------------------------------------------------------
      const row = document.createElement('div');
      row.className = `settings-field f-${field.type}`;

      const labelEl = document.createElement('label');
      labelEl.className = 'field-label';
      labelEl.textContent = field.label;

      // Studio beginner-fixes (fix #5): mark dependent rows so they can be
      // dimmed + disabled while their master toggle is off.
      if (field.dependsOn) {
        row.dataset.depKey = field.dependsOn.key;
        if (field.dependsOn.values) row.dataset.depValues = JSON.stringify(field.dependsOn.values);
        if (field.dependsOn.min !== undefined) row.dataset.depMin = String(field.dependsOn.min);
      }
      // Studio beginner-fixes (fix #11): one-line explanation under the control.
      const appendFieldHint = () => {
        if (field.hint) {
          const h = document.createElement('div');
          h.className = 'field-hint';
          h.textContent = `💡 ${field.hint}`;
          groupBody.appendChild(h);
        }
      };

      let controlEl;

      // Select Dropdown
      if (field.type === 'select') {
        const selectWrap = document.createElement('div');
        selectWrap.className = 'modern-select-wrap';

        controlEl = document.createElement('select');
        controlEl.className = 'modern-field-select';
        controlEl.dataset.key = field.key;
        controlEl.id = 'set-' + field.key;
        // Studio beginner-fixes (fix #9): LTR direction for values like
        // "1, 2, 3..." so RTL layout does not read them backwards.
        if (field.dir) controlEl.setAttribute('dir', field.dir);
        labelEl.htmlFor = controlEl.id;
        field.options.forEach(opt => {
          const optEl = document.createElement('option');
          optEl.value = opt.val;
          optEl.textContent = opt.text;
          controlEl.appendChild(optEl);
        });
        controlEl.value = S[field.key] !== undefined ? S[field.key] : (field.default ?? '');
        controlEl.addEventListener('change', () => {
          let val = controlEl.value;
          if (field.key === 'cols' || typeof field.default === 'number') val = +val;
          if (field.key === 'template') {
            applyTemplate(val, onUpdate);
            return;
          }
          pushStyleState();
          S[field.key] = val;
          saveSettings();
          refreshDependents();
          debouncedUpdate(onUpdate);
        });

        selectWrap.appendChild(controlEl);
        row.appendChild(labelEl);
        row.appendChild(selectWrap);
        groupBody.appendChild(row);
        appendFieldHint();
        return;
      }

      // Checkbox -> Modern Toggle Switch
      if (field.type === 'check') {
        const isChecked = !!(S[field.key] !== undefined ? S[field.key] : field.default);

        const toggleLabel = document.createElement('label');
        toggleLabel.className = 'modern-toggle-switch';

        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.className = 'modern-toggle-input';
        chk.dataset.key = field.key;
        chk.id = 'set-' + field.key;
        // Studio beginner-fixes (fix #6): every toggle gets a distinct
        // accessible name (its label), not just its position on the page.
        chk.setAttribute('aria-label', field.label);
        labelEl.htmlFor = chk.id;
        chk.checked = isChecked;

        const sliderSpan = document.createElement('span');
        sliderSpan.className = 'modern-toggle-slider';

        const statusSpan = document.createElement('span');
        statusSpan.className = 'modern-toggle-status';
        statusSpan.textContent = isChecked ? 'مُفعّل' : 'معطّل';

        chk.addEventListener('change', () => {
          pushStyleState();
          S[field.key] = chk.checked;
          statusSpan.textContent = chk.checked ? 'مُفعّل' : 'معطّل';
          saveSettings();
          refreshDependents();
          debouncedUpdate(onUpdate);
        });

        toggleLabel.appendChild(chk);
        toggleLabel.appendChild(sliderSpan);
        toggleLabel.appendChild(statusSpan);

        row.appendChild(labelEl);
        row.appendChild(toggleLabel);
        groupBody.appendChild(row);
        appendFieldHint();
        return;
      }

      // Color Picker
      if (field.type === 'color') {
        controlEl = document.createElement('div');
        controlEl.className = 'modern-color-picker-wrap';

        const colorInput = document.createElement('input');
        colorInput.type = 'color';
        colorInput.className = 'modern-field-color';
        colorInput.dataset.key = field.key;
        colorInput.id = 'set-' + field.key;
        colorInput.setAttribute('aria-label', field.label);
        labelEl.htmlFor = colorInput.id;
        colorInput.value = S[field.key] || field.default || '#000000';

        const textInput = document.createElement('input');
        textInput.type = 'text';
        textInput.className = 'modern-field-color-text';
        textInput.dataset.key = field.key;
        textInput.id = 'set-' + field.key + '-hex';
        textInput.setAttribute('aria-label', field.label + ' (كود اللون)');
        textInput.value = colorInput.value;

        colorInput.addEventListener('focus', () => { pushStyleState(); });
        colorInput.addEventListener('input', () => {
          textInput.value = colorInput.value;
          S[field.key] = colorInput.value;
          saveSettings();
          debouncedUpdate(onUpdate);
        });

        // Studio beginner-fixes (fix #3): live-apply a valid hex as it is
        // typed (no Enter needed), commit on blur; invalid text reverts.
        textInput.addEventListener('focus', () => { pushStyleState(); });
        textInput.addEventListener('input', () => {
          const v = normalizeHexInput(textInput.value);
          if (v) {
            S[field.key] = v;
            colorInput.value = v;
            saveSettings();
            debouncedUpdate(onUpdate);
          }
        });
        textInput.addEventListener('change', () => {
          const v = normalizeHexInput(textInput.value);
          if (v) {
            S[field.key] = v;
            colorInput.value = v;
            textInput.value = v;
            saveSettings();
            debouncedUpdate(onUpdate);
          } else {
            textInput.value = colorInput.value;
          }
        });
        textInput.addEventListener('blur', () => {
          const v = normalizeHexInput(textInput.value);
          if (v) { textInput.value = v; } else { textInput.value = colorInput.value; }
        });

        controlEl.appendChild(colorInput);
        controlEl.appendChild(textInput);
      } else if (field.type === 'text') {
        controlEl = document.createElement('input');
        controlEl.type = 'text';
        controlEl.className = 'modern-field-text';
        controlEl.dataset.key = field.key;
        controlEl.id = 'set-' + field.key;
        controlEl.setAttribute('aria-label', field.label);
        labelEl.htmlFor = controlEl.id;
        controlEl.value = S[field.key] !== undefined ? S[field.key] : (field.default ?? '');
        controlEl.addEventListener('input', () => {
          S[field.key] = controlEl.value;
          saveSettings();
          debouncedUpdate(onUpdate);
        });
      } else if (field.type === 'range') {
        controlEl = document.createElement('div');
        controlEl.className = 'modern-range-with-number-wrap';

        const slider = document.createElement('input');
        slider.type = 'range';
        slider.className = 'modern-field-range';
        slider.dataset.key = field.key;
        slider.id = 'set-' + field.key;
        slider.setAttribute('aria-label', field.label);
        labelEl.htmlFor = slider.id;
        slider.min = field.min;
        slider.max = field.max;
        slider.step = field.step || 1;
        slider.value = S[field.key] !== undefined ? S[field.key] : field.default;

        const numBoxWrap = document.createElement('div');
        numBoxWrap.className = 'range-number-box-wrap';

        const numBox = document.createElement('input');
        numBox.type = 'number';
        numBox.className = 'modern-field-number-box';
        numBox.dataset.key = field.key;
        numBox.id = 'set-' + field.key + '-num';
        numBox.setAttribute('aria-label', field.label);
        numBox.min = field.min;
        numBox.max = field.max;
        numBox.step = field.step || 1;
        numBox.value = slider.value;

        const unitSpan = document.createElement('span');
        unitSpan.className = 'range-unit-tag';
        unitSpan.textContent = field.unit || '';

        slider.addEventListener('input', () => {
          numBox.value = slider.value;
          // Studio beginner-fixes (fix #7): round to the step precision so a
          // stored opacity never reads 0.1599999964237213.
          S[field.key] = normalizeSettingValue(field.key, roundToStep(+slider.value, field.step || 1));
          saveSettings();
          debouncedUpdate(onUpdate);
        });

        numBox.addEventListener('change', () => {
          pushStyleState();
          slider.value = numBox.value;
          S[field.key] = normalizeSettingValue(field.key, roundToStep(+numBox.value, field.step || 1));
          saveSettings();
          debouncedUpdate(onUpdate);
        });

        numBoxWrap.appendChild(numBox);
        if (field.unit) numBoxWrap.appendChild(unitSpan);

        controlEl.appendChild(slider);
        controlEl.appendChild(numBoxWrap);
      } else if (field.type === 'number') {
        controlEl = document.createElement('input');
        controlEl.type = 'number';
        controlEl.className = 'modern-field-number';
        controlEl.id = 'set-' + field.key;
        controlEl.setAttribute('aria-label', field.label);
        labelEl.htmlFor = controlEl.id;
        controlEl.min = field.min || 0;
        controlEl.max = field.max || 100;
        controlEl.value = S[field.key] !== undefined ? S[field.key] : field.default;
        controlEl.addEventListener('change', () => {
          pushStyleState();
          S[field.key] = normalizeSettingValue(field.key, +controlEl.value);
          saveSettings();
          debouncedUpdate(onUpdate);
        });
      }

      row.appendChild(labelEl);
      if (controlEl) row.appendChild(controlEl);
      groupBody.appendChild(row);
      appendFieldHint();
    });

    // -----------------------------------------------------------------------
    // Individual Per-Section Dividers Customization Cards
    // -----------------------------------------------------------------------
    if (groupObj.group === 'dividers') {
      const secs = state.data?.sections || [];
      if (secs.length > 0) {
        const managerWrap = document.createElement('div');
        managerWrap.className = 'individual-dividers-manager-card';
        managerWrap.innerHTML = `
          <div class="dividers-manager-header">
            <span class="dividers-manager-title">📑 تخصيص كل صفحة فاصلة بشكل مستقل (${secs.length} مواد/أقسام):</span>
            <span class="dividers-manager-hint">تحكم في ظهور أو عنوان كل فاصل على حدة</span>
          </div>
          <div class="dividers-cards-list">
            ${secs.map((s, si) => {
              const isEnabled = s.secPageEnabled !== false;
              const defaultTitle = s.name || `Part ${si + 1}`;
              const titleVal = s.secPageTitle !== undefined ? s.secPageTitle : defaultTitle;
              const subVal = s.secPageSub !== undefined ? s.secPageSub : (S.secPageSub || 'Qs');
              return `
                <div class="sec-divider-card ${isEnabled ? '' : 'is-disabled'}" data-sidx="${si}">
                  <div class="sec-divider-card-head">
                    <span class="sec-divider-number">
                      <span class="sec-tag">قسم ${si + 1}</span>
                      <strong>${escapeHTML(s.name || `Part ${si + 1}`)}</strong>
                      <small>(${s.qs.length} أسئلة)</small>
                    </span>
                    <button type="button" class="btn-sec-jump" data-jump-sec="${si}" title="عرض أول سؤال في هذا القسم في المعاينة">👁 عرض</button>
                    <label class="modern-toggle-switch" title="إظهار أو إخفاء صفحة الفاصل لهذا القسم">
                      <input type="checkbox" class="sec-divider-toggle modern-toggle-input" data-sidx="${si}" ${isEnabled ? 'checked' : ''}>
                      <span class="modern-toggle-slider"></span>
                      <span class="modern-toggle-status">${isEnabled ? 'مُفعّل' : 'معطّل'}</span>
                    </label>
                  </div>
                  <div class="sec-divider-card-body" ${isEnabled ? '' : 'style="opacity:0.45;pointer-events:none"'}>
                    <div class="sec-divider-field-row">
                      <label class="sec-divider-field-label">عنوان الفاصل لهذا القسم:</label>
                      <input type="text" class="sec-divider-title-input modern-field-text" data-sidx="${si}" value="${escapeHTML(titleVal)}" placeholder="اسم الفاصل">
                    </div>
                    <div class="sec-divider-field-row">
                      <label class="sec-divider-field-label">الكلمة الفرعية (Subtitle):</label>
                      <input type="text" class="sec-divider-sub-input modern-field-text" data-sidx="${si}" value="${escapeHTML(subVal)}" placeholder="مثال: Qs أو اكتب none">
                    </div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        `;

        managerWrap.addEventListener('change', (e) => {
          const toggle = e.target.closest('.sec-divider-toggle');
          if (toggle) {
            const si = parseInt(toggle.dataset.sidx, 10);
            const card = managerWrap.querySelector(`.sec-divider-card[data-sidx="${si}"]`);
            const cardBody = card?.querySelector('.sec-divider-card-body');
            const status = card?.querySelector('.modern-toggle-status');
            if (secs[si]) {
              secs[si].secPageEnabled = toggle.checked;
              if (status) status.textContent = toggle.checked ? 'مُفعّل' : 'معطّل';
              if (card) card.classList.toggle('is-disabled', !toggle.checked);
              if (cardBody) {
                cardBody.style.opacity = toggle.checked ? '1' : '0.45';
                cardBody.style.pointerEvents = toggle.checked ? 'auto' : 'none';
              }
              debouncedUpdate(onUpdate);
            }
          }
        });

        // Studio beginner-fixes (fix #13): jump the preview to the first
        // question of the section whose divider card this is.
        managerWrap.addEventListener('click', (e) => {
          const jumpBtn = e.target.closest('[data-jump-sec]');
          if (jumpBtn) {
            jumpPreviewToQuestion(parseInt(jumpBtn.dataset.jumpSec, 10), onUpdate);
          }
        });

        managerWrap.addEventListener('input', (e) => {
          const titleInput = e.target.closest('.sec-divider-title-input');
          if (titleInput) {
            const si = parseInt(titleInput.dataset.sidx, 10);
            if (secs[si]) {
              secs[si].secPageTitle = titleInput.value;
              debouncedUpdate(onUpdate);
            }
            return;
          }

          const subInput = e.target.closest('.sec-divider-sub-input');
          if (subInput) {
            const si = parseInt(subInput.dataset.sidx, 10);
            if (secs[si]) {
              secs[si].secPageSub = subInput.value;
              debouncedUpdate(onUpdate);
            }
            return;
          }
        });

        groupBody.appendChild(managerWrap);
      }
    }

    details.appendChild(groupBody);
    host.appendChild(details);
  });

  // =========================================================================
  // 5. Category & Live Search Filtering Engine (All Schema Groups Mapped!)
  // =========================================================================
  const applySettingsFilter = () => {
    const accordions = host.querySelectorAll('.settings-group-accordion');
    const searchVal = currentSettingsSearch.trim().toLowerCase();

    accordions.forEach(acc => {
      const g = acc.dataset.group;
      // Studio beginner-fixes (fix #16): one tab per group, 1:1 with the
      // section title — no tab shows two groups and no group hides in a tab.
      const matchesTab = currentSettingsTab === 'all' || g === currentSettingsTab;

      if (!matchesTab) {
        acc.style.display = 'none';
        return;
      }

      if (!searchVal) {
        acc.style.display = 'block';
        if (currentSettingsTab !== 'all') {
          acc.open = true;
        }
        return;
      }

      const text = acc.textContent.toLowerCase();
      if (text.includes(searchVal)) {
        acc.style.display = 'block';
        acc.open = true;
      } else {
        acc.style.display = 'none';
      }
    });
  };

  // Wire Tab Buttons
  navFilterWrap.addEventListener('click', (e) => {
    const btn = e.target.closest('.settings-tab-btn');
    if (!btn) return;
    navFilterWrap.querySelectorAll('.settings-tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    currentSettingsTab = btn.dataset.tab;
    applySettingsFilter();
    const sidebar = document.getElementById('studioSidebar');
    if (sidebar) sidebar.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // Wire Search Events
  const searchInput = navFilterWrap.querySelector('#settingsSearchInput');
  const btnClearSearch = navFilterWrap.querySelector('#btnClearSettingsSearch');

  searchInput?.addEventListener('input', (e) => {
    currentSettingsSearch = e.target.value;
    if (btnClearSearch) btnClearSearch.hidden = !currentSettingsSearch;
    applySettingsFilter();
  });

  btnClearSearch?.addEventListener('click', () => {
    if (searchInput) searchInput.value = '';
    currentSettingsSearch = '';
    btnClearSearch.hidden = true;
    applySettingsFilter();
  });

  applySettingsFilter();

  // Studio beginner-fixes (fix #5): apply the disabled state on first render.
  refreshDependents();

  if (prevScroll) {
    host.scrollTop = prevScroll;
  }
}

function escapeHTML(s) {
  return String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
