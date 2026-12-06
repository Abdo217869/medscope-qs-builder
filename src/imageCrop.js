// src/imageCrop.js - Canva-like crop for question images (floating edit).
//
// The crop works on the stored image record (IndexedDB `qimg_<id>`) — the
// same record docx import creates (PR #3) — so imported images crop exactly
// like attached ones. Cropping is non-destructive: a cropped record keeps
// `origId` pointing at the un-cropped base record, so "reset" restores the
// original and a later crop always starts from the original, never from a
// crop of a crop. (That is how the black VectorStock credit bar can be cut
// off the Q6 thymus image: crop from the original, the bar is gone, and the
// original stays available via "استعادة الأصل".)

import { setAsset, getAsset } from './idb.js';
import {
  QIMG_MAX_SIDE,
  cacheQuestionImageRecord,
  generateQuestionImageId,
  getQuestionImageRecord,
  imageIdFromRef,
  imageRefFromId,
  questionImageKey,
  removeQuestionImageByRef
} from './questionImages.js';

export const CROP_ASPECTS = [
  { key: 'free', label: 'حر', ratio: 0 },
  { key: '1:1', label: 'مربع 1:1', ratio: 1 },
  { key: '4:3', label: '4:3', ratio: 4 / 3 },
  { key: '3:2', label: '3:2', ratio: 3 / 2 },
  { key: '16:9', label: '16:9', ratio: 16 / 9 }
];

export const CROP_MIN_PX = 16;

/** Clamp a crop rect ({x, y, w, h}, natural px) inside the image bounds. */
export function clampCropRect(rect, imgW, imgH, min = CROP_MIN_PX) {
  const m = Math.max(1, Math.min(min, Math.min(imgW, imgH)));
  let x = Number.isFinite(rect && rect.x) ? rect.x : 0;
  let y = Number.isFinite(rect && rect.y) ? rect.y : 0;
  let w = Number.isFinite(rect && rect.w) ? rect.w : imgW;
  let h = Number.isFinite(rect && rect.h) ? rect.h : imgH;
  w = Math.max(m, Math.min(w, imgW));
  h = Math.max(m, Math.min(h, imgH));
  x = Math.max(0, Math.min(x, imgW - w));
  y = Math.max(0, Math.min(y, imgH - h));
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/**
 * Refit a rect to an aspect ratio (0 = free, unchanged): the largest
 * ratio-conforming rect that fits INSIDE the given rect, keeping its centre.
 * The result is clamped inside the image.
 */
export function fitAspectRect(rect, ratio, imgW, imgH) {
  if (!ratio) return clampCropRect(rect, imgW, imgH);
  const c = clampCropRect(rect, imgW, imgH);
  let w = c.w;
  let h = Math.round(w / ratio);
  if (h > c.h) {
    h = c.h;
    w = Math.round(h * ratio);
  }
  const cx = c.x + c.w / 2;
  const cy = c.y + c.h / 2;
  return clampCropRect({ x: cx - w / 2, y: cy - h / 2, w, h }, imgW, imgH);
}

/** Scale a rect by a factor (natural px <-> display px). */
export function scaleRect(rect, scale) {
  return {
    x: rect.x * scale,
    y: rect.y * scale,
    w: rect.w * scale,
    h: rect.h * scale
  };
}

/** Full-image rect for a record. */
export function fullCropRect(record) {
  return { x: 0, y: 0, w: record.width || 0, h: record.height || 0 };
}

function loadImageDataUrl(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('تعذّر فتح الصورة للقص'));
    img.src = dataUrl;
  });
}

/**
 * Crops a stored image record to `rect` (natural px) and stores the result
 * as a NEW record (fresh id, so the PDF export cache hash changes). The new
 * record keeps `origId` pointing at the un-cropped base record.
 */
