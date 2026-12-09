import { describe, it, expect } from 'vitest';
import { parse } from '../src/parser.js';

/**
 * Regression for Final_Blood_Organized_2026.docx (Dec 2026):
 * 1. A line packing two options ("c) 6 d) 8") used to keep only the first
 *    marker's text — the second option was lost. The inline-option splitter
 *    only ran on a question's FIRST option line.
 * 2. A genuine next question after a 1-option question was swallowed: the
 *    "heading?" guard treated any numbered line after an incomplete
 *    question as a heading, so Q14 ("What is the function of the cell in
 *    the diagram?") plus its image ended up inside Q13's only option.
 */
describe('parser multi-line / incomplete-question cases', () => {
  it('splits two options packed on one non-first option line', () => {
    const parsed = parse(
      [
        '22. How many glycine molecules are needed to synthesize one heme molecule?',
        'a) 2',
        'b) 4',
        'c) 6 d) 8',
        '23. Next question?',
        'a) x',
        'b) y',
      ].join('\n'),
      ''
    );
    const qs = parsed.sections.flatMap((s) => s.qs);
    expect(qs).toHaveLength(2);
    expect(qs[0].opts).toEqual(['2', '4', '6', '8']);
    expect(qs[1].num).toBe(23);
  });

  it('does not swallow a real next question after a 1-option question', () => {
    const parsed = parse(
      [
        '13. The absence of spectrin in cytoskeleton of RBCs will have which effect?',
        'a) Defect in RBCs flexibility',
        '14. What is the function of the cell in the diagram?',
        '[Image: qimg_x]',
        'a) phagocytosis',
        'b) secrete antibodies',
        'c) allergy reaction',
        '15. Which of the following secrete granzymes?',
        'a) Cytotoxic T cell',
        'b) B lymphocyte',
        'c) T helper cell',
        'd) T suppressor',
      ].join('\n'),
      ''
    );
    const qs = parsed.sections.flatMap((s) => s.qs);
    expect(qs).toHaveLength(2);
    expect(qs.map((q) => q.num)).toEqual([14, 15]);
    expect(qs[0].stem).toContain('function of the cell in the diagram');
    expect(qs[0].opts).toEqual(['phagocytosis', 'secrete antibodies', 'allergy reaction']);
    expect(qs[0].image).toBe('idb:qimg_x');
    expect(qs[1].opts).toEqual(['Cytotoxic T cell', 'B lymphocyte', 'T helper cell', 'T suppressor']);
    // The 1-option spectrin question is reported, not silently absorbed.
    expect(parsed.skippedList).toHaveLength(1);
    expect(parsed.skippedList[0]).toMatchObject({ num: 13, singleOption: true });
  });

  it('still treats a non-sequential numbered line without "?" as heading-ish', () => {
    const parsed = parse(
      [
        '5. What is X?',
        'a) only option',
        '9. Random heading text',
        '6. What is Y?',
        'a) yes',
        'b) no',
      ].join('\n'),
      ''
    );
    const qs = parsed.sections.flatMap((s) => s.qs);
    expect(qs).toHaveLength(1);
    expect(qs[0].num).toBe(6);
    expect(qs[0].opts).toEqual(['yes', 'no']);
  });
});
