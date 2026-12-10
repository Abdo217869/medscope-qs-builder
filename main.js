// main.js - Application Coordinator & 3-Step Flow Engine

import { parse, richLines, LET } from './src/parser.js';
import { parseDocument } from './src/essay/parseEssay.js';
import { state, store, SAMPLE_TEXT, syncLogoFromIDB, parsePageRange, togglePageExclusion, restoreAllPages, setExcludedPages, saveSettings } from './src/state.js';
import { renderPagesHTML, fitZoom } from './src/paper.js';
import { renderStats } from './src/stats.js';
import { buildSettingsUI } from './src/settings.js';
import { renderEditorHTML, bindEditorEvents } from './src/editor.js';
import { jumpToQuestion, jumpToSection, togglePageEditMode, handlePageEditClick, mountFab, setFabUpdateHandler, syncFabVisibility } from './src/floatingEdit.js';
import { renderExportHTML, bindExportEvents, showToast } from './src/export.js';
import { downloadDirectPDF, scheduleBackgroundPrecompute, cancelBackgroundPrecompute, setExportQuality, updateQualityUI } from './src/pdfExporter.js';
import { processMultipleFiles } from './src/import/fileProcessor.js';
import { classifyReimport, collectQuestionStems, normalizeFileNameForMatch, removeQuestionsByStems } from './src/import/reimport.js';
import { renderReportCardHTML, renderProblemsPanelHTML, bindProblemEvents, getProblemsData } from './src/problems.js';
import { SOCIAL_LINKS } from './src/config/links.js';
import { ensureQuestionImages, formatImageMarker } from './src/questionImages.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

let renderTimer = null;
let parseTimer = null;
let currentFiles = [];
let lastMergeMessage = '';
let activeStep = 1;
let undoTimer = null;
let lastDeletedData = null;

/**
 * Updates the System Status Tag (Obsidian & Lime Spec Section 1 & 3)
 */
export function updateSystemStatusTag(statusOverride = null, dotClass = null) {
  const dot = $('#statusDot');
  const text = $('#statusText');
  if (!dot || !text) return;

  if (statusOverride) {
    text.textContent = statusOverride;
    dot.className = 'status-dot pulse ' + (dotClass || 'warn');
    return;
  }

  const sections = state.data?.sections || [];
  const allQs = sections.flatMap(s => s.qs);
  const totalQs = allQs.length;

  if (totalQs === 0) {
    text.textContent = 'IDLE';
    dot.className = 'status-dot idle';
  } else {
    const prob = getProblemsData();
    if (prob.totalProblemsCount > 0) {
      text.textContent = `REVIEW · ${prob.totalProblemsCount} ISSUES`;
      dot.className = 'status-dot pulse warn';
    } else {
      text.textContent = `READY · ${totalQs} Q`;
      dot.className = 'status-dot pulse ok';
    }
  }

  updateHeroFloatingStats(totalQs, sections.length, allQs);
}

/**
 * Updates drifting floating stats cards and cursor badge in Step 1 Hero
 */
function updateHeroFloatingStats(totalQs, subCount, allQs) {
  const floatQ = $('#heroFloatQ');
  const floatSub = $('#heroFloatSub');
  const floatAns = $('#heroFloatAns');
  const cursorText = $('#heroCursorText');

  if (floatQ) floatQ.textContent = totalQs > 0 ? String(totalQs) : '60';
  if (floatSub) floatSub.textContent = subCount > 0 ? String(subCount) : '5';

  if (floatAns) {
    const answered = allQs.filter(q => q.ans !== null).length;
    const pct = totalQs > 0 ? Math.round((answered / totalQs) * 100) : 100;
    floatAns.textContent = `${pct}%`;
  }

  if (cursorText && allQs && allQs.length > 0) {
    const sampleIdx = Math.min(13, allQs.length - 1);
    const q = allQs[sampleIdx];
    const letter = (q && q.ans !== null && LET[q.ans]) ? LET[q.ans] : 'a';
    const num = (q && q.num) ? q.num : (sampleIdx + 1);
    cursorText.textContent = `Q${num} · ${letter} ✓`;
  }
}

/**
 * Renders Social Links in Obsidian Footer
 */
function renderFooterSocialLinks() {
  const container = $('#socialLinksContainer');
  if (!container) return;

  const ICONS = {
    telegram: '✈️',
    facebook: '📘',
    instagram: '📷',
    youtube: '▶️'
  };

  const NAMES = {
    telegram: 'Telegram',
    facebook: 'Facebook',
    instagram: 'Instagram',
    youtube: 'YouTube'
  };

  const items = Object.entries(SOCIAL_LINKS)
    .filter(([_, url]) => url && url.trim().length > 0)
    .map(([key, url]) => `
      <a href="${url}" target="_blank" rel="noopener noreferrer" class="social-icon-circle" title="${NAMES[key] || key}">
        <span>${ICONS[key] || '🔗'}</span>
      </a>
    `)
    .join('');

  container.innerHTML = items || '<span style="font-size:12px;color:var(--text-muted)">قنوات التواصل قريبًا</span>';
}

/**
 * 3-Step Navigation Controller (Prompt 2 Part B1)
 */
export function setStep(stepNum) {
  activeStep = stepNum;

  // Update Stepper buttons
  $$('.step-btn').forEach(btn => {
    const s = +btn.dataset.step;
    btn.classList.toggle('active', s === stepNum);
    btn.classList.toggle('completed', s < stepNum);
    const check = btn.querySelector('.step-check');
    if (check) check.hidden = (s >= stepNum);
  });

  // Toggle Step panels
  const s1 = $('#step1');
  const s2 = $('#step2');
  const s3 = $('#step3');

  if (s1) s1.hidden = (stepNum !== 1);
  if (s2) s2.hidden = (stepNum !== 2);
  if (s3) s3.hidden = (stepNum !== 3);

  // Sync Mobile Sticky Bottom Thumb Action Bar (Prompt 6 Section 4)
  const mobileBar = $('#mobileBottomBar');
  const mobileBtn = $('#mobileMainActionBtn');
  const mobileActionText = $('#mobileActionText');
  const btnMobileSheet = $('#btnMobileToggleSheet');
  const mobileZoom = $('#mobileZoomBar');

  if (mobileBar && mobileBtn && mobileActionText) {
    if (stepNum === 1) {
      mobileActionText.textContent = 'كمّل: راجع الأسئلة';
      if (btnMobileSheet) btnMobileSheet.style.display = 'none';
      if (mobileZoom) mobileZoom.style.display = 'none';
      mobileBtn.onclick = () => setStep(2);
    } else if (stepNum === 2) {
      mobileActionText.textContent = 'كمّل: للشكل والتحميل';
      if (btnMobileSheet) btnMobileSheet.style.display = 'none';
      if (mobileZoom) mobileZoom.style.display = 'none';
      mobileBtn.onclick = () => setStep(3);
    } else if (stepNum === 3) {
      mobileActionText.textContent = 'تحميل ورقة الأسئلة مباشر';
      if (btnMobileSheet) btnMobileSheet.style.display = 'flex';
      if (mobileZoom) mobileZoom.style.display = 'flex';
      mobileBtn.onclick = () => downloadDirectPDF('qs');
    }
  }

  window.scrollTo({ top: 0, behavior: 'smooth' });

  if (stepNum === 2) {
    renderStep2();
  } else if (stepNum === 3) {
    renderStep3();
  }

  // The floating edit button is only visible while an editor is shown.
  syncFabVisibility();
}

/**
 * Renders Step 2 (Review, Bento Grid, Problems Panel, Editor)
 */
