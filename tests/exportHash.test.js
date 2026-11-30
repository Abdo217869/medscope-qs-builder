import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { computeExportHash } from '../src/pdfExporter.js';
import { state, DEF_SETTINGS } from '../src/state.js';

// Regression test for the stale-PDF export cache bug:
// computeExportHash used to key the cache on section names + question COUNTS
// only — and then only on the LENGTH of that string — so two different papers
// with the same total length collided and a stale PDF was served. Its settings
// key also read keys that don't exist in DEF_SETTINGS (pageOrientation,
// coverEnabled), so real setting changes never invalidated the cache.

const sectionA = {
  name: 'Physiology',
  qs: [
    { num: 1, stem: 'What is homeostasis?', opts: ['Option A', 'Option B'], ans: 0, expl: '' },
    { num: 2, stem: 'Which receptor dilates bronchi?', opts: ['Alpha 1', 'Beta 2'], ans: 1, expl: '' }
  ]
};

const sectionAEditedStem = {
  name: 'Physiology',
  qs: [
    // Same length stem as 'What is homeostasis?' (20 chars), different text.
    { num: 1, stem: 'What is homeostatis!', opts: ['Option A', 'Option B'], ans: 0, expl: '' },
    { num: 2, stem: 'Which receptor dilates bronchi?', opts: ['Alpha 1', 'Beta 2'], ans: 1, expl: '' }
  ]
};

let savedSections;
let savedSettings;

beforeEach(() => {
  savedSections = state.data.sections;
  savedSettings = { ...state.settings };
  state.data.sections = JSON.parse(JSON.stringify([sectionA]));
  Object.assign(state.settings, DEF_SETTINGS);
});

afterEach(() => {
  state.data.sections = savedSections;
  Object.assign(state.settings, savedSettings);
});

describe('computeExportHash (PDF export cache key)', () => {
  it('is deterministic for identical inputs', () => {
    expect(computeExportHash('qs', 'balanced')).toBe(computeExportHash('qs', 'balanced'));
  });

  it('changes when question text changes, even at the same total length', () => {
    const before = computeExportHash('qs', 'balanced');
    state.data.sections = JSON.parse(JSON.stringify([sectionAEditedStem]));
    const after = computeExportHash('qs', 'balanced');
    // The two stems are the same length (21 chars); the old length-only key collided here.
    expect(after).not.toBe(before);
  });

  it('changes when an answer or option changes', () => {
    const before = computeExportHash('qs', 'balanced');
    state.data.sections[0].qs[0].ans = 1;
    const afterAns = computeExportHash('qs', 'balanced');
    expect(afterAns).not.toBe(before);
    state.data.sections[0].qs[0].opts[0] = 'Option C';
    expect(computeExportHash('qs', 'balanced')).not.toBe(afterAns);
  });

  it('changes when a rendering setting changes', () => {
    const before = computeExportHash('qs', 'balanced');
    state.settings.theme = 'classic';
    expect(computeExportHash('qs', 'balanced')).not.toBe(before);
    Object.assign(state.settings, DEF_SETTINGS);
    state.settings.fs = 18;
    expect(computeExportHash('qs', 'balanced')).not.toBe(before);
    Object.assign(state.settings, DEF_SETTINGS);
    state.settings.cover = false;
    expect(computeExportHash('qs', 'balanced')).not.toBe(before);
  });

  it('differs by mode, quality and page range', () => {
    const base = computeExportHash('qs', 'balanced');
    expect(computeExportHash('as', 'balanced')).not.toBe(base);
    expect(computeExportHash('qs', 'high')).not.toBe(base);
    expect(computeExportHash('qs', 'balanced', { pageRange: '1-2' })).not.toBe(base);
    expect(computeExportHash('qs', 'balanced', { singlePage: 3 })).not.toBe(base);
  });
});
