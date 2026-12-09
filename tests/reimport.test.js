import { describe, it, expect } from 'vitest';
import {
  normalizeFileNameForMatch,
  classifyReimport,
  normalizeStem,
  collectQuestionStems,
  removeQuestionsByStems,
} from '../src/import/reimport.js';

describe('normalizeFileNameForMatch', () => {
  it('treats spaces, underscores and dashes as the same separator', () => {
    const a = normalizeFileNameForMatch('Final Blood Organized 2026.docx');
    const b = normalizeFileNameForMatch('Final_Blood_Organized_2026.docx');
    const c = normalizeFileNameForMatch('final-blood-organized-2026.docx');
    expect(a).toBe(b);
    expect(a).toBe(c);
  });

  it('trims and lower-cases, and keeps different names different', () => {
    expect(normalizeFileNameForMatch('  End_Blood_30_Qs.docx ')).toBe('end blood 30 qs.docx');
    expect(normalizeFileNameForMatch('End_Blood_30_Qs.docx')).not.toBe(
      normalizeFileNameForMatch('Final_Blood_Organized_2026.docx')
    );
  });
});

describe('classifyReimport', () => {
  const existing = [
    { name: 'Final Blood Organized 2026.docx', size: 180179, lastModified: 1700000000000 },
    { name: 'End_Blood_30_Qs.docx', size: 90000, lastModified: 1700000001000 },
  ];

  it('matches the identical file (same name, size and lastModified)', () => {
    const r = classifyReimport(
      { name: 'Final_Blood_Organized_2026.docx', size: 180179, lastModified: 1700000000000 },
      existing
    );
    expect(r.matched).toBe(true);
    expect(r.kind).toBe('identical');
    expect(r.existing.name).toBe('Final Blood Organized 2026.docx');
  });

  it('matches a new version (same name, different size)', () => {
    const r = classifyReimport(
      { name: 'Final Blood Organized 2026.docx', size: 190000, lastModified: 1700000000000 },
      existing
    );
    expect(r.matched).toBe(true);
    expect(r.kind).toBe('new-version');
  });

  it('matches a new version (same name and size, different lastModified)', () => {
    const r = classifyReimport(
      { name: 'Final Blood Organized 2026.docx', size: 180179, lastModified: 1700000099999 },
      existing
    );
    expect(r.matched).toBe(true);
    expect(r.kind).toBe('new-version');
  });

  it('does not match a different file', () => {
    const r = classifyReimport(
      { name: 'GIT_Nutrition.docx', size: 180179, lastModified: 1700000000000 },
      existing
    );
    expect(r.matched).toBe(false);
    expect(r.kind).toBe(null);
    expect(r.existing).toBe(null);
  });

  it('does not match when nothing was imported before', () => {
    const r = classifyReimport(
      { name: 'Final Blood Organized 2026.docx', size: 180179, lastModified: 1700000000000 },
      []
    );
    expect(r.matched).toBe(false);
  });
});

describe('normalizeStem / collectQuestionStems', () => {
  it('normalizes case, punctuation and whitespace (Arabic kept)', () => {
    expect(normalizeStem('How many glycine molecules?')).toBe('howmanyglycinemolecules');
    expect(normalizeStem('  What is  the  RES? ')).toBe('whatistheres');
    expect(normalizeStem('ما هو الغدة؟')).toBe('ماهوالغدة');
  });

  it('collects stems across sections, deduped, skipping empty stems', () => {
    const sections = [
      { name: 'Biochemistry', qs: [{ stem: 'Q one?' }, { stem: 'Q two?' }, { stem: '' }] },
      { name: 'Histology', qs: [{ stem: 'q ONE?' }, { stem: 'Q three?' }] },
    ];
    const stems = collectQuestionStems(sections);
    expect([...stems].sort()).toEqual(['qone', 'qthree', 'qtwo']);
  });
});

describe('removeQuestionsByStems', () => {
  const oldSections = [
    {
      name: 'Biochemistry',
      qs: [
        { num: 21, stem: 'Which enzyme?', opts: ['A', 'B'] },
        { num: 22, stem: 'How many glycine molecules are needed to synthesize one heme molecule?', opts: ['2', '4', '6d) 8'] },
        { num: 23, stem: 'Which enzyme oxidizes iron?', opts: ['A', 'B'] },
      ],
    },
    {
      name: 'Histology',
      qs: [
        { num: 12, stem: 'What is the main function of the Reticuloendothelial System (RES)?', opts: ['A', 'B'] },
      ],
    },
  ];

  it('removes exactly the questions whose stems match (the user’s case)', () => {
    const newStems = new Set([
      normalizeStem('How many glycine molecules are needed to synthesize one heme molecule?'),
      normalizeStem('What is the main function of the Reticuloendothelial System (RES)?'),
    ]);
    const { sections, removedCount } = removeQuestionsByStems(oldSections, newStems);
    expect(removedCount).toBe(2);
    expect(sections).toHaveLength(1);
    expect(sections[0].name).toBe('Biochemistry');
    expect(sections[0].qs.map(q => q.num)).toEqual([21, 23]);
  });

  it('drops sections left empty and keeps the rest untouched', () => {
    const newStems = new Set([
      normalizeStem('What is the main function of the Reticuloendothelial System (RES)?'),
    ]);
    const { sections, removedCount } = removeQuestionsByStems(oldSections, newStems);
    expect(removedCount).toBe(1);
    expect(sections.map(s => s.name)).toEqual(['Biochemistry']);
    expect(sections[0].qs).toHaveLength(3);
  });

  it('keeps a question whose stem the user rewrote (edited stems survive)', () => {
    const edited = [
      { name: 'Biochemistry', qs: [{ num: 22, stem: 'How many glycine molecules — MY EDIT?', opts: ['2'] }] },
    ];
    const newStems = new Set([
      normalizeStem('How many glycine molecules are needed to synthesize one heme molecule?'),
    ]);
    const { sections, removedCount } = removeQuestionsByStems(edited, newStems);
    expect(removedCount).toBe(0);
    expect(sections).toHaveLength(1);
  });

  it('does not mutate the input sections', () => {
    const snapshot = JSON.stringify(oldSections);
    const newStems = new Set([normalizeStem('Which enzyme?')]);
    removeQuestionsByStems(oldSections, newStems);
    expect(JSON.stringify(oldSections)).toBe(snapshot);
  });

  it('removes nothing when no stems match', () => {
    const { sections, removedCount } = removeQuestionsByStems(
      oldSections, new Set([normalizeStem('Unrelated question?')])
    );
    expect(removedCount).toBe(0);
    expect(sections).toHaveLength(2);
  });
});