export function renderStep2() {
  const reportContainer = $('#reportCardContainer');
  const probContainer = $('#problemsPanelContainer');
  const editorHost = $('#editorHost');

  if (reportContainer) {
    reportContainer.innerHTML = renderReportCardHTML(
      currentFiles.length ? currentFiles.length : null,
      lastMergeMessage,
      currentFiles
    );
  }

  if (probContainer) {
    probContainer.innerHTML = renderProblemsPanelHTML();
    bindProblemEvents(() => {
      // Inline fix occurred -> re-serialize or re-parse
      syncFromState();
      renderStep2();
      renderStats();
      updateSystemStatusTag();
    });

    // Zero questions buttons
    $('#btnZeroSample', probContainer)?.addEventListener('click', () => {
      loadSample();
      setStep(2);
    });

    $('#btnZeroManual', probContainer)?.addEventListener('click', () => {
      const emptyRaw = '# مادة جديدة\n1- اكتب رأس السؤال هنا\na) خيار 1 ✓\nb) خيار 2\nc) خيار 3\nd) خيار 4\n';
      const rawEl = $('#raw');
      if (rawEl) rawEl.value = emptyRaw;
      reparse();
      renderStep2();
    });
  }

  if (editorHost) {
    editorHost.innerHTML = renderEditorHTML();
    bindEditorEvents(
      (serializedText) => {
        const rawEl = $('#raw');
        const keyEl = $('#keyraw');
        if (rawEl) rawEl.value = serializedText;
        if (keyEl) keyEl.value = '';
        reparse();
        renderStep2();
        showToast('تم حفظ التعديلات بنجاح ✓');
      },
      () => {
        renderStep2();
      },
      editorHost
    );
  }

  updateSystemStatusTag();
}

/**
 * Renders Step 3 (Download Decision & Live Sheet Preview)
 */
export function renderStep3() {
  renderStats();
  renderView();

  buildSettingsUI(() => {
    cancelBackgroundPrecompute();
    renderAll();
    scheduleBackgroundPrecompute();
  });

  const exportHost = $('#exportHost');
  if (exportHost) {
    exportHost.innerHTML = renderExportHTML();
    bindExportEvents();
  }

  // Rebuild/clean-ui: export filename field (Step 3). The input lives in static
  // HTML, so wire it once; sync its value on every Step 3 render (e.g. after
  // a settings reset). Typing saves to S.exportFilename, which the exporter
  // uses as the file's base name.
  const filenameInput = $('#inputExportFilename');
  if (filenameInput) {
    filenameInput.placeholder = state.settings.title ? `مثال: ${state.settings.title}` : 'مثال: End Blood 30 Qs';
    filenameInput.value = state.settings.exportFilename || '';
    if (!filenameInput.dataset.wired) {
      filenameInput.dataset.wired = '1';
      filenameInput.addEventListener('input', () => {
        state.settings.exportFilename = filenameInput.value;
        saveSettings();
      });
    }
  }

  updateSystemStatusTag();
  updateQualityUI();
  scheduleBackgroundPrecompute();
}

/**
 * Re-parses question and answer inputs and refreshes view and stats.
 */
export function reparse() {
  cancelBackgroundPrecompute();
  const rawInput = $('#raw');
  const keyInput = $('#keyraw');
  if (!rawInput || !keyInput) return;

  const rawVal = rawInput.value;
  const keyVal = keyInput.value;

  try {
    const qTypeMode = state.questionTypeMode || 'auto';
    state.data = parseDocument(rawVal, keyVal, { questionTypeMode: qTypeMode });
    store.set('mq.raw', rawVal);
    store.set('mq.key', keyVal);
    store.set('mq.savedAt', new Date().toISOString());
  } catch (err) {
    console.error('Parsing error:', err);
    showToast('حدث خطأ أثناء معالجة النص');
  }

  renderStats();
  renderView();
  updateSystemStatusTag();
}

/**
 * Syncs raw textarea from current parsed sections in state
 */
function syncFromState() {
  const sections = state.data?.sections || [];
  const lines = [];

  sections.forEach(s => {
    if (s.name) lines.push(`# ${s.name}`);
    s.qs.forEach((q, idx) => {
      lines.push(`${idx + 1}- ${q.stem}`);
      const imgMarker = formatImageMarker(q);
      if (imgMarker) lines.push(imgMarker);
      q.opts.forEach((opt, oIdx) => {
        const letter = 'abcdefgh'[oIdx];
        const isAns = (q.ans === oIdx);
        lines.push(`${letter}) ${opt}${isAns ? ' ✓' : ''}`);
      });
      if (q.expl) lines.push(`Explanation: ${q.expl}`);
      lines.push('');
    });
    lines.push('');
  });

  const fullText = lines.join('\n').trim();
  const rawEl = $('#raw');
  if (rawEl) rawEl.value = fullText;
  reparse();
}

/**
 * Debounced render coordinator
 */
export function renderAll() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => {
    renderView();
  }, 40);
}

/**
 * Renders the active view in the main stage container
 */
export function renderView() {
  const viewContainer = $('#view');
  if (!viewContainer) return;

  viewContainer.onclick = null;
  viewContainer.oninput = null;
  viewContainer.onchange = null;
  viewContainer.onpaste = null;

  const currentView = state.view;

  if (currentView === 'qs' || currentView === 'as' || currentView === 'spaces') {
    const isAnswers = (currentView === 'as');
    const originalSpace = state.settings.essayAnswerSpace;
    if (currentView === 'spaces' && state.settings.essayAnswerSpace === 'none') {
      state.settings.essayAnswerSpace = 'auto';
    }
    viewContainer.innerHTML = renderPagesHTML(isAnswers);
    state.settings.essayAnswerSpace = originalSpace;
    fitZoom();
    // Stored question images load async from IndexedDB: re-render once when
    // any arrive so they appear in the preview (first render is immediate).
    ensureQuestionImages(state.data.sections).then(loaded => {
      if (loaded > 0) renderView();
    }).catch(() => {});
  } else if (currentView === 'edit') {
    viewContainer.innerHTML = renderEditorHTML();
    bindEditorEvents(
      (serializedText) => {
        const rawEl = $('#raw');
        const keyEl = $('#keyraw');
        if (rawEl) rawEl.value = serializedText;
        if (keyEl) keyEl.value = '';
        reparse();
        showToast('تم تحديث نص الأسئلة بنجاح ✓');
      },
      () => {
        renderView();
      },
      viewContainer
    );
  } else if (currentView === 'exp') {
    viewContainer.innerHTML = renderExportHTML();
    bindExportEvents();
  }

  // Update view toggle buttons in toolbar
  $$('#views button').forEach(btn => {
    const isCurrent = btn.dataset.v === currentView;
    btn.setAttribute('aria-pressed', isCurrent ? 'true' : 'false');
  });

  // The floating edit button is only visible on the edit view.
  syncFabVisibility();
}

/**
 * Switches the active view
 */
export function setView(viewName) {
  state.view = viewName;
  renderView();
}

/**
 * Switches to print mode for browser printing
 */
export function printMode(type) {
  const isAnswers = (type === 'as');
  state.view = type;
  renderView();

  setTimeout(() => {
    window.print();
  }, 100);
}

/**
 * Shows in-page confirmation modal (Prompt 2 Part B5b)
 */
export function confirmInPage(title, message, okLabel, cancelLabel) {
  return new Promise((resolve) => {
    const modal = $('#confirmModal');
    const titleEl = $('#confirmTitle');
    const msgEl = $('#confirmMessage');
    const btnOk = $('#btnConfirmOk');
    const btnCancel = $('#btnConfirmCancel');

    if (!modal || !titleEl || !msgEl || !btnOk || !btnCancel) {
      return resolve(window.confirm(`${title}\n\n${message}`));
    }

    titleEl.textContent = title;
    msgEl.textContent = message;
    const prevOkLabel = btnOk.textContent;
    const prevCancelLabel = btnCancel.textContent;
    if (okLabel) btnOk.textContent = okLabel;
    if (cancelLabel) btnCancel.textContent = cancelLabel;
    modal.hidden = false;

    const cleanup = (result) => {
      modal.hidden = true;
      btnOk.onclick = null;
      btnCancel.onclick = null;
      btnOk.textContent = prevOkLabel;
      btnCancel.textContent = prevCancelLabel;
      resolve(result);
    };

    btnOk.onclick = () => cleanup(true);
    btnCancel.onclick = () => cleanup(false);
  });
}

/**
 * Shows an undo toast banner for destructive operations
 */