export async function cropQuestionImageRecord(baseRecord, rect) {
  if (!baseRecord || !baseRecord.dataUrl) throw new Error('الصورة غير موجودة');
  const img = await loadImageDataUrl(baseRecord.dataUrl);
  const natW = img.naturalWidth || img.width || baseRecord.width || 0;
  const natH = img.naturalHeight || img.height || baseRecord.height || 0;
  if (!natW || !natH) throw new Error('تعذّر قراءة أبعاد الصورة');
  const r = clampCropRect(rect, natW, natH);
  if (r.w < 1 || r.h < 1) throw new Error('منطقة القص غير صالحة');
  const scale = Math.min(1, QIMG_MAX_SIDE / Math.max(r.w, r.h));
  const outW = Math.max(1, Math.round(r.w * scale));
  const outH = Math.max(1, Math.round(r.h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('المتصفح لا يدعم معالجة الصور');
  ctx.clearRect(0, 0, outW, outH);
  ctx.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, outW, outH);
  const isJpeg = (baseRecord.mime || '') === 'image/jpeg';
  const outUrl = isJpeg ? canvas.toDataURL('image/jpeg', 0.9) : canvas.toDataURL('image/png');
  const id = generateQuestionImageId();
  const record = {
    id,
    dataUrl: outUrl,
    width: outW,
    height: outH,
    mime: isJpeg ? 'image/jpeg' : 'image/png',
    name: baseRecord.name || '',
    bytes: outUrl.length,
    origId: baseRecord.origId || baseRecord.id
  };
  await setAsset(questionImageKey(id), record);
  cacheQuestionImageRecord(record);
  return record;
}

/** The un-cropped base record for an image id (follows origId when present). */
export async function getCropBaseRecord(id) {
  const rec = await getQuestionImageRecord(id);
  if (!rec) return null;
  if (rec.origId) {
    const orig = await getQuestionImageRecord(rec.origId);
    if (orig) return orig;
  }
  return rec;
}

// ---- Cropper modal (DOM) ----

let cropperEl = null;
let cropperCleanup = null;

export function closeImageCropper() {
  if (cropperCleanup) {
    try { cropperCleanup(); } catch (e) { /* already torn down */ }
    cropperCleanup = null;
  }
  if (cropperEl) {
    cropperEl.remove();
    cropperEl = null;
  }
}

/**
 * Opens the Canva-like cropper for one image.
 * `onApply(rect)` runs when the user confirms (natural px); it must throw
 * on failure (the modal stays open and shows the error). `onReset` runs
 * when the user restores the original (only offered when `canReset`).
 */
export function openImageCropper({ src, width, height, canReset, onApply, onReset }) {
  closeImageCropper();
  if (typeof document === 'undefined') return null;

  const overlay = document.createElement('div');
  overlay.className = 'imgcrop-overlay';
  overlay.innerHTML = `
    <div class="imgcrop-dialog" role="dialog" aria-label="قص الصورة">
      <div class="imgcrop-head">
        <strong>✂️ قص الصورة</strong>
        <span class="imgcrop-hint">اسحب من النص للتحريك — واسحب الزوايا والحواف لتغيير الحجم</span>
        <button type="button" class="imgcrop-close" aria-label="إغلاق">✕</button>
      </div>
      <div class="imgcrop-toolbar">
        ${CROP_ASPECTS.map(a => `<button type="button" class="imgcrop-aspect${a.key === 'free' ? ' active' : ''}" data-aspect="${a.key}">${a.label}</button>`).join('')}
        <span class="imgcrop-size"></span>
      </div>
      <div class="imgcrop-stage-wrap"><div class="imgcrop-stage"></div></div>
      <div class="imgcrop-actions">
        ${canReset ? `<button type="button" class="btn imgcrop-reset">↺ استعادة الأصل</button>` : ''}
        <button type="button" class="btn imgcrop-cancel">إلغاء</button>
        <button type="button" class="btn gold imgcrop-apply">✓ تطبيق القص</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  cropperEl = overlay;

  const stage = overlay.querySelector('.imgcrop-stage');
  const img = document.createElement('img');
  img.className = 'imgcrop-img';
  img.alt = 'الصورة المراد قصها';
  stage.appendChild(img);

  const box = document.createElement('div');
  box.className = 'imgcrop-box';
  box.innerHTML = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
    .map(h => `<div class="imgcrop-handle" data-h="${h}"></div>`).join('');
  stage.appendChild(box);

  const sizeLabel = overlay.querySelector('.imgcrop-size');
  const applyBtn = overlay.querySelector('.imgcrop-apply');
  const resetBtn = overlay.querySelector('.imgcrop-reset');
  const cancelBtn = overlay.querySelector('.imgcrop-cancel');
  const closeBtn = overlay.querySelector('.imgcrop-close');

  let natW = width || 0;
  let natH = height || 0;
  let rect = { x: 0, y: 0, w: natW, h: natH };
  let ratio = 0;
  let scale = 1;
  let busy = false;

  const render = () => {
    const d = scaleRect(rect, scale);
    box.style.left = `${d.x}px`;
    box.style.top = `${d.y}px`;
    box.style.width = `${d.w}px`;
    box.style.height = `${d.h}px`;
    if (sizeLabel) sizeLabel.textContent = `${rect.w} × ${rect.h}`;
  };

  const measure = () => {
    const dw = img.clientWidth || 0;
    const dh = img.clientHeight || 0;
    if (dw > 0 && natW > 0) scale = dw / natW;
    else if (dh > 0 && natH > 0) scale = dh / natH;
    else scale = 1;
    render();
  };

  img.addEventListener('load', () => {
    natW = img.naturalWidth || img.width || natW;
    natH = img.naturalHeight || img.height || natH;
    rect = { x: 0, y: 0, w: natW, h: natH };
    measure();
  });
  img.src = src;

  // Aspect presets
  overlay.querySelectorAll('.imgcrop-aspect').forEach(btn => {
    btn.addEventListener('click', () => {
      const a = CROP_ASPECTS.find(x => x.key === btn.dataset.aspect) || CROP_ASPECTS[0];
      ratio = a.ratio;
      overlay.querySelectorAll('.imgcrop-aspect').forEach(b => b.classList.toggle('active', b === btn));
      rect = fitAspectRect(rect, ratio, natW, natH);
      render();
    });
  });

  // Drag / resize with pointer events
  const onPointerDown = (e) => {
    if (busy) return;
    const handle = e.target.closest ? e.target.closest('.imgcrop-handle') : null;
    const onBox = e.target === box;
    if (!handle && !onBox) return;
    e.preventDefault();
    const mode = handle ? `resize:${handle.dataset.h}` : 'move';
    const startX = e.clientX;
    const startY = e.clientY;
    const startRect = { ...rect };
    const startScale = scale;

    const onMove = (ev) => {
      const dx = (ev.clientX - startX) / startScale;
      const dy = (ev.clientY - startY) / startScale;
      let next = { ...startRect };
      if (mode === 'move') {
        next.x = startRect.x + dx;
        next.y = startRect.y + dy;
      } else {
        const h = mode.slice('resize:'.length);
        const west = h.includes('w');
        const east = h.includes('e');
        const north = h.includes('n');
        const south = h.includes('s');
        if (east) next.w = startRect.w + dx;
        if (west) {
          next.x = startRect.x + dx;
          next.w = startRect.w - dx;
        }
        if (south) next.h = startRect.h + dy;
        if (north) {
          next.y = startRect.y + dy;
          next.h = startRect.h - dy;
        }
        if (ratio) {
          // Keep the ratio: derive the free dimension from the dragged one,
          // anchored at the opposite edge/corner.
          if (east || west) {
            next.h = next.w / ratio;
            next.y = startRect.y + (startRect.h - next.h) / 2;
            if (west) next.x = startRect.x + startRect.w - next.w;
          } else {
            next.w = next.h * ratio;
            next.x = startRect.x + (startRect.w - next.w) / 2;
            if (north) next.y = startRect.y + startRect.h - next.h;
          }
        } else if (north) {
          next.y = startRect.y + startRect.h - next.h;
        }
        if (west && !ratio) next.x = startRect.x + startRect.w - next.w;
      }
      rect = clampCropRect(next, natW, natH);
      render();
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  stage.addEventListener('pointerdown', onPointerDown);

  const onResize = () => measure();
  window.addEventListener('resize', onResize);

  const onKey = (e) => {
    if (e.key === 'Escape') closeImageCropper();
  };
  document.addEventListener('keydown', onKey);

  const fail = async (err) => {
    const { showToast } = await import('./export.js');
    showToast(err && err.message ? err.message : 'تعذّر تطبيق القص');
  };

  applyBtn.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    applyBtn.disabled = true;
    try {
      await onApply({ ...rect });
      closeImageCropper();
    } catch (err) {
      busy = false;
      applyBtn.disabled = false;
      await fail(err);
    }
  });

  if (resetBtn) {
    resetBtn.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      resetBtn.disabled = true;
      try {
        await onReset();
        closeImageCropper();
      } catch (err) {
        busy = false;
        resetBtn.disabled = false;
        await fail(err);
      }
    });
  }

  cancelBtn.addEventListener('click', () => closeImageCropper());
  closeBtn.addEventListener('click', () => closeImageCropper());
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeImageCropper();
  });

  cropperCleanup = () => {
    window.removeEventListener('resize', onResize);
    document.removeEventListener('keydown', onKey);
    stage.removeEventListener('pointerdown', onPointerDown);
  };

  return overlay;
}

/**
 * Opens the cropper for one question's image.
 * `getQuestion()` must return the live question object (re-resolved on
 * apply/reset, so a re-parse while the modal is open cannot stale it).
 * `onChanged()` runs after apply/reset (re-render the editor).
 */
export async function openQuestionImageCropper(getQuestion, onChanged) {
  const q = typeof getQuestion === 'function' ? getQuestion() : null;
  const id = q ? imageIdFromRef(q.image) : '';
  if (!id) return false;
  const base = await getCropBaseRecord(id);
  if (!base || !base.dataUrl) {
    const { showToast } = await import('./export.js');
    showToast('تعذّر تحميل الصورة للقص');
    return false;
  }
  const current = await getQuestionImageRecord(id);
  openImageCropper({
    src: base.dataUrl,
    width: base.width || 0,
    height: base.height || 0,
    canReset: !!(current && current.origId),
    onApply: async (rect) => {
      const live = typeof getQuestion === 'function' ? getQuestion() : null;
      if (!live) throw new Error('السؤال غير موجود');
      const cropped = await cropQuestionImageRecord(base, rect);
      const oldId = imageIdFromRef(live.image);
      live.image = imageRefFromId(cropped.id);
      // Drop the previous crop record (the original stays via origId).
      if (oldId && oldId !== cropped.id) {
        const oldRec = await getQuestionImageRecord(oldId);
        if (oldRec && oldRec.origId) await removeQuestionImageByRef(imageRefFromId(oldId));
      }
      if (onChanged) onChanged();
    },
    onReset: async () => {
      const live = typeof getQuestion === 'function' ? getQuestion() : null;
      if (!live) throw new Error('السؤال غير موجود');
      const cur = await getQuestionImageRecord(imageIdFromRef(live.image));
      const origId = cur && cur.origId;
      if (!origId) throw new Error('لا يوجد أصل محفوظ لهذه الصورة');
      const oldId = imageIdFromRef(live.image);
      live.image = imageRefFromId(origId);
      if (oldId && oldId !== origId) await removeQuestionImageByRef(imageRefFromId(oldId));
      if (onChanged) onChanged();
    }
  });
  return true;
}
