// src/import/readDocx.js - Word (.docx) document extractor

import { unzipSync, strFromU8 } from 'fflate';

/**
 * Converts decimal number to Roman numeral
 */
function toRoman(num) {
  const lookup = [
    ['m', 1000], ['cm', 900], ['d', 500], ['cd', 400],
    ['c', 100], ['xc', 90], ['l', 50], ['xl', 40],
    ['x', 10], ['ix', 9], ['v', 5], ['iv', 4], ['i', 1]
  ];
  let res = '';
  for (const [letter, val] of lookup) {
    while (num >= val) {
      res += letter;
      num -= val;
    }
  }
  return res;
}

/**
 * Formats a sequence number according to Word numFmt
 */
function formatNumber(num, fmt) {
  if (fmt === 'lowerLetter') {
    return String.fromCharCode(96 + ((num - 1) % 26) + 1);
  }
  if (fmt === 'upperLetter') {
    return String.fromCharCode(64 + ((num - 1) % 26) + 1);
  }
  if (fmt === 'lowerRoman') {
    return toRoman(num);
  }
  if (fmt === 'upperRoman') {
    return toRoman(num).toUpperCase();
  }
  if (fmt === 'bullet' || fmt === 'none') {
    return '';
  }
  return String(num); // decimal default
}

/**
 * Decodes XML entities
 */
function decodeXml(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

/**
 * Parses word/numbering.xml into a definitions map
 */
function parseNumbering(numXml) {
  const numDefs = new Map(); // numId -> abstractNumId
  const abstractLevels = new Map(); // abstractNumId:ilvl -> { numFmt, lvlText, start }

  if (!numXml) return { numDefs, abstractLevels };

  // Parse num mappings: <w:num w:numId="1"><w:abstractNumId w:val="0"/>...
  const numRegex = /<w:num\s+[^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g;
  let m;
  while ((m = numRegex.exec(numXml)) !== null) {
    const numId = m[1];
    const body = m[2];
    const absM = body.match(/<w:abstractNumId\s+[^>]*w:val="(\d+)"/);
    if (absM) {
      numDefs.set(numId, absM[1]);
    }
  }

  // Parse abstractNum levels: <w:abstractNum w:abstractNumId="0">...<w:lvl w:ilvl="0">...
  const absRegex = /<w:abstractNum\s+[^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g;
  while ((m = absRegex.exec(numXml)) !== null) {
    const absId = m[1];
    const body = m[2];
    const lvlRegex = /<w:lvl\s+[^>]*w:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvl>/g;
    let lm;
    while ((lm = lvlRegex.exec(body)) !== null) {
      const ilvl = lm[1];
      const lbody = lm[2];

      const numFmtM = lbody.match(/<w:numFmt\s+[^>]*w:val="([^"]+)"/);
      const lvlTextM = lbody.match(/<w:lvlText\s+[^>]*w:val="([^"]+)"/);
      const startM = lbody.match(/<w:start\s+[^>]*w:val="(\d+)"/);

      const numFmt = numFmtM ? numFmtM[1] : 'decimal';
      const lvlText = lvlTextM ? decodeXml(lvlTextM[1]) : '%1.';
      const start = startM ? +startM[1] : 1;

      abstractLevels.set(`${absId}:${ilvl}`, { numFmt, lvlText, start });
    }
  }

  return { numDefs, abstractLevels };
}

/**
 * Checks if a color hex string is red: r>=150, g<=95, b<=95
 */
export function isRedHex(hex) {
  if (!hex || hex === 'auto') return false;
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.substring(0, 2), 16);
  const g = parseInt(clean.substring(2, 4), 16);
  const b = parseInt(clean.substring(4, 6), 16);
  return r >= 150 && g <= 95 && b <= 95;
}

/**
 * MIME types the question-image pipeline can store (mirrors
 * QIMG_SUPPORTED_TYPES in questionImages.js). Word also embeds EMF/WMF/BMP
 * diagrams; browsers cannot display those, so they are counted, not extracted.
 */
const DOCX_SUPPORTED_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];

const DOCX_IMAGE_MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