export function showUndoToast(msg, onUndo) {
  clearTimeout(undoTimer);
  const host = $('#toastHost');
  if (!host) return;

  const toast = document.createElement('div');
  toast.className = 'toast undo-toast';
  toast.innerHTML = `
    <span>${msg}</span>
    <button class="btn sm gold" id="btnUndoAction" style="margin-inline-start: 12px;">تراجع ↩</button>
  `;
  host.appendChild(toast);

  const btn = toast.querySelector('#btnUndoAction');
  if (btn) {
    btn.onclick = () => {
      clearTimeout(undoTimer);
      toast.remove();
      if (onUndo) onUndo();
      showToast('تم التراجع بنجاح ✓');
    };
  }

  undoTimer = setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, 10000);
}

const escapeHtml = (s) => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let currentReviewFile = null;

/**
 * Renders the File Cards list in Step 1 (Part A1)
 */
function renderFileCards() {
  const list = $('#fileCardsList');
  if (!list) return;

  if (currentFiles.length === 0) {
    list.innerHTML = '';
    return;
  }

  list.innerHTML = currentFiles.map((file, idx) => {
    const isFirst = (idx === 0);
    const isLast = (idx === currentFiles.length - 1);
    const sizeKB = (file.size / 1024).toFixed(1);

    let statusBadge = '';
    if (file.status === 'reading') {
      statusBadge = `<span class="file-status reading">جاري القراءة...</span>`;
    } else if (file.status === 'done') {
      statusBadge = `<span class="file-status done">جاهز ✓</span>`;
    } else if (file.status === 'failed') {
      statusBadge = `<span class="file-status failed" title="${escapeHtml(file.errorMessage || '')}">فشل ✕</span>`;
    }

    const progressPercent = file.progress || (file.status === 'done' ? 100 : 0);
    const isImage = (file.extension === 'jpg' || file.extension === 'jpeg' || file.extension === 'png' || file.extension === 'webp');

    return `
      <div class="file-card ${file.status === 'failed' ? 'card-failed' : ''}" data-idx="${idx}">
        <div class="file-card-drag">⋮⋮</div>
        <div class="file-card-icon">${isImage ? '🖼️' : (file.extension === 'pdf' ? '📕' : '📄')}</div>
        <div class="file-card-info">
          <div class="file-card-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</div>
          <div class="file-card-meta">
            <span>${sizeKB} KB</span> • 
            <span>${file.extension.toUpperCase()}</span> • 
            ${statusBadge}
            ${file.statusMessage ? `<span class="file-status-msg">(${escapeHtml(file.statusMessage)})</span>` : ''}
          </div>
          ${file.status === 'reading' ? `
            <div class="file-progress-bar">
              <div class="file-progress-fill" style="width: ${progressPercent}%"></div>
            </div>
          ` : ''}
          ${file.status === 'failed' ? `
            <div class="file-card-error-box">
              <div class="error-msg-text">⚠️ مقدرناش نقرأ الملف ده: ${escapeHtml(file.errorMessage || 'حدث خطأ غير متوقع أثناء معالجة المحرك')}</div>
              <div class="error-actions-row">
                <button type="button" class="btn-card-action retry" data-action="retry" data-idx="${idx}">↺ إعادة المحاولة</button>
                <button type="button" class="btn-card-action paste" data-action="paste-manual" data-idx="${idx}">✍️ الصق النص يدويًا</button>
                <button type="button" class="btn-card-action details" data-action="toggle-details" data-idx="${idx}">تفاصيل الخطأ ▾</button>
              </div>
              <div class="error-details-box" id="errorDetails_${idx}" style="display:none">
                <pre class="error-tech-code">${escapeHtml(file.errorMessage || 'No technical log available')}</pre>
                <button type="button" class="btn-copy-tech-err" data-action="copy-error" data-idx="${idx}">📋 انسخ التفاصيل</button>
              </div>
            </div>
          ` : ''}
          ${(file.status === 'done' && isImage && file._extractedText) ? `
            <div class="ocr-review-hint-row">
              <button type="button" class="btn-card-action review-ocr" data-action="review-ocr" data-idx="${idx}">🔍 راجع وعدّل النص المقروء من الصورة</button>
              <small class="ocr-phone-hint">💡 لو الصورة داكنة (Dark mode)، محرك القراءة عكّس ألوانها تلقائيًا للوصول لأعلى دقة.</small>
            </div>
          ` : ''}
        </div>
        <div class="file-card-actions">
          <button class="btn-file-move" data-action="up" data-idx="${idx}" ${isFirst ? 'disabled' : ''} title="تحريك لأعلى">▲</button>
          <button class="btn-file-move" data-action="down" data-idx="${idx}" ${isLast ? 'disabled' : ''} title="تحريك لأسفل">▼</button>
          <button class="btn-file-remove" data-action="remove" data-idx="${idx}" title="حذف الملف">✕</button>
        </div>
      </div>
    `;
  }).join('');

  // Attach button events
  $$('.btn-file-move, .btn-file-remove, .btn-card-action, .btn-copy-tech-err', list).forEach(btn => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      const action = btn.dataset.action;
      const idx = +btn.dataset.idx;

      if (action === 'up' && idx > 0) {
        const temp = currentFiles[idx];
        currentFiles[idx] = currentFiles[idx - 1];
        currentFiles[idx - 1] = temp;
        await reprocessAllFiles();
      } else if (action === 'down' && idx < currentFiles.length - 1) {
        const temp = currentFiles[idx];
        currentFiles[idx] = currentFiles[idx + 1];
        currentFiles[idx + 1] = temp;
        await reprocessAllFiles();
      } else if (action === 'remove') {
        currentFiles.splice(idx, 1);
        renderFileCards();
        if (currentFiles.length === 0) {
          const rawEl = $('#raw');
          if (rawEl) rawEl.value = '';
          reparse();
          saveImportedFilesRegistry();
        } else {
          await reprocessAllFiles();
        }
      } else if (action === 'retry') {
        await reprocessSingleFile(idx);
      } else if (action === 'paste-manual') {
        const acc = $('#pasteAccordion');
        if (acc) {
          acc.open = true;
          acc.scrollIntoView({ behavior: 'smooth' });
          $('#raw')?.focus();
        }
      } else if (action === 'toggle-details') {
        const detailsBox = document.getElementById(`errorDetails_${idx}`);
        if (detailsBox) {
          detailsBox.style.display = (detailsBox.style.display === 'none') ? 'block' : 'none';
        }
      } else if (action === 'copy-error') {
        const errText = currentFiles[idx]?.errorMessage || '';
        navigator.clipboard?.writeText(errText);
        showToast('تم نسخ تفاصيل الخطأ بنجاح 📋');
      } else if (action === 'review-ocr') {
        openOcrReviewModal(currentFiles[idx]);
      }
    };
  });
}

async function reprocessSingleFile(idx) {
  const fileObj = currentFiles[idx];
  if (!fileObj || !fileObj._rawFile) return;

  fileObj.status = 'reading';
  fileObj.progress = 10;
  fileObj.statusMessage = 'إعادة المحاولة...';
  renderFileCards();

  try {
    await reprocessAllFiles();
  } catch (err) {
    fileObj.status = 'failed';
    fileObj.errorMessage = err.message || 'فشلت القراءة مجددًا';
    renderFileCards();
  }
}

function openOcrReviewModal(fileObj) {
  currentReviewFile = fileObj;
  const modal = $('#ocrReviewModal');
  const imgEl = $('#ocrReviewImg');
  const textEl = $('#ocrExtractedText');
  const badgeEl = $('#ocrConfidenceBadge');

  if (!modal || !fileObj) return;

  if (imgEl && fileObj._rawFile) {
    imgEl.src = URL.createObjectURL(fileObj._rawFile);
  }

  if (textEl) {
    textEl.value = fileObj._extractedText || $('#raw')?.value || '';
  }

  if (badgeEl && fileObj._metadata?.confidence !== undefined) {
    badgeEl.textContent = `دقة القراءة التقديرية: ${Math.round(fileObj._metadata.confidence)}%`;
  }

  modal.hidden = false;
  modal.style.display = 'flex';
}


