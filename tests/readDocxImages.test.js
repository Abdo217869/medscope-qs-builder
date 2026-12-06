import { describe, it, expect } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { readDocx } from '../src/import/readDocx.js';
import { parse } from '../src/parser.js';

// Minimal JPEG: only the magic bytes matter for the MIME sniffing under test.
const TINY_JPEG = new Uint8Array([
  0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00,
  0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xFF, 0xD9,
]);
// EMF header bytes: an unsupported embedded-image type.
const EMF_BYTES = new Uint8Array([0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);

function drawingPara(relId) {
  return `<w:p><w:r><w:drawing><wp:inline><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="${relId}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

function textPara(text) {
  return `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
}

/**
 * Minimal docx mirroring End_Blood_2026_Organized.docx: two JPEGs, each in
 * its own paragraph between a question stem and its options. The first JPEG
 * is stored under a `.tmp` name (Word does this), so only magic-byte
 * sniffing can identify it. A third image is an unsupported EMF diagram.
 */
function buildDocx() {
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>
${textPara('Histology')}
${textPara('1.Which is true about A/B from the image above?')}
${drawingPara('rId5')}
${textPara('a) A is polymorphonuclear')}
${textPara('b) B has highest differential leukocytic count')}
${textPara('6.Which is true of the organ above?')}
${drawingPara('rId6')}
${textPara('a) It has T lymphocytes in its outer cortex')}
${textPara('b) It has an incomplete capsule')}
${drawingPara('rId7')}
</w:body></w:document>`;
  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.tmp"/><Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image2.jpg"/><Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image3.emf"/></Relationships>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Default Extension="jpg" ContentType="image/jpeg"/></Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  return zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rootRels),
    'word/document.xml': strToU8(documentXml),
    'word/_rels/document.xml.rels': strToU8(relsXml),
    'word/media/image1.tmp': TINY_JPEG,
    'word/media/image2.jpg': TINY_JPEG,
    'word/media/image3.emf': EMF_BYTES,
  });
}

describe('readDocx embedded images', () => {
  it('extracts images in document order as placeholders between stem and options', () => {
    const res = readDocx(buildDocx());
    expect(res.text.split('\n')).toEqual([
      'Histology',
      '1.Which is true about A/B from the image above?',
      '[Image: docx:rId5]',
      'a) A is polymorphonuclear',
      'b) B has highest differential leukocytic count',
      '6.Which is true of the organ above?',
      '[Image: docx:rId6]',
      'a) It has T lymphocytes in its outer cortex',
      'b) It has an incomplete capsule',
    ]);
    expect(res.images).toHaveLength(2);
    expect(res.images[0]).toMatchObject({ relId: 'rId5', filename: 'image1.tmp', mime: 'image/jpeg' });
    expect(res.images[0].bytes).toEqual(TINY_JPEG);
    expect(res.images[1]).toMatchObject({ relId: 'rId6', filename: 'image2.jpg', mime: 'image/jpeg' });
    expect(res.metadata.imageCount).toBe(3);
    expect(res.metadata.extractedImageCount).toBe(2);
    expect(res.metadata.unsupportedImageCount).toBe(1);
  });

  it('placeholder markers attach the image to the right question when parsed', () => {
    const res = readDocx(buildDocx());
    const parsed = parse(
      res.text
        .replaceAll('[Image: docx:rId5]', '[Image: qimg_aaa]')
        .replaceAll('[Image: docx:rId6]', '[Image: qimg_bbb]'),
      ''
    );
    const qs = parsed.sections.flatMap((s) => s.qs);
    expect(qs).toHaveLength(2);
    const q1 = qs.find((q) => q.stem.includes('A/B'));
    const q6 = qs.find((q) => q.stem.includes('organ above'));
    expect(q1.image).toBe('idb:qimg_aaa');
    expect(q6.image).toBe('idb:qimg_bbb');
  });
});
