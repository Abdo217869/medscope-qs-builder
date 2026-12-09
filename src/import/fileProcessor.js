// src/import/fileProcessor.js - Unified File Import Controller

import { readTxtBuffer } from './readTxt.js';
import { readDocx, docxImagePlaceholder, RE_DOCX_IMAGE_PLACEHOLDER } from './readDocx.js';
import { recognizeImage } from './ocr.js';
import { mergeFiles } from './merge.js';
import { getCachedFileExtraction, cacheFileExtraction } from '../idb.js';
import { processQuestionImageFile } from '../questionImages.js';

export const SUPPORTED_EXTENSIONS = ['.pdf', '.docx', '.txt', '.md', '.csv', '.png', '.jpg', '.jpeg'];

/**
 * Bump when the extraction output changes shape, so files imported by an
 * older version are re-extracted instead of served from cache.
 * v2: docx embedded images are extracted and attached to their questions.
 * v3: docx multi-line paragraphs are split on line breaks (PR #9) — files
 * cached under v2 still hold the pre-fix glued text ("c) 6d) 8").
 */
export const EXTRACTION_CACHE_VERSION = 'v3';

/**
 * Cache key for a file's extraction. The version prefix is what invalidates
 * extractions made by older code, so a file imported before a fix is
 * re-extracted instead of served stale from IndexedDB.
 */
export function buildExtractionCacheKey(file) {
  return `${EXTRACTION_CACHE_VERSION}_${file.name}_${file.size}_${file.lastModified}`;
}

/**
 * Validates file type and returns friendly message for unsupported formats
 */
export function validateFileType(file) {
  const name = (file.name || '').toLowerCase();
  const ext = name.slice(name.lastIndexOf('.'));

  if (ext === '.doc') {
    throw new Error('الملف ده بصيغة Word قديمة (.doc). افتحه في برنامج Word واحفظه بصيغة (.docx) وارفع الملف الجديد.');
  }

  if (!SUPPORTED_EXTENSIONS.includes(ext)) {
    throw new Error(`صيغة الملف (${ext || 'غير معروفة'}) غير مدعومة.\nالصيغ المدعومة هي: Word (.docx), PDF (.pdf), ملفات نصية (.txt, .md), وصور (.png, .jpg).`);
  }

  return ext;
}

/**
 * Processes a single file into extracted text
 */
export async function processFile(file, onProgress = null) {
  const ext = validateFileType(file);

  // Check IndexedDB cache first for instant re-opening
  const fileHash = buildExtractionCacheKey(file);
  try {
    const cached = await getCachedFileExtraction(fileHash);
    if (cached && cached.text) {
      if (onProgress) {
        onProgress({ status: 'done', message: 'تم الاسترجاع من الذاكرة الفورية ✓', progress: 100 });
      }
      return cached;
    }
  } catch (e) {
    // Cache miss or IDB disabled
  }

  const buffer = await file.arrayBuffer();
  let result = null;

  if (ext === '.txt' || ext === '.md' || ext === '.csv') {
    if (onProgress) onProgress({ status: 'reading', message: 'جاري قراءة الملف النصي...' });
    const text = readTxtBuffer(buffer);
    result = { name: file.name, text, ext, metadata: {} };
  } else if (ext === '.docx') {
    if (onProgress) onProgress({ status: 'reading', message: 'جاري فك ضغط واستخراج نصوص Word...' });
    const docxRes = readDocx(buffer);
    let text = docxRes.text;
    const docxImages = { attached: 0, failed: 0 };
    if (docxRes.images && docxRes.images.length) {
      if (onProgress) onProgress({ status: 'reading', message: 'جاري استخراج صور Word...' });
      // Same image reused twice in the document is stored once.
      const attachedByRelId = new Map();
      for (const img of docxRes.images) {
        try {
          let qimgId = attachedByRelId.get(img.relId);
          if (!qimgId) {
            const imageFile = new File([img.bytes], img.filename || 'image', { type: img.mime });
            const record = await processQuestionImageFile(imageFile);
            qimgId = record.id;
            attachedByRelId.set(img.relId, qimgId);
          }
          text = text.split(docxImagePlaceholder(img.relId)).join(`[Image: ${qimgId}]`);
          docxImages.attached++;
        } catch (e) {
          docxImages.failed++;
        }
      }
      // Any placeholder that could not be attached must not leak into the text.
      text = text.split('\n').filter((line) => !RE_DOCX_IMAGE_PLACEHOLDER.test(line.trim())).join('\n');
    }
    result = { name: file.name, text, ext, metadata: { ...docxRes.metadata, docxImages } };
  } else if (ext === '.pdf') {
    const { readPdf } = await import('./readPdf.js');
    const pdfRes = await readPdf(buffer, (pageNum, totalPages) => {
      if (onProgress) {
        onProgress({
          status: 'reading',
          message: `صفحة ${pageNum} من ${totalPages}`,
          progress: Math.round((pageNum / totalPages) * 100)
        });
      }
    });
    result = { name: file.name, text: pdfRes.text, ext, metadata: pdfRes.metadata };
  } else if (ext === '.png' || ext === '.jpg' || ext === '.jpeg') {
    if (onProgress) onProgress({ status: 'ocr', message: 'جاري تشغيل قارئ الصور (OCR)... قد يستغرق لحظات', progress: 10 });
    const ocrRes = await recognizeImage(file, (p) => {
      if (onProgress) {
        onProgress({
          status: 'ocr',
          message: p.message || `جاري قراءة النصوص (${p.progress || 0}%)...`,
          progress: p.progress || 0
        });
      }
    });
    result = {
      name: file.name,
      text: ocrRes.text,
      ext,
      metadata: {
        ocr: true,
        confidence: ocrRes.confidence,
        isDark: ocrRes.isDark,
        rawText: ocrRes.rawText
      }
    };
  } else {
    throw new Error('نوع الملف غير معروف.');
  }

  if (result) {
    try {
      await cacheFileExtraction(fileHash, result);
    } catch (e) {}
  }

  return result;
}

/**
 * Processes multiple files, updates progress, and runs smart merging
 */
export async function processMultipleFiles(fileList, onFileProgress = null) {
  const files = Array.from(fileList);
  const extractedFiles = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    try {
      const extracted = await processFile(file, (p) => {
        if (onFileProgress) onFileProgress(file.name, p);
      });
      extractedFiles.push(extracted);
      if (onFileProgress) {
        onFileProgress(file.name, { status: 'done', message: 'تم بنجاح ✓' });
      }
    } catch (err) {
      if (onFileProgress) {
        onFileProgress(file.name, { status: 'failed', message: err.message || 'فشلت القراءة' });
      }
      throw err;
    }
  }

  // Merge extracted files
  const mergeResult = mergeFiles(extractedFiles);
  return {
    files: extractedFiles,
    mergedText: mergeResult.text,
    mergeMessage: mergeResult.message,
    mergeDetails: mergeResult.details
  };
}
