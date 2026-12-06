// src/questionImages.js - Per-question images: attach, store (IndexedDB), render.
//
// Storage model (mirrors the custom-logo pattern in imageHelper.js):
// - The image binary lives in IndexedDB under key `qimg_<id>` as a record
//   { dataUrl, width, height, mime, name }.
// - The question object only carries a short reference: `q.image = 'idb:qimg_<id>'`.
// - The reference is also written into the question text as a marker line
//   `[Image: qimg_<id>]` right after the stem, so it survives the app's
//   text-based persistence (raw text in localStorage is re-parsed on load)
//   and copy/paste of the question text. The parser turns the marker back
//   into `q.image`; serializers write it back out.
// - A fresh id is generated on every attach/replace, so the PDF export
//   cache hash (which includes `q.image`) changes whenever the image changes.

import { setAsset, getAsset, delAsset } from './idb.js';

export const QIMG_ID_PREFIX = 'qimg_';
export const QIMG_MAX_SIDE = 1000; // longest side after downscale, px
export const QIMG_MAX_FILE_BYTES = 8 * 1024 * 1024; // 8 MB input file
export const QIMG_SUPPORTED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const QIMG_SUPPORTED_LABEL = 'PNG أو JPG أو WebP';

/** Matches a marker line in question text: `[Image: qimg_xxx]` */
export const RE_IMAGE_MARKER = /^\[Image:\s*(qimg_[A-Za-z0-9_-]+)\s*\]$/i;

let idCounter = 1;
export function generateQuestionImageId() {
  return `${QIMG_ID_PREFIX}${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}_${idCounter++}`;
}

export function questionImageKey(id) {
  return `${QIMG_ID_PREFIX}${String(id || '').replace(/^qimg_/, '')}`;
}

export function imageRefFromId(id) {
  if (!id) return '';
  return `idb:${questionImageKey(id)}`;
}

/** Extracts the image id from a `q.image` ref (`idb:qimg_x`) or a bare id. Returns '' when none. */
export function imageIdFromRef(ref) {
  if (!ref || typeof ref !== 'string') return '';
  const m = ref.match(/^(?:idb:)?(qimg_[A-Za-z0-9_-]+)$/);
  return m ? m[1] : '';
}

/** Parses one text line; returns the image id when it is an `[Image: ...]` marker, else ''. */
export function parseImageMarkerLine(line) {
  if (!line || typeof line !== 'string') return '';
  const m = line.trim().match(RE_IMAGE_MARKER);
  return m ? m[1] : '';
}

/** Marker line to write into question text for a question, or '' when it has no image. */
export function formatImageMarker(q) {
  const id = q ? imageIdFromRef(q.image) : '';
  return id ? `[Image: ${id}]` : '';
}

export function isSupportedQuestionImageFile(file) {
  if (!file) return { ok: false, reason: 'لم يتم اختيار ملف' };
  const type = (file.type || '').toLowerCase();
  if (!QIMG_SUPPORTED_TYPES.includes(type)) {
    return { ok: false, reason: `صيغة غير مدعومة — الصور المقبولة: ${QIMG_SUPPORTED_LABEL}` };
  }
  if (file.size && file.size > QIMG_MAX_FILE_BYTES) {
    return { ok: false, reason: 'الصورة كبيرة جدًا — الحد الأقصى 8 ميجابايت' };
  }
  return { ok: true };
}

function fitWithin(width, height, maxSide) {
  if (width <= maxSide && height <= maxSide) return { width, height };
  if (width >= height) {
    return { width: maxSide, height: Math.max(1, Math.round((height * maxSide) / width)) };
  }
  return { width: Math.max(1, Math.round((width * maxSide) / height)), height: maxSide };
}

/**
 * Reads an image file, downscales it to at most QIMG_MAX_SIDE px on the
 * longest side, stores the record in IndexedDB and returns it.
 * JPEG sources are re-encoded as JPEG (quality 0.85) to stay small;
 * PNG/WebP are kept as PNG to preserve transparency.
 */
export async function processQuestionImageFile(file) {
  const check = isSupportedQuestionImageFile(file);
  if (!check.ok) throw new Error(check.reason);

  const isJpeg = (file.type || '').toLowerCase() === 'image/jpeg';
  const id = generateQuestionImageId();

  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذّر قراءة الصورة'));
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });

  const record = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error('الصورة تالفة أو تعذّر فتحها'));
    img.onload = async () => {
      try {
        const { width, height } = fitWithin(img.naturalWidth || img.width, img.naturalHeight || img.height, QIMG_MAX_SIDE);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('المتصفح لا يدعم معالجة الصور');
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const outUrl = isJpeg
          ? canvas.toDataURL('image/jpeg', 0.85)
          : canvas.toDataURL('image/png');
        resolve({
          id,
          dataUrl: outUrl,
          width,
          height,
          mime: isJpeg ? 'image/jpeg' : 'image/png',
          name: file.name || '',
          bytes: outUrl.length
        });
      } catch (err) {
        reject(err instanceof Error ? err : new Error('حدث خطأ أثناء معالجة الصورة'));
      }
    };
    img.src = dataUrl;
  });

  await setAsset(questionImageKey(record.id), record);
  cacheQuestionImageRecord(record);
  return record;
}

