import { describe, it, expect } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { readDocx } from '../src/import/readDocx.js';
import { parse } from '../src/parser.js';

// Minimal JPEG: only the magic bytes matter for the MIME sniffing under test.
const TINY_JPEG = new Uint8Array([
  0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00,
  0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xFF, 0xD9,
]);

function textPara(text) {
  return `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
}

function headingPara(text) {
  return `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
}

function drawingPara(relId) {
  return `<w:p><w:r><w:drawing><wp:inline><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="${relId}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

// One paragraph whose logical lines are separated by Shift+Enter (<w:br/>).
// Word writes the break as `<w:br />` (space before "/>"); `spaced`
// controls which form is used.
function brPara(segments, spaced = true) {
  const br = spaced ? '<w:br />' : '<w:br/>';
  const inner = segments
    .map((s, i) => (i === 0 ? '' : `<w:r>${br}</w:r>`) + `<w:r><w:t>${s}</w:t></w:r>`)
    .join('');
  return `<w:p>${inner}</w:p>`;
}

function wrapDocx(documentXml, withImage) {
  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${withImage ? '<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.tmp"/>' : ''}</Relationships>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Default Extension="jpg" ContentType="image/jpeg"/></Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  const files = {
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rootRels),
    'word/document.xml': strToU8(documentXml),
    'word/_rels/document.xml.rels': strToU8(relsXml),
  };
  if (withImage) files['word/media/image1.tmp'] = TINY_JPEG;
  return zipSync(files);
}

const DOC_HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>`;
const DOC_TAIL = `</w:body></w:document>`;

/**
 * Regression for Final_Blood_Organized_2026.docx (Dec 2026): several
 * paragraphs hold more than one logical line, separated by Shift+Enter.
 * The old extractor collapsed each paragraph to a single line, so the
 * parser never saw the embedded question stem / options:
 * - Histology Q12 ("What is the main function of the Reticuloendothelial
 *   System (RES)?") was swallowed into Q11's option b, with its options
 *   c/d glued into Q11's option c;
 * - Biochemistry Q22 lost option c) 6 ("c) 6<br/>d) 8" became one option).
 */
describe('readDocx multi-line paragraphs (<w:br/>)', () => {
  it('splits a paragraph on <w:br /> (the form Word actually writes)', () => {
    const xml = DOC_HEAD + [
      textPara('22. How many glycine molecules are needed to synthesize one heme molecule?'),
      textPara('a) 2'),
      textPara('b) 4'),
      brPara(['c) 6', 'd) 8'], true),
    ].join('\n') + DOC_TAIL;
    const res = readDocx(wrapDocx(xml, false));
    expect(res.text.split('\n')).toEqual([
      '22. How many glycine molecules are needed to synthesize one heme molecule?',
      'a) 2',
      'b) 4',
      'c) 6',
      'd) 8',
    ]);
  });

  it('splits a paragraph on <w:br/> (no space) too, and drops a trailing break', () => {
    const xml = DOC_HEAD + [
      brPara(['c) 6', 'd) 8'], false),
      // Trailing break: "a) x<br/>" must stay one line, with no empty line.
      `<w:p><w:r><w:t>a) x</w:t></w:r><w:r><w:br/></w:r></w:p>`,
    ].join('\n') + DOC_TAIL;
    const res = readDocx(wrapDocx(xml, false));
    expect(res.text.split('\n')).toEqual(['c) 6', 'd) 8', 'a) x']);
  });

  it('splits the Histology Q11/Q12 paragraph into option lines + next stem', () => {
    const xml = DOC_HEAD + [
      headingPara('Histology'),
      textPara('11. What is absent in thymic cortex?'),
      textPara('a) Plasma cells'),
      brPara(['b) Macrophages', 'c) Epithelial reticular cells', '12. What is the main function of the Reticuloendothelial System (RES)?'], true),
      textPara('a) Hormone production'),
      textPara('b) Defense'),
      brPara(['c) Blood filtration', 'd) Iron storage'], true),
      textPara('13. The absence of spectrin in cytoskeleton of RBCs will have which effect?'),
      textPara('a) Defect in RBCs flexibility'),
      textPara('14. What is the function of the cell in the diagram?'),
      drawingPara('rId5'),
      textPara('a) phagocytosis'),
      textPara('b) secrete antibodies'),
      textPara('c) allergy reaction'),
      textPara('15. Which of the following secrete granzymes?'),
      textPara('a) Cytotoxic T cell'),
      textPara('b) B lymphocyte'),
      textPara('c) T helper cell'),
      textPara('d) T suppressor'),
    ].join('\n') + DOC_TAIL;
    const res = readDocx(wrapDocx(xml, true));
    expect(res.text.split('\n')).toEqual([
      '# Histology',
      '11. What is absent in thymic cortex?',
      'a) Plasma cells',
      'b) Macrophages',
      'c) Epithelial reticular cells',
      '12. What is the main function of the Reticuloendothelial System (RES)?',
      'a) Hormone production',
      'b) Defense',
      'c) Blood filtration',
      'd) Iron storage',
      '13. The absence of spectrin in cytoskeleton of RBCs will have which effect?',
      'a) Defect in RBCs flexibility',
      '14. What is the function of the cell in the diagram?',
      '[Image: docx:rId5]',
      'a) phagocytosis',
      'b) secrete antibodies',
      'c) allergy reaction',
      '15. Which of the following secrete granzymes?',
      'a) Cytotoxic T cell',
      'b) B lymphocyte',
      'c) T helper cell',
      'd) T suppressor',
    ]);

    // End to end: the split lines must parse into 4 kept questions
    // (Q11, Q12 RES, Q14 diagram with its image, Q15 granzymes). The
    // spectrin question (Q13) has only one option in the source, so the
    // parser reports it as skipped/single-option instead of absorbing Q14.
    const parsed = parse(res.text.replaceAll('[Image: docx:rId5]', '[Image: qimg_x]'), '');
    const qs = parsed.sections.flatMap((s) => s.qs);
    expect(qs).toHaveLength(4);
    expect(qs.map((q) => q.num)).toEqual([11, 12, 14, 15]);
    const q12 = qs.find((q) => q.num === 12);
    expect(q12.stem).toContain('Reticuloendothelial System');
    expect(q12.opts).toEqual(['Hormone production', 'Defense', 'Blood filtration', 'Iron storage']);
    const q14 = qs.find((q) => q.num === 14);
    expect(q14.stem).toContain('function of the cell in the diagram');
    expect(q14.opts).toEqual(['phagocytosis', 'secrete antibodies', 'allergy reaction']);
    expect(q14.image).toBe('idb:qimg_x');
    const q15 = qs.find((q) => q.num === 15);
    expect(q15.opts).toEqual(['Cytotoxic T cell', 'B lymphocyte', 'T helper cell', 'T suppressor']);
    expect(parsed.skippedList.some((s) => s.num === 13 && s.singleOption)).toBe(true);
  });
});
