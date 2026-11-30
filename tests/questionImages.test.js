import { describe, it, expect } from 'vitest';
import { parse } from '../src/parser.js';
import { parseDocument } from '../src/essay/parseEssay.js';
import { serializeQuestions } from '../src/editor.js';
import { qHTML } from '../src/paper.js';
import { computeExportHash } from '../src/pdfExporter.js';
import { state, DEF_SETTINGS } from '../src/state.js';
import {
  RE_IMAGE_MARKER,
  generateQuestionImageId,
  imageIdFromRef,
  imageRefFromId,
  parseImageMarkerLine,
  formatImageMarker,
  isSupportedQuestionImageFile,
  cacheQuestionImageRecord,
  getQuestionImageSrc,
  questionImageHTML,
  ensureQuestionImages
} from '../src/questionImages.js';

const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function mcqTextWithImage(id = 'qimg_abc123') {
  return `# Physiology

1- What is shown in the figure?
[Image: ${id}]
a) Heart *
b) Lung
`;
}

describe('question image marker', () => {
  it('parses `[Image: ...]` into q.image and keeps it out of the stem', () => {
    const res = parse(mcqTextWithImage(), '');
    expect(res.sections).toHaveLength(1);
    const q = res.sections[0].qs[0];
    expect(q.image).toBe('idb:qimg_abc123');
    expect(q.stem).toBe('What is shown in the figure?');
    expect(q.opts).toEqual(['Heart', 'Lung']);
    expect(q.ans).toBe(0);
  });

  it('does not treat a repeated image marker as junk (3 identical lines survive)', () => {
    const text = [1, 2, 3].map(n => `${n}- Question ${n}?\n[Image: qimg_same]\na) A *\nb) B\n`).join('\n');
    const res = parse(text, '');
    expect(res.sections[0].qs).toHaveLength(3);
    res.sections[0].qs.forEach(q => expect(q.image).toBe('idb:qimg_same'));
  });

  it('ignores an image marker with no current question instead of crashing', () => {
    const res = parse('[Image: qimg_orphan]\n\n1- Plain question?\na) A *\nb) B\n', '');
    expect(res.sections[0].qs[0].image).toBeUndefined();
  });

  it('parses the marker in the essay parser too', () => {
    const text = 'Q1. Define the structure shown.\n[Image: qimg_e1]\na) Part one\nb) Part two\n';
    const res = parseDocument(text, '', { questionTypeMode: 'essay' });
    const q = res.sections[0].qs[0];
    expect(q.image).toBe('idb:qimg_e1');
    expect(q.stem).not.toContain('Image');
  });

  it('round-trips through serializeQuestions (text -> text keeps the image)', () => {
    const secs = [{
      name: 'Physiology',
      qs: [{ num: 1, stem: 'What is shown in the figure?', opts: ['Heart', 'Lung'], ans: 0, expl: '', image: 'idb:qimg_abc123' }]
    }];
    const text = serializeQuestions(secs);
    expect(text).toContain('[Image: qimg_abc123]');
    const back = parse(text, '');
    expect(back.sections[0].qs[0].image).toBe('idb:qimg_abc123');
  });

  it('round-trips an essay question with an image through serializeQuestions', () => {
    const secs = [{
      name: 'Anatomy',
      qs: [{ num: 1, type: 'essay', label: 'Q1', stem: 'Describe the figure.', marks: 5, parts: [], image: 'idb:qimg_e2' }]
    }];
    const text = serializeQuestions(secs);
    expect(text).toContain('[Image: qimg_e2]');
  });
});

