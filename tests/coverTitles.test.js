import { describe, it, expect } from 'vitest';
import { getCoverTitle, showAnswersSuffix } from '../src/coverTitles.js';
import { buildDefaultSettings } from '../src/settings.schema.js';

// Regression test: the questions cover and the answers cover used to share
// one `title` setting, so editing the title changed both covers. They now
// have independent titles: `title` (questions) and `answersTitle` (answers).
// `answersTitle` starts empty and falls back to the questions title until
// the user types their own — nothing is derived or migrated automatically,
// and no file-specific title is a default.
describe('getCoverTitle', () => {
  it('uses the questions title on the questions cover', () => {
    expect(
      getCoverTitle({ title: 'Final blood 30 Qs', answersTitle: 'Final blood 30 As' }, false)
    ).toBe('Final blood 30 Qs');
  });

  it('uses the answers title on the answers cover when set', () => {
    expect(
      getCoverTitle({ title: 'Final blood 30 Qs', answersTitle: 'Final blood 30 As' }, true)
    ).toBe('Final blood 30 As');
  });

  it('falls back to the questions title while answersTitle is empty or missing', () => {
    expect(getCoverTitle({ title: 'End Blood 30 Qs', answersTitle: '' }, true)).toBe('End Blood 30 Qs');
    expect(getCoverTitle({ title: 'End Blood 30 Qs' }, true)).toBe('End Blood 30 Qs');
  });

  it('treats a whitespace-only answers title as empty', () => {
    expect(getCoverTitle({ title: 'End Blood 30 Qs', answersTitle: '   ' }, true)).toBe('End Blood 30 Qs');
  });

  it('never lets the answers title leak into the questions cover', () => {
    expect(
      getCoverTitle({ title: 'End Blood 30 Qs', answersTitle: 'Final blood 30 As' }, false)
    ).toBe('End Blood 30 Qs');
  });
});

describe('showAnswersSuffix', () => {
  it('shows the suffix while the answers title falls back to the questions title', () => {
    expect(showAnswersSuffix({ title: 'End Blood 30 Qs', answersTitle: '' })).toBe(true);
    expect(showAnswersSuffix({ title: 'End Blood 30 Qs' })).toBe(true);
  });

  it('shows the suffix when the answers title is explicitly equal', () => {
    expect(showAnswersSuffix({ title: 'End Blood 30 Qs', answersTitle: 'End Blood 30 Qs' })).toBe(true);
  });

  it('hides the suffix once the answers title differs', () => {
    expect(
      showAnswersSuffix({ title: 'Final blood 30 Qs', answersTitle: 'Final blood 30 As' })
    ).toBe(false);
  });
});

describe('answersTitle default', () => {
  it('is present and empty in the schema defaults (no auto-derived title)', () => {
    const def = buildDefaultSettings();
    expect(def.answersTitle).toBe('');
    expect(def.title).toBe('End Blood 30 Qs');
  });
});