// ---- In-memory cache (question images are async from IndexedDB, rendering is sync) ----

const imageCache = new Map(); // id -> record

export function cacheQuestionImageRecord(record) {
  if (record && record.id && record.dataUrl) {
    imageCache.set(record.id, record);
  }
  return record;
}

export function getCachedQuestionImage(id) {
  return imageCache.get(id) || null;
}

export function clearCachedQuestionImage(id) {
  imageCache.delete(id);
}

/** All image refs (`idb:qimg_x`) used by the given sections. */
export function collectQuestionImageRefs(sections) {
  const refs = [];
  (sections || []).forEach(s => {
    (s.qs || []).forEach(q => {
      if (q && q.image) refs.push(q.image);
    });
  });
  return refs;
}

/**
 * Loads every not-yet-cached question image from IndexedDB into the memory
 * cache. Returns the number of images newly loaded (0 when everything was
 * already cached or nothing is referenced). Never throws.
 */
export async function ensureQuestionImages(sections) {
  const refs = collectQuestionImageRefs(sections);
  let loaded = 0;
  for (const ref of refs) {
    const id = imageIdFromRef(ref);
    if (!id || imageCache.has(id)) continue;
    try {
      const record = await getAsset(questionImageKey(id));
      if (record && record.dataUrl) {
        imageCache.set(id, record);
        loaded++;
      }
    } catch (e) {
      // Missing/corrupt image: leave it uncached; renderers skip it.
    }
  }
  return loaded;
}

/** Sync lookup for renderers: { src, width, height } or null when not loaded (yet). */
export function getQuestionImageSrc(q) {
  if (!q || !q.image) return null;
  // A raw data URL stored directly on the question also works.
  if (typeof q.image === 'string' && q.image.startsWith('data:image/')) {
    return { src: q.image, width: q.imageWidth || 0, height: q.imageHeight || 0 };
  }
  const id = imageIdFromRef(q.image);
  if (!id) return null;
  const record = imageCache.get(id);
  if (!record) return null;
  return { src: record.dataUrl, width: record.width || 0, height: record.height || 0 };
}

/**
 * Sync HTML for a question's image (empty string when the question has no
 * image or it hasn't loaded into the cache yet). Explicit width/height keep
 * pagination measurement correct even before the image finishes loading;
 * CSS caps it to the column width. `loading="lazy"` matches the watermark;
 * the PDF exporter rewrites it to eager.
 */
export function questionImageHTML(q) {
  const img = getQuestionImageSrc(q);
  if (!img || !img.src) return '';
  const dims = (img.width && img.height) ? ` width="${img.width}" height="${img.height}"` : '';
  return `<div class="q-img-wrap"><img class="q-img" src="${img.src}"${dims} loading="lazy" alt="صورة السؤال"></div>`;
}

/** Deletes the stored image for a question ref (IndexedDB + cache). Never throws. */
export async function removeQuestionImageByRef(ref) {
  const id = imageIdFromRef(ref);
  if (!id) return false;
  imageCache.delete(id);
  try {
    await delAsset(questionImageKey(id));
  } catch (e) {
    // Already gone or storage unavailable — the reference is cleared anyway.
  }
  return true;
}

/** Loads a stored image record (memory cache first, then IndexedDB). */
export async function getQuestionImageRecord(id) {
  if (!id) return null;
  const cached = imageCache.get(id);
  if (cached) return cached;
  try {
    const record = await getAsset(questionImageKey(id));
    if (record && record.dataUrl) {
      imageCache.set(id, record);
      return record;
    }
  } catch (e) {
    // Missing/corrupt image — callers treat null as "no image".
  }
  return null;
}

/**
 * Deletes a question image and, when it is a crop, its original too — but
 * only when no other question still references the original (the same
 * image id may be shared by several questions, see the marker tests).
 * `sections` is the live state (the caller clears the ref first).
 */
export async function deleteQuestionImageFully(ref, sections) {
  const id = imageIdFromRef(ref);
  if (!id) return false;
  const rec = await getQuestionImageRecord(id);
  await removeQuestionImageByRef(ref);
  if (rec && rec.origId) {
    const stillUsed = (sections || []).some(s =>
      (s.qs || []).some(q => imageIdFromRef(q.image) === rec.origId)
    );
    if (!stillUsed) await removeQuestionImageByRef(imageRefFromId(rec.origId));
  }
  return true;
}