/**
 * Registry of imported files, persisted in localStorage (key 'mq.files').
 * The live file list (currentFiles) is in-memory only, so without this a
 * file imported in a previous session (and restored via the saved-work
 * banner) would look brand-new on re-upload. Entries are {name, size,
 * lastModified}; the registry always mirrors the live file list after a
 * successful import, and is cleared together with it (Clear All, sample
 * load, deleting the last file).
 */
const IMPORTED_FILES_KEY = 'mq.files';

function loadImportedFilesRegistry() {
  try {
    const raw = store.get(IMPORTED_FILES_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter(e => e && typeof e.name === 'string') : [];
  } catch (e) {
    return [];
  }
}

function saveImportedFilesRegistry() {
  try {
    const list = currentFiles.map(cf => ({
      name: cf.name,
      size: cf.size,
      lastModified: (cf.lastModified !== undefined ? cf.lastModified : (cf._rawFile ? cf._rawFile.lastModified : undefined))
    }));
    store.set(IMPORTED_FILES_KEY, JSON.stringify(list));
  } catch (e) {
    // Registry is best-effort; a failed save must never break the import.
  }
}

/**
 * Reprocesses loaded files after order change or deletion
 */
async function reprocessAllFiles() {
  if (currentFiles.length === 0) return;
  updateSystemStatusTag('READING...', 'warn');

  try {
    const rawFiles = currentFiles.map(cf => cf._rawFile).filter(Boolean);
    const result = await processMultipleFiles(rawFiles);
    lastMergeMessage = result.mergeMessage || '';
    const rawEl = $('#raw');
    if (rawEl) rawEl.value = result.mergedText;

    result.files.forEach(extFile => {
      const match = currentFiles.find(cf => cf.name === extFile.name);
      if (match) {
        match.status = 'done';
        match.statusMessage = 'تم بنجاح ✓';
        match._extractedText = extFile.text;
        match._metadata = extFile.metadata;
      }
    });

    reparse();
    renderFileCards();
    saveImportedFilesRegistry();
  } catch (err) {
    console.error('Reprocess error:', err);
    currentFiles.forEach(cf => {
      if (cf.status === 'reading') {
        cf.status = 'failed';
        cf.errorMessage = err.message || 'حدث خطأ أثناء القراءة';
      }
    });
    renderFileCards();
    showToast('حدث خطأ أثناء قراءة الملفات');
  }
}

/**
 * Handles newly dropped or selected files.
 *
 * Re-import guard: a file whose (normalized) name matches an already-imported
 * file — in the live file list, or in the registry saved from previous
 * sessions — prompts first (Replace the old copy, or Keep both) instead of
 * silently appending a second copy. The prompt reuses confirmInPage, the
 * existing in-page confirmation modal.
 */
async function handleFilesUpload(filesList) {
  if (!filesList || filesList.length === 0) return;

  const validExts = ['.pdf', '.docx', '.txt', '.md', '.csv', '.png', '.jpg', '.jpeg'];
  const newFiles = Array.from(filesList).filter(f => {
    const ext = '.' + f.name.split('.').pop().toLowerCase();
    return validExts.includes(ext);
  });

  if (newFiles.length === 0) {
    showToast('الصيغة غير مدعومة. يدعم: PDF, DOCX, TXT, MD, CSV, صور');
    return;
  }

  const fileObjects = newFiles.map(f => {
    const ext = f.name.split('.').pop().toLowerCase();
    return {
      name: f.name,
      size: f.size,
      lastModified: f.lastModified,
      extension: ext,
      status: 'reading',
      statusMessage: '',
      progress: 0,
      _rawFile: f
    };
  });

  // The live list before this upload (captured before any push, so the
  // match checks below never match the new files against themselves).
  const liveFilesBefore = currentFiles;
  const knownFiles = [...liveFilesBefore, ...loadImportedFilesRegistry()];
  const reimports = fileObjects
    .map(file => ({ file, match: classifyReimport(file, knownFiles) }))
    .filter(r => r.match.matched);

  // Filled in when a re-import is detected: the merged result of just the
  // new files, and whether the new text is appended to the current raw
  // instead of rebuilding it from the file list.
  let newFilesResult = null;
  let appendNewText = false;

  if (reimports.length > 0) {
    // Extract just the new files first: Replace needs their questions
    // (stems) to find the old copy, and the extraction must run before the
    // prompt so the choice applies to fresh text (v3 cache key — a stale
    // pre-v3 cached extraction is never served here).
    updateSystemStatusTag('READING...', 'warn');
    try {
      newFilesResult = await processMultipleFiles(
        fileObjects.map(fo => fo._rawFile),
        (fileName, progress) => {
          const match = fileObjects.find(fo => fo.name === fileName);
          if (match) {
            match.progress = progress.progress || 0;
            match.statusMessage = progress.message || '';
          }
          updateSystemStatusTag(`READING`, 'warn');
        }
      );
    } catch (err) {
      console.error('Re-import extraction error:', err);
      fileObjects.forEach(fo => {
        fo.status = 'failed';
        fo.errorMessage = err.message || 'حدث خطأ أثناء قراءة الملف';
      });
      currentFiles.push(...fileObjects);
      renderFileCards();
      showToast(err.message || 'حدث خطأ أثناء قراءة الملفات');
      updateSystemStatusTag('ERROR', 'warn');
      return;
    }

    newFilesResult.files.forEach(extFile => {
      const match = fileObjects.find(fo => fo.name === extFile.name);
      if (match) {
        match.status = 'done';
        match.statusMessage = 'تم بنجاح ✓';
        match._extractedText = extFile.text;
        match._metadata = extFile.metadata;
      }
    });

    // Stems of the new files' questions, and how many of them already
    // exist — for the prompt text and for the surgical Replace below.
    let newStems = new Set();
    let stemsOk = false;
    try {
      const newDoc = parseDocument(newFilesResult.mergedText, '', { questionTypeMode: state.questionTypeMode || 'auto' });
      newStems = collectQuestionStems(newDoc.sections || []);
      stemsOk = true;
    } catch (e) {
      // A parse failure must not block the import: fall back to the plain
      // rebuild path (Replace then replaces the whole current content).
      newStems = new Set();
    }
    const currentStems = collectQuestionStems(state.data?.sections || []);
    let overlap = 0;
    newStems.forEach(s => { if (currentStems.has(s)) overlap++; });

    const hadLiveMatch = reimports.some(r =>
      liveFilesBefore.some(cf => normalizeFileNameForMatch(cf.name) === normalizeFileNameForMatch(r.file.name))
    );
    // Essay-shaped questions (sub-parts / marks) can't be separated from
    // the raw text by stem — syncFromState would drop their parts — so a
    // registry-only Replace falls back to replacing the whole current
    // content when they are present.
    const hasEssay = (state.data?.sections || []).some(s =>
      (s.qs || []).some(q => (q.parts && q.parts.length) || (q.marks || 0) > 0)
    );
    const names = [...new Set(reimports.map(r => r.file.name))].join('، ');
    const versionNote = reimports.some(r => r.match.kind === 'new-version')
      ? ' (دي نسخة جديدة من الملف — الحجم أو التاريخ مختلف)'
      : '';
    const overlapNote = overlap > 0 ? ` — ${overlap} سؤال منه موجودين دلوقتي` : '';
    let replaceWarning;
    if (hadLiveMatch) {
      replaceWarning = 'الاستبدال هيمسح النسخة القديمة من الملف ده بس — وأي تعديلات عملتها على أسئلتها هتضيع — ويحط الجديدة مكانها. باقي الملفات مش هتتأثر.';
    } else if (hasEssay) {
      replaceWarning = 'الاستبدال هيمسح الشغل الحالي كله ويحط الملف الجديد مكانه، لأن المحتوى الحالي فيه أسئلة مقالية مينفعش نفصل النسخة القديمة منها.';
    } else {
      replaceWarning = 'الاستبدال هيمسح النسخة القديمة من الملف ده — وأي تعديلات عملتها على أسئلتها هتضيع — ويحط الجديدة مكانها. باقي الشغل المحفوظ مش هيتأثر.';
    }
    const replace = await confirmInPage(
      'الملف موجود قبل كده',
      `الملف "${names}" اتستورد قبل كده${versionNote}${overlapNote}. ${replaceWarning} الاحتفاظ بالنسختين هيضيف الأسئلة تاني وهتظهر كمكررات.`,
      'استبدال',
      'الاحتفاظ بالنسختين'
    );

    if (replace) {
      // 1) Drop the matched entries from the live file list, so the old
      //    copy contributes no text to the rebuilt import.
      const matchedNames = new Set(reimports.map(r => normalizeFileNameForMatch(r.file.name)));
      currentFiles = liveFilesBefore.filter(cf => !matchedNames.has(normalizeFileNameForMatch(cf.name)));
      // 2) When the old copy only lives in restored saved work (no live
      //    file entry) and the content is plain MCQ, remove its questions
      //    by stem so the rest of the saved work survives. Otherwise the
      //    rebuild below replaces the whole current content (as warned).
      if (!hadLiveMatch && stemsOk && !hasEssay) {
        const cleaned = removeQuestionsByStems(state.data?.sections || [], newStems);
        state.data = { ...(state.data || {}), sections: cleaned.sections };
        syncFromState();
        appendNewText = true;
      }
    } else if (!hadLiveMatch) {
      // Keep both, registry-only: the normal rebuild would discard the
      // restored content, so the new text is appended to it instead.
      appendNewText = true;
    }
  }

  currentFiles.push(...fileObjects);
  renderFileCards();
  updateSystemStatusTag(`READING 1/${fileObjects.length}`, 'warn');

  try {
    let result;
    if (appendNewText) {
      // #raw already holds the current content (cleaned on surgical
      // Replace, untouched on Keep both); append the freshly extracted
      // new text to it.
      result = newFilesResult;
      lastMergeMessage = result.mergeMessage || '';
      const rawEl = $('#raw');
      const baseText = (rawEl?.value || '').trim();
      if (rawEl) rawEl.value = baseText ? `${baseText}\n\n\n${result.mergedText}` : result.mergedText;
    } else {
      const rawFiles = currentFiles.map(cf => cf._rawFile).filter(Boolean);
      result = await processMultipleFiles(rawFiles, (fileName, progress) => {
        const match = currentFiles.find(cf => cf.name === fileName);
        if (match) {
          match.progress = progress.progress || 0;
          match.status = (progress.status === 'done') ? 'done' : (progress.status === 'failed' ? 'failed' : 'reading');
          match.statusMessage = progress.message || '';
          if (progress.status === 'failed') {
            match.errorMessage = progress.message || 'فشلت القراءة';
          }
          renderFileCards();
        }
        updateSystemStatusTag(`READING`, 'warn');
      });

      // Store extracted text onto file objects for OCR review
      result.files.forEach(extFile => {
        const match = currentFiles.find(cf => cf.name === extFile.name);
        if (match) {
          match.status = 'done';
          match.statusMessage = 'تم بنجاح ✓';
          match._extractedText = extFile.text;
          match._metadata = extFile.metadata;
        }
      });

      lastMergeMessage = result.mergeMessage || '';

      const rawEl = $('#raw');
      if (rawEl) {
        rawEl.value = result.mergedText;
      }
    }

    reparse();
    renderFileCards();
    saveImportedFilesRegistry();

    const totalQs = state.data?.sections?.reduce((sum, s) => sum + s.qs.length, 0) || 0;
    showToast(`تم استخراج ${totalQs} سؤال بنجاح ✓`);

    // Advance to Step 2
    setStep(2);
  } catch (err) {
    console.error('File import error:', err);
    currentFiles.forEach(cf => {
      if (cf.status === 'reading') {
        cf.status = 'failed';
        cf.errorMessage = err.message || 'حدث خطأ أثناء قراءة الملف';
      }
    });
    renderFileCards();
    showToast(err.message || 'حدث خطأ أثناء قراءة الملفات');
    updateSystemStatusTag('ERROR', 'warn');
  }
}

/**
 * Loads sample question bank
 */
function loadSample() {
  const rawTextarea = $('#raw');
  const keyTextarea = $('#keyraw');
  if (rawTextarea) rawTextarea.value = SAMPLE_TEXT;
  if (keyTextarea) keyTextarea.value = '';
  currentFiles = [];
  saveImportedFilesRegistry();
  renderFileCards();
  reparse();
  setView('qs');
  showToast('تم تحميل أسئلة تجريبية جاهزة ✓');
}

/**
 * Initializes the entire application
 */
export function init() {
  const rawTextarea = $('#raw');
  const keyTextarea = $('#keyraw');

  // Build settings form
  buildSettingsUI(() => {
    renderAll();
  });

  // Sync custom logo from IndexedDB if previously uploaded
  syncLogoFromIDB((customLogo) => {
    buildSettingsUI(() => {
      renderAll();
    });
    renderAll();
  });

  // Restore saved input or default sample
  const savedRaw = store.get('mq.raw');
  const savedKey = store.get('mq.key');

  if (rawTextarea) {
    rawTextarea.value = (savedRaw !== null) ? savedRaw : SAMPLE_TEXT;
  }
  if (keyTextarea) {
    keyTextarea.value = (savedKey !== null) ? savedKey : '';
  }

  // Initial parse
  reparse();

  // Render footer social links from links.js
  renderFooterSocialLinks();

  // Recovery banner check (Prompt 2 Part B5b)
  if (savedRaw && savedRaw.length > 50 && savedRaw !== SAMPLE_TEXT) {
    const banner = $('#recoveryBanner');
    const recText = $('#recoveryText');
    const totalQs = state.data?.sections?.reduce((sum, s) => sum + s.qs.length, 0) || 0;
    if (banner && recText) {
      recText.textContent = `وجدنا عملاً سابقًا محفوظًا (${totalQs} سؤال). تحب تكمّل عليه؟`;
      banner.hidden = false;

      $('#btnRecover')?.addEventListener('click', () => {
        banner.hidden = true;
        setStep(2);
        showToast('تم استرجاع شغلك السابق بنجاح ✓');
      });

      $('#btnDismissRecover')?.addEventListener('click', () => {
        banner.hidden = true;
      });
    }
  }

  // Stepper Nav Click Events
  $$('.step-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      setStep(+btn.dataset.step);
    });
  });

  // Next / Back Flow Buttons
  $('#btnStep1Next')?.addEventListener('click', () => setStep(2));
  $('#btnStep2Back')?.addEventListener('click', () => setStep(1));
  $('#btnStep2BackTop')?.addEventListener('click', () => setStep(1));
  $('#btnStep2Next')?.addEventListener('click', () => setStep(3));
  $('#btnStep2NextTop')?.addEventListener('click', () => setStep(3));
  $('#btnStep3Back')?.addEventListener('click', () => setStep(2));

  // Big Download Buttons in Step 3
  $('#btnPrintQBig')?.addEventListener('click', () => {
    downloadDirectPDF('qs');
  });

  $('#btnPrintABig')?.addEventListener('click', () => {
    downloadDirectPDF('as');
  });

  $('#btnPrintBoth')?.addEventListener('click', () => {
    downloadDirectPDF('both');
  });

  // Quality selector pills (Prompt 7)
  $('#exportQualityGroup')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.btn-quality-pill');
    if (!btn) return;
    const q = btn.dataset.quality;
    if (q) setExportQuality(q);
  });

  // Fallback to classic browser print dialog
  $('#btnBrowserPrintFallback')?.addEventListener('click', () => {
    printMode('qs');
  });

  // Custom Page Range & Page Exclusion Management (Prompt 9)
  const updateExcludedPagesUI = () => {
    const badge = $('#customPagesSummaryBadge');
    const statusText = $('#excludedInfoStatus');
    const inp = $('#inputExcludedPages');
    const count = state.excludedPages ? state.excludedPages.size : 0;

    if (badge) {
      if (count === 0) {
        badge.textContent = 'الكل جاهز للتحميل';
        badge.classList.remove('has-excluded');
      } else {
        badge.textContent = `مستبعد ${count} صفحات`;
        badge.classList.add('has-excluded');
      }
    }

    if (statusText) {
      if (count === 0) {
        statusText.textContent = '✅ لا توجد صفحات مستبعدة حالياً. يمكنك أيضاً الضغط على أيقونة 🗑️ أعلى أي ورقة في المعاينة لحذفها بنقرة واحدة.';
      } else {
        const sorted = Array.from(state.excludedPages).sort((a, b) => a - b);
        statusText.textContent = `🚫 الصفحات المستبعدة من الطباعة والـ PDF: [${sorted.join(', ')}] (إجمالي: ${count} صفحات).`;
      }
    }

    if (inp && state.excludedPages) {
      const sorted = Array.from(state.excludedPages).sort((a, b) => a - b);
      inp.value = sorted.length ? sorted.join(', ') : '';
    }
  };

  $('#btnToggleCustomPages')?.addEventListener('click', () => {
    const body = $('#customPagesBody');
    const btn = $('#btnToggleCustomPages');
    if (!body || !btn) return;
    const isHidden = body.hidden;
    body.hidden = !isHidden;
    btn.setAttribute('aria-expanded', isHidden ? 'true' : 'false');
    const span = btn.querySelector('span');
    if (span) span.textContent = isHidden ? 'إخفاء الخيارات ▴' : 'تحديد الصفحات ▾';
  });

  $('#btnDownloadCustomRange')?.addEventListener('click', () => {
    const rangeVal = $('#inputCustomPageRange')?.value?.trim();
    const mode = (state.view === 'as') ? 'as' : 'qs';
    if (!rangeVal || rangeVal.toLowerCase() === 'all') {
      downloadDirectPDF(mode);
    } else {
      downloadDirectPDF(mode, { pageRange: rangeVal });
    }
  });

  $('#quickRangeChips')?.addEventListener('click', (e) => {
    const chip = e.target.closest('.btn-range-chip');
    if (!chip) return;
    const range = chip.dataset.range;
    const inp = $('#inputCustomPageRange');
    const status = $('#rangeInfoStatus');
    if (inp) {
      if (range === 'all') {
        inp.value = '';
        if (status) status.textContent = 'سيتم تحميل كافة الصفحات المتاحة.';
      } else {
        inp.value = range;
        if (status) status.textContent = `سيتم تحميل الصفحات: ${range} فقط.`;
      }
    }
  });

  $('#btnApplyExcludedPages')?.addEventListener('click', () => {
    const val = $('#inputExcludedPages')?.value?.trim();
    if (!val) {
      restoreAllPages();
      showToast('تم إلغاء استبعاد الصفحات ✓');
    } else {
      const pages = parsePageRange(val);
      setExcludedPages(pages);
      showToast(`تم استبعاد الصفحات: ${pages.join(', ')} ✓`);
    }
    updateExcludedPagesUI();
    renderView();
  });

  $('#btnResetExcludedPages')?.addEventListener('click', () => {
    restoreAllPages();
    updateExcludedPagesUI();
    renderView();
    showToast('تم استعادة كافة الصفحات المستبعدة ✓');
  });

  // Event delegation on view container for page-level actions
  $('#view')?.addEventListener('click', (e) => {
    // Floating edit (Option B): "edit on the page" — the ✏️ button on a
    // sheet's toolbar toggles edit mode for that sheet; clicks on texts
    // jump to their editor card (questions) or open the quick-edit panel
    // (cover title / header / footer). Falls through to the download /
    // exclude handlers below when the click hit nothing editable.
    const editPageBtn = e.target.closest('[data-fab-edit-page]');
    if (editPageBtn) {
      togglePageEditMode(editPageBtn.closest('.page'));
      return;
    }
    const editingPage = e.target.closest('.page.fab-editing');
    if (editingPage && handlePageEditClick(e, editingPage)) return;

    const dlBtn = e.target.closest('[data-download-page]');
    if (dlBtn) {
      const pNum = parseInt(dlBtn.dataset.downloadPage, 10);
      if (pNum) {
        const mode = (state.view === 'as') ? 'as' : 'qs';
        downloadDirectPDF(mode, { singlePage: pNum });
      }
      return;
    }

    const toggleBtn = e.target.closest('[data-toggle-page]');
    if (toggleBtn) {
      const pNum = parseInt(toggleBtn.dataset.togglePage, 10);
      if (pNum) {
        const isNowExcluded = togglePageExclusion(pNum);
        updateExcludedPagesUI();
        renderView();
        showToast(isNowExcluded ? `تم استبعاد صفحة ${pNum} من ملف الـ PDF 🗑️` : `تمت استعادة صفحة ${pNum} للـ PDF ✓`);
      }
      return;
    }
  });

  // Floating edit navigation (CustomEvents from floatingEdit.js — it never
  // imports main.js, so jumps round-trip through the document: the card
  // may live in the other step's editor, so switch the view first, then
  // jump after the re-render).
  document.addEventListener('fab:goto-preview', () => {
    setStep(3);
    setView('qs');
  });
  document.addEventListener('fab:jump-to-question', (e) => {
    const d = (e.detail || {});
    if (!d.qid && (d.s == null || d.q == null)) return;
    if (!document.getElementById('step3')?.hidden) setView('edit');
    else setStep(2);
    setTimeout(() => { jumpToQuestion(d.qid || '', null, { s: d.s, q: d.q }); }, 90);
  });
  document.addEventListener('fab:jump-to-section', (e) => {
    const s = e.detail && e.detail.s;
    if (s == null) return;
    if (!document.getElementById('step3')?.hidden) setView('edit');
    else setStep(2);
    setTimeout(() => { jumpToSection(s); }, 90);
  });
  document.addEventListener('fab:settings-changed', () => {
    renderAll();
  });

  // Drop Zone Drag & Drop and File Selection
  const dropZone = $('#dropZone');
  const fileInput = $('#fileInput');
  const btnBrowse = $('#btnBrowseFiles');

  if (dropZone && fileInput) {
    btnBrowse?.addEventListener('click', (e) => {
      e.stopPropagation();
      fileInput.click();
    });

    dropZone.addEventListener('click', () => {
      fileInput.click();
    });

    dropZone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInput.click();
      }
    });

    fileInput.addEventListener('change', (e) => {
      handleFilesUpload(e.target.files);
      fileInput.value = '';
    });

    // Mobile Camera Capture Support (Prompt 6 Section 4)
    const cameraInput = $('#cameraInput');
    const btnCaptureCamera = $('#btnCaptureCamera');
    btnCaptureCamera?.addEventListener('click', (e) => {
      e.stopPropagation();
      cameraInput?.click();
    });
    cameraInput?.addEventListener('change', (e) => {
      handleFilesUpload(e.target.files);
      cameraInput.value = '';
    });

    ['dragenter', 'dragover'].forEach(eventName => {
      dropZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropZone.classList.add('dragover');
      });
    });

    ['dragleave', 'drop'].forEach(eventName => {
      dropZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropZone.classList.remove('dragover');
      });
    });

    dropZone.addEventListener('drop', (e) => {
      const dt = e.dataTransfer;
      if (dt && dt.files && dt.files.length > 0) {
        handleFilesUpload(dt.files);
      }
    });

    // Support dropping files anywhere on window
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      if (e.target.closest('#dropZone')) return;
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        handleFilesUpload(e.dataTransfer.files);
      }
    });
  }

  // Textarea input debouncing (250ms)
  const onInputDebounced = () => {
    clearTimeout(parseTimer);
    parseTimer = setTimeout(reparse, 250);
  };

  rawTextarea?.addEventListener('input', onInputDebounced);
  keyTextarea?.addEventListener('input', onInputDebounced);

  // Rich paste detection for red colored text
  rawTextarea?.addEventListener('paste', (e) => {
    const cd = e.clipboardData;
    if (!cd) return;
    const html = cd.getData('text/html');
    if (!html) return;

    const red = richLines(html);
    if (red.length > 0) {
      e.preventDefault();
      const plain = cd.getData('text/plain') || '';
      const textLines = plain.split('\n');

      red.forEach(target => {
        const targetClean = target.replace(/[^a-z0-9]/gi, '').toLowerCase();
        for (let i = 0; i < textLines.length; i++) {
          const lineClean = textLines[i].replace(/[^a-z0-9]/gi, '').toLowerCase();
          if (lineClean.length > 3 && lineClean.includes(targetClean)) {
            if (!textLines[i].includes('✓') && !textLines[i].includes('*')) {
              textLines[i] = textLines[i].trimEnd() + ' ✓';
            }
          }
        }
      });

      const updatedText = textLines.join('\n');
      document.execCommand('insertText', false, updatedText);
      showToast(`تم اكتشاف ${red.length} إجابة صحيحة باللون الأحمر تلقائيًا ✓`);
    }
  });

  // View Switching (Toolbar buttons)
  $$('#views button').forEach(btn => {
    btn.addEventListener('click', () => setView(btn.dataset.v));
  });

  // Studio View Mode Toggle (Side-by-Side vs Stacked)
  const btnSideBySide = $('#btnStudioSideBySide');
  const btnStacked = $('#btnStudioStacked');
  const studioWrap = $('#step3Studio');

  const setStudioMode = (mode) => {
    if (!studioWrap) return;
    if (mode === 'stacked') {
      studioWrap.classList.remove('mode-split');
      studioWrap.classList.add('mode-stacked');
      btnSideBySide?.classList.remove('active');
      btnStacked?.classList.add('active');
    } else {
      studioWrap.classList.add('mode-split');
      studioWrap.classList.remove('mode-stacked');
      btnSideBySide?.classList.add('active');
      btnStacked?.classList.remove('active');
    }
    store.set('mq.studioMode', mode);
    setTimeout(() => fitZoom(), 50);
  };

  btnSideBySide?.addEventListener('click', () => setStudioMode('split'));
  btnStacked?.addEventListener('click', () => setStudioMode('stacked'));

  const savedStudioMode = store.get('mq.studioMode') || 'split';
  setStudioMode(savedStudioMode);

  // Question Type Mode Radio Buttons (Auto / All MCQ / All Essay)
  $$('input[name="qTypeMode"]').forEach(radio => {
    radio.addEventListener('change', () => {
      state.questionTypeMode = radio.value;
      reparse();
      showToast(`تم تغيير وضع الأسئلة إلى: ${radio.value === 'auto' ? 'تلقائي' : (radio.value === 'mcq' ? 'كله اختيار من متعدد' : 'كله مقالي')}`);
    });
  });

  // Paper View 3-Way Toggle (Questions / Answers / Spaces)
  $$('#paperViewToggle button').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('#paperViewToggle button').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const viewMode = btn.dataset.view;
      state.view = viewMode;
      renderView();
    });
  });

  // Print Buttons
  $('#btnPrintQ')?.addEventListener('click', () => printMode('qs'));
  $('#btnPrintA')?.addEventListener('click', () => printMode('as'));

  // Header Actions
  $('#btnSample')?.addEventListener('click', () => {
    loadSample();
    setStep(2);
  });

  // Clear Action Handler (Used by both Header and Footer CTA)
  const handleClearAll = async () => {
    const ok = await confirmInPage(
      'مسح جميع الأسئلة والمفاتيح',
      'هل أنت متأكد من مسح جميع النصوص والبدء من جديد؟ يمكنك التراجع خلال 10 ثوانٍ.'
    );
    if (ok) {
      const prevRaw = rawTextarea ? rawTextarea.value : '';
      const prevKey = keyTextarea ? keyTextarea.value : '';
      lastDeletedData = { raw: prevRaw, key: prevKey };

      if (rawTextarea) rawTextarea.value = '';
      if (keyTextarea) keyTextarea.value = '';
      currentFiles = [];
      saveImportedFilesRegistry();
      renderFileCards();
      reparse();
      setStep(1);

      showUndoToast('تم مسح الكل بنجاح', () => {
        if (lastDeletedData) {
          if (rawTextarea) rawTextarea.value = lastDeletedData.raw;
          if (keyTextarea) keyTextarea.value = lastDeletedData.key;
          reparse();
        }
      });
    }
  };

  $('#btnClear')?.addEventListener('click', handleClearAll);
  $('#btnFooterNewSheet')?.addEventListener('click', handleClearAll);

  // Footer Links
  $('#footerHelpLink')?.addEventListener('click', (e) => {
    e.preventDefault();
    showHelpModal();
  });

  $('#footerSampleLink')?.addEventListener('click', (e) => {
    e.preventDefault();
    loadSample();
    setStep(2);
  });

  // Help Modal & First-Visit Tour (Prompt 3 Bug A Fix)
  const helpModal = $('#helpModal');
  const hideHelpModal = () => {
    if (!helpModal) return;
    try {
      helpModal.hidden = true;
      helpModal.style.display = 'none';
      store.set('mq.tourSeen', 'true');
    } catch (e) {
      console.warn('Error closing help modal:', e);
      helpModal.style.display = 'none';
    }
  };

  const showHelpModal = () => {
    if (!helpModal) return;
    helpModal.hidden = false;
    helpModal.style.display = 'flex';
  };

  // Show intro modal on first visit (never seen before)
  let tourSeen = false;
  try {
    tourSeen = (store.get('mq.tourSeen') === 'true');
  } catch (e) {
    console.warn('Storage disabled:', e);
  }

  if (!tourSeen && helpModal) {
    showHelpModal();
  }

  $('#btnHelp')?.addEventListener('click', showHelpModal);
  $('#btnCloseHelp')?.addEventListener('click', hideHelpModal);
  $('#btnCloseHelpX')?.addEventListener('click', hideHelpModal);

  // Close on Escape key
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && helpModal && !helpModal.hidden && helpModal.style.display !== 'none') {
      hideHelpModal();
    }
  });

  // Close when clicking outside modal box
  helpModal?.addEventListener('click', (e) => {
    if (e.target === helpModal) {
      hideHelpModal();
    }
  });

  // OCR Review Modal Events (Prompt 8 Section 5)
  const ocrModal = $('#ocrReviewModal');
  const closeOcrReview = () => {
    if (ocrModal) {
      ocrModal.hidden = true;
      ocrModal.style.display = 'none';
    }
  };

  $('#btnCloseOcrReviewX')?.addEventListener('click', closeOcrReview);
  $('#btnCancelOcrReview')?.addEventListener('click', closeOcrReview);

  $('#btnApplyOcrReview')?.addEventListener('click', () => {
    const textEl = $('#ocrExtractedText');
    if (textEl && currentReviewFile) {
      currentReviewFile._extractedText = textEl.value;
      const rawEl = $('#raw');
      if (rawEl) {
        rawEl.value = textEl.value;
      }
      reparse();
      showToast('تم اعتماد النص وتحديث الأسئلة بنجاح ✓');
    }
    closeOcrReview();
  });

  $('#btnOcrRerunEnhanced')?.addEventListener('click', async () => {
    if (!currentReviewFile || !currentReviewFile._rawFile) return;
    showToast('جاري إعادة القراءة بالوضع المحسّن...');
    try {
      const { recognizeImage } = await import('./src/import/ocr.js');
      const res = await recognizeImage(currentReviewFile._rawFile, null, { mode: 'dark' });
      currentReviewFile._extractedText = res.text;
      const textEl = $('#ocrExtractedText');
      if (textEl) textEl.value = res.text;
      const badgeEl = $('#ocrConfidenceBadge');
      if (badgeEl) badgeEl.textContent = `دقة القراءة المحسّنة: ${Math.round(res.confidence)}%`;
      showToast('اكتملت القراءة المحسّنة ✓');
    } catch (e) {
      showToast(e.message || 'فشلت القراءة المحسّنة');
    }
  });

  // OCR Debug Panel (?debug=1 or Ctrl+Shift+D) (Prompt 8 Section 6)
  const debugModal = $('#ocrDebugModal');
  const showDebugModal = async () => {
    if (!debugModal) return;
    const { getTesseractConfig } = await import('./src/import/ocr.js');
    const config = getTesseractConfig();
    const contentEl = $('#ocrDebugContent');
    if (contentEl) {
      const swActive = !!navigator.serviceWorker?.controller;
      contentEl.textContent = `=== MEDSCOPE OCR & HOSTING DEBUG ===\n` +
        `Current URL: ${window.location.href}\n` +
        `Base Origin: ${window.location.origin}\n` +
        `Worker Path: ${config.workerPath}\n` +
        `Core Path:   ${config.corePath}\n` +
        `Lang Path:   ${config.langPath}\n` +
        `SW Active:   ${swActive}\n` +
        `SW Cache:    medscope-v8-obsidian-studio\n` +
        `Loaded Files: ${currentFiles.length}\n` +
        JSON.stringify(currentFiles.map(f => ({ name: f.name, status: f.status, msg: f.statusMessage, err: f.errorMessage })), null, 2);
    }
    debugModal.hidden = false;
    debugModal.style.display = 'flex';
  };

  const closeDebugModal = () => {
    if (debugModal) {
      debugModal.hidden = true;
      debugModal.style.display = 'none';
    }
  };

  $('#btnCloseDebugX')?.addEventListener('click', closeDebugModal);
  $('#btnCloseDebug')?.addEventListener('click', closeDebugModal);

  $('#btnCopyDebugInfo')?.addEventListener('click', () => {
    const text = $('#ocrDebugContent')?.textContent || '';
    navigator.clipboard?.writeText(text);
    showToast('تم نسخ بيانات الفحص بنجاح 📋');
  });

  $('#btnClearOcrCache')?.addEventListener('click', async () => {
    if (confirm('هل تريد مسح كاش المتصفح وإعادة التحميل؟')) {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
      if (navigator.serviceWorker) {
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const reg of regs) await reg.unregister();
      }
      window.location.reload();
    }
  });

  if (window.location.search.includes('debug=1')) {
    setTimeout(showDebugModal, 600);
  }

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && (e.key === 'D' || e.key === 'd')) {
      e.preventDefault();
      showDebugModal();
    }
  });

  // Theme Toggle Button
  $('#btnTheme')?.addEventListener('click', () => {
    const root = document.documentElement;
    const isDark = (root.dataset.theme === 'dark') || (!root.dataset.theme && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    const newTheme = isDark ? 'light' : 'dark';
    root.dataset.theme = newTheme;
    store.set('mq.theme', newTheme);
  });

  const savedTheme = store.get('mq.theme');
  if (savedTheme) {
    document.documentElement.dataset.theme = savedTheme;
  }

  // Window Resize & Print Events
  window.addEventListener('resize', fitZoom);

  window.addEventListener('beforeprint', () => {
    const wrap = $('#pagesWrap');
    if (wrap) wrap.style.setProperty('--z', '1');
  });

  window.addEventListener('afterprint', () => {
    fitZoom();
  });

  // Mobile Bottom Sheet Toggle (Prompt 6 Section 4)
  const btnMobileSheet = $('#btnMobileToggleSheet');
  const studioSidebar = $('#studioSidebar');
  btnMobileSheet?.addEventListener('click', () => {
    if (studioSidebar) {
      studioSidebar.classList.toggle('sheet-open');
    }
  });

  // Mobile Floating Zoom Controls (Prompt 6 Section 4)
  const updateMobileZoomDisplay = () => {
    const lbl = $('#mobileZoomLevel');
    if (lbl) {
      const z = Math.round((state.settings?.zoom || 1) * 100);
      lbl.textContent = `${z}%`;
    }
  };

  $('#btnMobileZoomIn')?.addEventListener('click', () => {
    const cur = state.settings.zoom || 1;
    const next = Math.min(2.5, +(cur + 0.15).toFixed(2));
    state.settings.zoom = next;
    const wrap = $('#pagesWrap');
    if (wrap) wrap.style.setProperty('--z', next.toString());
    updateMobileZoomDisplay();
  });

  $('#btnMobileZoomOut')?.addEventListener('click', () => {
    const cur = state.settings.zoom || 1;
    const next = Math.max(0.3, +(cur - 0.15).toFixed(2));
    state.settings.zoom = next;
    const wrap = $('#pagesWrap');
    if (wrap) wrap.style.setProperty('--z', next.toString());
    updateMobileZoomDisplay();
  });

  $('#btnMobileZoomFit')?.addEventListener('click', () => {
    fitZoom();
    updateMobileZoomDisplay();
  });

  // In-App Browser Detection (Telegram, Instagram, Facebook) (Prompt 6 Section 4)
  const ua = navigator.userAgent || '';
  const isInApp = /FBAN|FBAV|Instagram|Telegram|Line|WhatsApp/i.test(ua);
  if (isInApp) {
    const inAppBanner = $('#inAppBanner');
    if (inAppBanner) inAppBanner.hidden = false;
    $('#btnCopyInAppLink')?.addEventListener('click', () => {
      if (navigator.clipboard) {
        navigator.clipboard.writeText(window.location.href);
      }
      showToast('تم نسخ الرابط! افتحه في متصفح خارجي (Chrome أو Safari) ✓');
    });
  }

  // Register Service Worker with Idle Background Caching (Prompt 6 Section 1)
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      reg.update();

      reg.addEventListener('updatefound', () => {
        const installingWorker = reg.installing;
        if (installingWorker) {
          installingWorker.addEventListener('statechange', () => {
            if (installingWorker.state === 'installed' && navigator.serviceWorker.controller) {
              console.log('New Medscope update installed, reloading for fresh assets...');
              window.location.reload();
            }
          });
        }
      });

      const offlineTag = $('#offlineCacheTag');
      const offlineText = $('#offlineCacheText');
      const showOfflineStatus = (text) => {
        if (offlineTag && offlineText) {
          offlineTag.style.display = 'inline-flex';
          offlineText.textContent = text;
        }
      };

      if (store.get('mq.offlineCached') === 'true') {
        showOfflineStatus('جاهز للعمل بدون نت ✓');
      }

      // Schedule background caching only during idle periods, unless on saveData
      const triggerBackgroundCache = () => {
        const conn = navigator.connection;
        if (conn && (conn.saveData || conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g')) {
          return;
        }
        if (store.get('mq.offlineCached') === 'true') return;
        if (reg.active) {
          reg.active.postMessage({ type: 'START_BACKGROUND_PRECACHE' });
        }
      };

      if ('requestIdleCallback' in window) {
        window.requestIdleCallback(triggerBackgroundCache, { timeout: 4000 });
      } else {
        setTimeout(triggerBackgroundCache, 2500);
      }
    }).catch((err) => {
      console.warn('Service worker registration failed:', err);
    });

    navigator.serviceWorker.addEventListener('message', (event) => {
      if (!event.data) return;
      const offlineTag = $('#offlineCacheTag');
      const offlineText = $('#offlineCacheText');
      if (event.data.type === 'OFFLINE_CACHE_PROGRESS') {
        if (offlineTag && offlineText) {
          offlineTag.style.display = 'inline-flex';
          offlineText.textContent = `جاري تجهيز الموقع للعمل بدون نت ${event.data.percent}%`;
        }
      } else if (event.data.type === 'OFFLINE_CACHE_COMPLETE') {
        store.set('mq.offlineCached', 'true');
        if (offlineTag && offlineText) {
          offlineTag.style.display = 'inline-flex';
          offlineText.textContent = 'جاهز للعمل بدون نت ✓';
        }
      }
    });
  }

  // Floating edit button (Option A): mounted once at body level so its
  // position:fixed is relative to the viewport, not the glass editor card
  // (whose backdrop-filter made it scroll away with the content).
  mountFab();
  setFabUpdateHandler(() => {
    if (activeStep === 2) renderStep2();
    else if (activeStep === 3) renderView();
  });
  syncFabVisibility();
}

// Start app on DOMContentLoaded
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}
