import { describe, it, expect, beforeEach } from 'vitest';
import { renderPagesHTML, paperVars } from '../src/paper.js';
import { state, DEF_SETTINGS } from '../src/state.js';
import { PRESETS, FONT_OPTIONS } from '../src/settings.schema.js';

// Regression test: selecting the Classic preset (or any font whose stack
// contains double quotes, e.g. "Source Serif 4") used to empty the preview.
// paperVars() builds `--pf:"Source Serif 4", Georgia, serif` and that string
// was interpolated raw into style="..." on the page div, so the quote ended
// the attribute early and the browser dropped the page's styles/content.
// The fix escapes the vars string for the HTML attribute at the
// interpolation site only; paperVars() itself keeps the raw quotes because
// paginate.js assigns the same string to style.cssText, where &quot; would
// be wrong.

const QUOTED_FONTS = FONT_OPTIONS.filter(f => f.id.includes('"')).map(f => f.id);

function seedOneQuestion() {
  state.settings = { ...DEF_SETTINGS };
  state.data.sections = [
    {
      name: 'Histology',
      qs: [{ id: 'q_0_0', stem: 'Which is true about the thymus?', opts: ['A', 'B', 'C', 'D'], answer: 0 }],
    },
  ];
  state.excludedPages = new Set();
  // Minimal fixture: no cover / dividers / header / footer, one question page.
  state.settings.cover = false;
  state.settings.secPages = false;
  state.settings.header = '';
  state.settings.footer = '';
  state.settings.pageNums = false;
}

function parsePages(html) {
  const wrap = document.createElement('div');
  wrap.innerHTML = html;
  return [...wrap.querySelectorAll('.page')];
}

describe('Classic preset preview — quoted font stacks', () => {
  beforeEach(seedOneQuestion);

  it('paperVars keeps raw quotes (the cssText path in paginate needs them)', () => {
    const vars = paperVars({ fontStem: '"Source Serif 4", Georgia, serif' });
    expect(vars).toContain('--pf:"Source Serif 4", Georgia, serif');
  });

  it.each(QUOTED_FONTS)('renders a page with font stack %s intact', (font) => {
    state.settings.fontStem = font;
    state.settings.fontOpt = font;
    const html = renderPagesHTML(false);
    const pages = parsePages(html);
    expect(pages.length).toBeGreaterThan(0);
    const qPage = pages.find(p => p.textContent.includes('Which is true about the thymus?'));
    expect(qPage).toBeDefined();
    // Quotes survive the HTML round-trip as the font-family value...
    expect(qPage.style.getPropertyValue('--pf')).toBe(font);
    // ...and the rest of the style attribute (width/height) survives too.
    expect(qPage.style.width).not.toBe('');
    expect(qPage.style.height).not.toBe('');
    // Raw HTML carries the quotes escaped, not terminating the attribute.
    const familyName = font.split('"')[1];
    expect(html).toContain(`--pf:&quot;${familyName}&quot;`);
  });

  it('Classic preset renders its questions instead of an empty preview', () => {
    Object.assign(state.settings, PRESETS.classic.settings);
    state.settings.cover = false;
    state.settings.secPages = false;
    const html = renderPagesHTML(false);
    const pages = parsePages(html);
    const qPage = pages.find(p => p.textContent.includes('Which is true about the thymus?'));
    expect(qPage).toBeDefined();
    expect(qPage.style.getPropertyValue('--pf')).toBe('"Source Serif 4", Georgia, serif');
    expect(qPage.style.width).not.toBe('');
  });
});
