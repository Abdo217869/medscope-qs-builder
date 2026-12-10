import { describe, it, expect } from 'vitest';
import { buildPageImageKey } from '../src/pdfExporter.js';

// Regression test: the exported ANSWERS PDF showed the QUESTIONS cover
// ("Final blood 30 Qs", no " — Answers" line) instead of the answers cover.
// The page-image cache key was `length` + first 80 chars of the page HTML,
// and the two covers have identical length and identical opening tags when
// the titles are equal-length — "Final blood 30 Qs" vs "Final blood 30 As"
// (18 chars each), empty subtitle (no <h2> in either), and the suffix
// dropped because the titles differ — so the answers export reused the
// questions cover image cached by the background precompute ('qs' runs
// before 'as'). The key is now a hash of the FULL page HTML: it collides
// only for genuinely identical pages (e.g. section dividers), where reuse
// is intended.
describe('buildPageImageKey', () => {
  const coverOpen =
    '<div class="page paper soft-theme cover-full" data-page="1" style="--pf:&quot;Source Serif 4&quot;, Georgia, serif;width:794px;height:1123px">' +
    '<div class="cover-content cover-layout-band"><div class="cover-logo-wrap">' +
    '<img src="./medscope-watermark-default.png"></div><h1 data-page-text="title">';
  const coverClose =
    '</h1><div class="orn">◆ ◆ ◆</div><p class="cover-by">By: Medscope team</p></div></div>';

  it('gives different keys to the questions and answers covers when the titles are equal-length', () => {
    const qsCover = `${coverOpen}Final blood 30 Qs${coverClose}`;
    const asCover = `${coverOpen}Final blood 30 As${coverClose}`;
    // The old key (length + first 80 chars) was identical for these two —
    // that collision is exactly what served the wrong cover.
    expect(qsCover.length).toBe(asCover.length);
    expect(qsCover.slice(0, 80)).toBe(asCover.slice(0, 80));
    expect(buildPageImageKey(qsCover)).not.toBe(buildPageImageKey(asCover));
  });

  it('gives the same key to genuinely identical pages (e.g. section dividers)', () => {
    const divider =
      '<div class="page paper" data-page="2"><div class="section-cover-page"><h1>Biochemistry</h1></div></div>';
    expect(buildPageImageKey(divider)).toBe(buildPageImageKey(divider));
  });

  it('is deterministic', () => {
    const html = '<div class="page">x</div>';
    expect(buildPageImageKey(html)).toBe(buildPageImageKey(html));
    expect(buildPageImageKey(html)).toMatch(/^pg_[0-9a-f]{8}$/);
  });
});
