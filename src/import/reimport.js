// src/import/reimport.js - Re-import guard: a file that is already imported
// must never silently append a second copy of its questions.
//
// Identity is the file NAME (pragmatic): separators and case are ignored, so
// "Final Blood Organized 2026.docx" and "Final_Blood_Organized_2026.docx"
// count as the same file. Same name + same size + same lastModified means
// the identical file; same name with different size/lastModified means a
// new version of the same file — both cases must prompt the user.
//
// The old copy's questions are deleted on Replace through the file list:
// the matched entry is dropped from the live file list (and the registry),
// so the import pipeline rebuilds the text without it. When the old copy
// only lives in restored saved work (no live file entry), its questions are
// removed by stem — see removeQuestionsByStems.

/**
 * Normalizes a file name for identity matching: lower-case, trimmed,
 * runs of spaces/underscores/dashes collapsed to a single space.
 */
export function normalizeFileNameForMatch(name) {
  return String(name || '').trim().toLowerCase().replace(/[\s_\-]+/g, ' ');
}

/**
 * Classifies a file against already-imported files.
 * @param {{name: string, size?: number, lastModified?: number}} file
 * @param {Array<{name: string, size?: number, lastModified?: number}>} existingFiles
 * @returns {{matched: boolean, kind: 'identical'|'new-version'|null, existing: object|null}}
 */
export function classifyReimport(file, existingFiles) {
  const norm = normalizeFileNameForMatch(file.name);
  const hit = (existingFiles || []).find(
    (e) => e && normalizeFileNameForMatch(e.name) === norm
  );
  if (!hit) return { matched: false, kind: null, existing: null };
  const identical = hit.size === file.size && hit.lastModified === file.lastModified;
  return { matched: true, kind: identical ? 'identical' : 'new-version', existing: hit };
}

/**
 * Normalizes a question stem for comparison: lower-case, punctuation and
 * whitespace stripped (Arabic letters kept).
 */
export function normalizeStem(stem) {
  return String(stem || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, '');
}

/**
 * Collects the normalized stems of all questions across sections.
 * @param {Array<{qs?: Array<{stem?: string}>}>} sections
 * @returns {Set<string>}
 */
export function collectQuestionStems(sections) {
  const stems = new Set();
  (sections || []).forEach((s) => {
    (s.qs || []).forEach((q) => {
      const n = normalizeStem(q.stem);
      if (n) stems.add(n);
    });
  });
  return stems;
}

/**
 * Removes every question whose normalized stem is in `stemsToRemove`.
 * Sections left empty are dropped. Returns the kept sections plus how many
 * questions were removed. Does not mutate the input.
 *
 * A question the user rewrote (edited stem) does not match, so it survives
 * as their own — Replace only removes questions that still match the file.
 * @param {Array<{name?: string, qs?: Array<object>}>} sections
 * @param {Set<string>} stemsToRemove
 * @returns {{sections: Array<object>, removedCount: number}}
 */
export function removeQuestionsByStems(sections, stemsToRemove) {
  let removedCount = 0;
  const kept = [];
  (sections || []).forEach((s) => {
    const qs = (s.qs || []).filter((q) => {
      if (stemsToRemove.has(normalizeStem(q.stem))) {
        removedCount++;
        return false;
      }
      return true;
    });
    if (qs.length > 0) kept.push({ ...s, qs });
  });
  return { sections: kept, removedCount };
}