/**
 * Detects an image MIME type from magic bytes first (Word sometimes stores a
 * JPEG under a `.tmp` name), falling back to the file extension.
 * Returns '' when the type is unknown or unsupported.
 */
function sniffDocxImageMime(bytes, filename) {
  if (bytes && bytes.length >= 12) {
    if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return 'image/jpeg';
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) return 'image/png';
    if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
      && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  }
  const name = String(filename || '').toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot) : '';
  return DOCX_IMAGE_MIME_BY_EXT[ext] || '';
}

/**
 * Parses word/_rels/document.xml.rels into rId -> target (e.g. media/image1.tmp)
 */
function parseDocxRels(relsXml) {
  const map = new Map();
  if (!relsXml) return map;
  const relRegex = /<Relationship[^>]*\sId="([^"]+)"[^>]*Target="([^"]+)"/g;
  let m;
  while ((m = relRegex.exec(relsXml)) !== null) {
    map.set(m[1], m[2]);
  }
  return map;
}

/**
 * Placeholder line emitted in the extracted text where a docx image sits.
 * fileProcessor replaces it with the real `[Image: qimg_x]` marker once the
 * image is stored in IndexedDB.
 */
export function docxImagePlaceholder(relId) {
  return `[Image: docx:${relId}]`;
}

/** Matches a leftover docx image placeholder line. */
export const RE_DOCX_IMAGE_PLACEHOLDER = /^\[Image:\s*docx:([^\]]+)\]$/;

/**
 * Extracts clean question text with answers from Word .docx file.
 * Embedded images (word/media/*) are extracted in document order: each one
 * becomes an `[Image: docx:<rId>]` placeholder line in the text plus an entry
 * in the returned `images` array, so the importer can store it and attach it
 * to the question it sits under.
 */
