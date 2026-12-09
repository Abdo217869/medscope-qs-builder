import { describe, it, expect } from 'vitest';
import { EXTRACTION_CACHE_VERSION, buildExtractionCacheKey } from '../src/import/fileProcessor.js';

// Regression test for the PR #9 follow-up: PR #9 fixed docx multi-line
// paragraph splitting in readDocx, but a file imported BEFORE the fix was
// still served from the IndexedDB extraction cache — the cache key is
// versioned, and the version was never bumped, so the fixed code never ran
// for it and the editor kept showing the pre-fix glued text ("6d) 8").
// Bumping the version invalidates every v2 cached extraction.
describe('extraction cache version', () => {
  it('is v3 so pre-fix (v2) cached extractions are invalidated', () => {
    expect(EXTRACTION_CACHE_VERSION).toBe('v3');
  });

  it('builds the cache key from the version + file identity', () => {
    const file = {
      name: 'Final_Blood_Organized_2026.docx',
      size: 180179,
      lastModified: 1765312345678,
    };
    expect(buildExtractionCacheKey(file)).toBe(
      'v3_Final_Blood_Organized_2026.docx_180179_1765312345678'
    );
    // The same file under the old version had a different key, so it is
    // re-extracted with the fixed code instead of served stale.
    expect(buildExtractionCacheKey(file)).not.toBe(
      'v2_Final_Blood_Organized_2026.docx_180179_1765312345678'
    );
  });
});