describe('question image helpers', () => {
  it('parses and formats marker lines', () => {
    expect(parseImageMarkerLine('[Image: qimg_abc123]')).toBe('qimg_abc123');
    expect(parseImageMarkerLine('  [Image: qimg_x-1_2]  ')).toBe('qimg_x-1_2');
    expect(parseImageMarkerLine('[Image: nope]')).toBe('');
    expect(parseImageMarkerLine('1- What is shown?')).toBe('');
    expect(RE_IMAGE_MARKER.test('[Image: qimg_a]')).toBe(true);
    expect(formatImageMarker({ image: 'idb:qimg_abc123' })).toBe('[Image: qimg_abc123]');
    expect(formatImageMarker({})).toBe('');
    expect(formatImageMarker(null)).toBe('');
  });

  it('converts between refs and ids', () => {
    expect(imageRefFromId('qimg_abc')).toBe('idb:qimg_abc');
    expect(imageRefFromId('')).toBe('');
    expect(imageIdFromRef('idb:qimg_abc')).toBe('qimg_abc');
    expect(imageIdFromRef('qimg_abc')).toBe('qimg_abc');
    expect(imageIdFromRef('')).toBe('');
    expect(imageIdFromRef('data:image/png;base64,xxx')).toBe('');
  });

  it('generates unique ids with the qimg_ prefix', () => {
    const a = generateQuestionImageId();
    const b = generateQuestionImageId();
    expect(a.startsWith('qimg_')).toBe(true);
    expect(a).not.toBe(b);
  });

  it('validates file types and size', () => {
    expect(isSupportedQuestionImageFile({ type: 'image/png', size: 1000 }).ok).toBe(true);
    expect(isSupportedQuestionImageFile({ type: 'image/jpeg', size: 1000 }).ok).toBe(true);
    expect(isSupportedQuestionImageFile({ type: 'image/webp', size: 1000 }).ok).toBe(true);
    expect(isSupportedQuestionImageFile({ type: 'image/gif', size: 1000 }).ok).toBe(false);
    expect(isSupportedQuestionImageFile({ type: 'image/svg+xml', size: 1000 }).ok).toBe(false);
    expect(isSupportedQuestionImageFile({ type: 'image/png', size: 9 * 1024 * 1024 }).ok).toBe(false);
    expect(isSupportedQuestionImageFile(null).ok).toBe(false);
  });

  it('caches records and renders <img> HTML with dimensions', () => {
    cacheQuestionImageRecord({ id: 'qimg_test1', dataUrl: TINY_PNG, width: 200, height: 100, mime: 'image/png', name: 'test.png' });
    const q = { image: 'idb:qimg_test1' };
    const src = getQuestionImageSrc(q);
    expect(src).toEqual({ src: TINY_PNG, width: 200, height: 100 });
    const html = questionImageHTML(q);
    expect(html).toContain('<img class="q-img"');
    expect(html).toContain(TINY_PNG);
    expect(html).toContain('width="200"');
    expect(html).toContain('height="100"');
    expect(questionImageHTML({})).toBe('');
    expect(questionImageHTML({ image: 'idb:qimg_not_cached' })).toBe('');
  });

  it('ensureQuestionImages never throws and reports 0 when nothing is stored', async () => {
    const n = await ensureQuestionImages([
      { name: 'S', qs: [{ image: 'idb:qimg_missing_in_idb' }] }
    ]);
    expect(n).toBe(0);
    const cached = await ensureQuestionImages([
      { name: 'S', qs: [{ image: 'idb:qimg_test1' }] }
    ]);
    expect(cached).toBe(0); // already in the memory cache
  });
});

describe('question image in sheet rendering', () => {
  it('qHTML includes the image between stem and options', () => {
    cacheQuestionImageRecord({ id: 'qimg_sheet1', dataUrl: TINY_PNG, width: 120, height: 60, mime: 'image/png', name: 's.png' });
    const q = { num: 1, stem: 'What is shown?', opts: ['Heart', 'Lung'], ans: 0, expl: '', image: 'idb:qimg_sheet1' };
    const html = qHTML(q, 1, false, {});
    expect(html).toContain('What is shown?');
    expect(html).toContain('<img class="q-img"');
    expect(html.indexOf('q-img-wrap')).toBeLessThan(html.indexOf('class="opts'));
  });

  it('qHTML without an image is unchanged (no <img>)', () => {
    const q = { num: 1, stem: 'Plain question?', opts: ['A', 'B'], ans: 0, expl: '' };
    const html = qHTML(q, 1, false, {});
    expect(html).not.toContain('q-img');
    expect(html).toContain('Plain question?');
  });
});

describe('question image in PDF export cache key', () => {
  it('changes the export hash when only the image changes', () => {
    const savedSections = state.data.sections;
    const savedSettings = { ...state.settings };
    try {
      state.data.sections = JSON.parse(JSON.stringify([
        { name: 'Physiology', qs: [{ num: 1, stem: 'What is shown?', opts: ['A', 'B'], ans: 0, expl: '' }] }
      ]));
      Object.assign(state.settings, DEF_SETTINGS);
      const before = computeExportHash('qs', 'balanced');
      state.data.sections[0].qs[0].image = 'idb:qimg_new1';
      const afterAttach = computeExportHash('qs', 'balanced');
      expect(afterAttach).not.toBe(before);
      state.data.sections[0].qs[0].image = 'idb:qimg_new2';
      const afterReplace = computeExportHash('qs', 'balanced');
      expect(afterReplace).not.toBe(afterAttach);
    } finally {
      state.data.sections = savedSections;
      Object.assign(state.settings, savedSettings);
    }
  });
});