export function readDocx(buffer, options = {}) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let unzipped;
  try {
    unzipped = unzipSync(bytes);
  } catch (err) {
    throw new Error('الملف غير صالح أو تالف كـ Word (.docx)');
  }

  const docFile = unzipped['word/document.xml'];
  if (!docFile) {
    throw new Error('الملف لا يحتوي على نص Word صالح (document.xml مفقود)');
  }

  const docXml = strFromU8(docFile);
  const numberingXml = unzipped['word/numbering.xml'] ? strFromU8(unzipped['word/numbering.xml']) : '';
  const relsXml = unzipped['word/_rels/document.xml.rels'] ? strFromU8(unzipped['word/_rels/document.xml.rels']) : '';
  const relTargets = parseDocxRels(relsXml);

  // Check embedded images
  const imageFiles = Object.keys(unzipped).filter(k => k.startsWith('word/media/'));
  const imageCount = imageFiles.length;

  const { numDefs, abstractLevels } = parseNumbering(numberingXml);

  // Counters per list instance: `${numId}:${ilvl}` -> count
  const counters = new Map();

  const lines = [];
  const images = [];
  let unsupportedImageCount = 0;
  let paragraphCount = 0;

  // Walk elements inside w:body
  const bodyMatch = docXml.match(/<w:body>([\s\S]*?)<\/w:body>/);
  const bodyContent = bodyMatch ? bodyMatch[1] : docXml;

  // Regex to split body into paragraphs (w:p) and table rows (w:tr)
  const elementRegex = /<w:p(?:\s+[^>]*)?>([\s\S]*?)<\/w:p>|<w:tr(?:\s+[^>]*)?>([\s\S]*?)<\/w:tr>/g;
  let elem;

  while ((elem = elementRegex.exec(bodyContent)) !== null) {
    const isRow = !!elem[2];
    const content = isRow ? elem[2] : elem[1];

    if (isRow) {
      // Table row: extract cells
      const tcRegex = /<w:tc(?:\s+[^>]*)?>([\s\S]*?)<\/w:tc>/g;
      let tc;
      const cellTexts = [];
      while ((tc = tcRegex.exec(content)) !== null) {
        // extract all text inside cell
        const tMatches = [...tc[1].matchAll(/<w:t(?:\s+[^>]*)?>([^<]*)<\/w:t>/g)];
        const cellStr = tMatches.map(m => decodeXml(m[1])).join('').trim();
        cellTexts.push(cellStr);
      }
      if (cellTexts.some(c => c.length > 0)) {
        lines.push('| ' + cellTexts.join(' | ') + ' |');
      }
      continue;
    }

    // Standard paragraph
    paragraphCount++;

    // Check list numbering properties: <w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/>
    let listPrefix = '';
    const numPrMatch = content.match(/<w:numPr>([\s\S]*?)<\/w:numPr>/);
    if (numPrMatch) {
      const numPr = numPrMatch[1];
      const numIdM = numPr.match(/<w:numId\s+[^>]*w:val="(\d+)"/);
      const ilvlM = numPr.match(/<w:ilvl\s+[^>]*w:val="(\d+)"/);

      if (numIdM) {
        const numId = numIdM[1];
        const ilvl = ilvlM ? +ilvlM[1] : 0;
        const absId = numDefs.get(numId);
        const def = abstractLevels.get(`${absId}:${ilvl}`);

        if (def) {
          // Reset deeper levels
          for (let deeper = ilvl + 1; deeper <= 9; deeper++) {
            counters.delete(`${numId}:${deeper}`);
          }

          const key = `${numId}:${ilvl}`;
          const currentCount = counters.has(key) ? counters.get(key) + 1 : def.start;
          counters.set(key, currentCount);

          if (def.numFmt === 'bullet') {
            listPrefix = '• ';
          } else {
            // Build prefix from lvlText e.g. "%1." or "%2)"
            let prefix = def.lvlText;
            for (let lvlIdx = 0; lvlIdx <= ilvl; lvlIdx++) {
              const lvlDef = abstractLevels.get(`${absId}:${lvlIdx}`) || def;
              const lvlVal = counters.get(`${numId}:${lvlIdx}`) || lvlDef.start;
              const formatted = formatNumber(lvlVal, lvlDef.numFmt);
              prefix = prefix.replace(new RegExp(`%${lvlIdx + 1}`, 'g'), formatted);
            }
            if (prefix) {
              listPrefix = `${prefix} `;
            }
          }
        }
      }
    }

    // If not already prefixed by numPr, check for ListBullet paragraph style
    if (!listPrefix && /<w:pStyle\s+[^>]*w:val="ListBullet/i.test(content)) {
      listPrefix = '• ';
    }

    // Word Heading styles (Heading 1-3, Title) mark section titles: emit them
    // as markdown headings so the parser creates a named section (and the
    // export then shows a divider page). Plain bold text is NOT a heading —
    // a bare word like "Histology" with no Heading style is still swallowed
    // by the parser, so such files need real Heading styles (or "# Name").
    const headingMatch = content.match(/<w:pStyle\s+[^>]*w:val="(Heading[1-3]|Title)"/i);
    const headingPrefix = headingMatch ? '# ' : '';

    // Extract text runs: <w:r>...</w:r>
    const runRegex = /<w:r(?:\s+[^>]*)?>([\s\S]*?)<\/w:r>/g;
    let rMatch;
    let pText = '';
    let redLen = 0;
    let totalLen = 0;

    while ((rMatch = runRegex.exec(content)) !== null) {
      const rContent = rMatch[1];

      // Check run properties
      const rPrMatch = rContent.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/);
      let isRed = false;
      let isBold = false;
      let isHighlight = false;

      if (rPrMatch) {
        const rPr = rPrMatch[1];
        const colorM = rPr.match(/<w:color\s+[^>]*w:val="([A-Fa-f0-9]{6})"/);
        if (colorM && isRedHex(colorM[1])) isRed = true;

        if (options.boldAsCorrect && /<w:b(?:\s|\/|>)/.test(rPr) && !/<w:b\s+[^>]*w:val="0"/.test(rPr)) {
          isBold = true;
        }
        if (options.highlightAsCorrect && /<w:highlight(?:\s|\/|>)/.test(rPr) && !/<w:highlight\s+[^>]*w:val="none"/.test(rPr)) {
          isHighlight = true;
        }
      }

      // Extract text, tabs, and brs. Word writes <w:br /> / <w:tab /> with a
      // space before "/>" (and sometimes <w:cr/> for a line break), so the
      // token patterns must allow that space — otherwise the break is
      // silently dropped and two logical lines glue together with no space
      // ("cells12.", "filtrationd)").
      const textTokenRegex = /<w:t(?:\s+[^>]*)?>([^<]*)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>|<w:cr\s*\/>/g;
      let tToken;
      while ((tToken = textTokenRegex.exec(rContent)) !== null) {
        if (tToken[0].startsWith('<w:tab')) {
          pText += ' ';
        } else if (tToken[0].startsWith('<w:br') || tToken[0].startsWith('<w:cr')) {
          pText += '\n';
        } else if (tToken[1]) {
          const runStr = decodeXml(tToken[1]);
          pText += runStr;
          const visibleLength = runStr.replace(/\s+/g, '').length;
          totalLen += visibleLength;
          if (isRed || isBold || isHighlight) {
            redLen += visibleLength;
          }
        }
      }
    }

    // Normalise typography & whitespace per line segment. A paragraph can
    // hold several logical lines separated by <w:br/> (Shift+Enter in Word:
    // two options, or an option plus the next question stem, in one
    // paragraph). Collapsing the whole paragraph to one line used to glue
    // them together ("b) Macrophages c) ... 12. What is...?"), so the
    // line-based parser never saw the embedded stem/options. Split on the
    // line breaks instead and emit one line per segment.
    const cleanSegments = pText
      .split('\n')
      .map(seg => seg
        .replace(/[\u201C\u201D]/g, '"')
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/[\u2013\u2014]/g, '-')
        .replace(/[\u00A0\u200E\u200F\u202F]/g, ' ')
        .replace(/[\u00AD\u200B\u200C\u200D\uFEFF]/g, '')
        .replace(/\s+/g, ' ')
        .trim())
      .filter(seg => seg.length > 0);

    const isMostlyRed = totalLen > 0 && (redLen / totalLen) > 0.6;
    cleanSegments.forEach((cleanLine, segIdx) => {
      // Heading / list prefix belongs to the first segment only.
      let finalLine = (segIdx === 0 && headingPrefix) ? `${headingPrefix}${cleanLine}`
        : (segIdx === 0 && listPrefix) ? `${listPrefix}${cleanLine}`
        : cleanLine;
      // Correct-answer mark (was: whole-paragraph red) lands on the last
      // segment, so a single-line paragraph behaves exactly as before.
      if (isMostlyRed && segIdx === cleanSegments.length - 1) {
        finalLine += ' ✓';
      }
      lines.push(finalLine);
    });

    // Embedded images: a paragraph holding only a drawing produced no text
    // above, so it used to be silently dropped. Emit a placeholder line in
    // its place so the importer can attach the image to this question.
    // (Drawings inside table cells are not handled yet.)
    const drawingMatches = [...content.matchAll(/<a:blip[^>]*r:embed="([^"]+)"|<v:imagedata[^>]*r:id="([^"]+)"/g)];
    for (const dm of drawingMatches) {
      const relId = dm[1] || dm[2];
      const target = relTargets.get(relId);
      if (!target) { unsupportedImageCount++; continue; }
      const key = 'word/' + String(target).replace(/^\/+/, '').replace(/^word\//, '');
      const bytes = unzipped[key];
      if (!bytes) { unsupportedImageCount++; continue; }
      const filename = String(target).split('/').pop();
      const mime = sniffDocxImageMime(bytes, filename);
      if (!DOCX_SUPPORTED_IMAGE_MIMES.includes(mime)) { unsupportedImageCount++; continue; }
      images.push({ relId, filename, mime, bytes });
      lines.push(docxImagePlaceholder(relId));
    }
  }

  const resultText = lines.join('\n');
  const hasImagesOnly = resultText.length < 50 && imageCount > 0;

  return {
    text: resultText,
    metadata: {
      imageCount,
      paragraphCount,
      hasImagesOnly,
      extractedImageCount: images.length,
      unsupportedImageCount
    },
    images
  };
}
