// src/coverTitles.js - Pure cover-title resolution for the two sheets.
//
// The questions cover and the answers cover used to share one `title`
// setting, so editing the title changed both covers. They now have
// independent titles: `title` (questions) and `answersTitle` (answers).
// `answersTitle` starts empty and falls back to the questions title
// (today's behaviour) until the user types their own answers title.
// Nothing is derived or migrated automatically: no Qs->As rewriting,
// no saved-title rewrite, and no file-specific title is a default.

/**
 * The title shown on a sheet's cover. The answers sheet falls back to the
 * questions title while `answersTitle` is empty (or whitespace-only).
 */
export function getCoverTitle(S, isAns) {
  const q = (S && S.title != null) ? String(S.title) : '';
  if (!isAns) return q;
  const a = (S && S.answersTitle != null) ? String(S.answersTitle) : '';
  return a.trim() !== '' ? a : q;
}

/**
 * Whether the answers cover shows the ' — Answers' suffix under the title.
 * It only disambiguates the sheet while its displayed title is identical
 * to the questions title (an empty `answersTitle` falls back to it, so the
 * suffix shows — today's behaviour). Once the user gives the answers sheet
 * its own title, the suffix would be redundant, so it is dropped.
 */
export function showAnswersSuffix(S) {
  const q = (S && S.title != null) ? String(S.title).trim() : '';
  return getCoverTitle(S, true).trim() === q;
}
