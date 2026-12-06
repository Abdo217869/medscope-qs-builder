import { describe, it, expect } from 'vitest';
import {
  CROP_ASPECTS,
  clampCropRect,
  fitAspectRect,
  scaleRect,
  fullCropRect
} from '../src/imageCrop.js';
import {
  cacheQuestionImageRecord,
  getCachedQuestionImage,
  deleteQuestionImageFully
} from '../src/questionImages.js';

describe('crop rect math (pure, no canvas)', () => {
  it('clamps a rect inside the image bounds', () => {
    expect(clampCropRect({ x: -20, y: -10, w: 500, h: 400 }, 356, 313)).toEqual({
      x: 0, y: 0, w: 356, h: 313
    });
    expect(clampCropRect({ x: 300, y: 250, w: 100, h: 100 }, 356, 313)).toEqual({
      x: 256, y: 213, w: 100, h: 100
    });
    expect(clampCropRect({ x: 10, y: 20, w: 100, h: 80 }, 356, 313)).toEqual({
      x: 10, y: 20, w: 100, h: 80
    });
  });

  it('raises a too-small rect to the minimum size', () => {
    expect(clampCropRect({ x: 50, y: 50, w: 2, h: 3 }, 356, 313)).toEqual({
      x: 50, y: 50, w: 16, h: 16
    });
    expect(clampCropRect({ x: 0, y: 0, w: 1, h: 1 }, 10, 8, 4)).toEqual({
      x: 0, y: 0, w: 4, h: 4
    });
  });

  it('handles missing / non-finite fields as the full image', () => {
    expect(clampCropRect({}, 200, 100)).toEqual({ x: 0, y: 0, w: 200, h: 100 });
    expect(clampCropRect({ x: NaN, y: NaN, w: NaN, h: NaN }, 200, 100)).toEqual({
      x: 0, y: 0, w: 200, h: 100
    });
  });

  it('fitAspectRect keeps the centre and the ratio', () => {
    // Free ratio: unchanged (only clamped).
    expect(fitAspectRect({ x: 10, y: 10, w: 100, h: 50 }, 0, 356, 313)).toEqual({
      x: 10, y: 10, w: 100, h: 50
    });
    // Square from a wide rect: largest 1:1 rect inside it, centred.
    expect(fitAspectRect({ x: 0, y: 0, w: 200, h: 100 }, 1, 356, 313)).toEqual({
      x: 50, y: 0, w: 100, h: 100
    });
    // 16:9 from a tall rect: largest 16:9 rect inside it, centred.
    const r = fitAspectRect({ x: 0, y: 0, w: 100, h: 200 }, 16 / 9, 356, 313);
    expect(r.w).toBe(100);
    expect(r.h).toBe(Math.round(100 / (16 / 9)));
    expect(r.x).toBe(0);
    expect(r.w / r.h).toBeCloseTo(16 / 9, 1);
  });

  it('fitAspectRect never exceeds the image', () => {
    const r = fitAspectRect({ x: 0, y: 0, w: 356, h: 313 }, 16 / 9, 356, 313);
    expect(r.w).toBeLessThanOrEqual(356);
    expect(r.h).toBeLessThanOrEqual(313);
    expect(r.w / r.h).toBeCloseTo(16 / 9, 1);
  });

  it('scaleRect scales display <-> natural px', () => {
    expect(scaleRect({ x: 10, y: 20, w: 100, h: 50 }, 0.5)).toEqual({
      x: 5, y: 10, w: 50, h: 25
    });
    expect(scaleRect({ x: 5, y: 10, w: 50, h: 25 }, 2)).toEqual({
      x: 10, y: 20, w: 100, h: 50
    });
  });

  it('exposes the aspect presets incl. free / square / 16:9 / 4:3', () => {
    const keys = CROP_ASPECTS.map(a => a.key);
    expect(keys).toContain('free');
    expect(keys).toContain('1:1');
    expect(keys).toContain('16:9');
    expect(keys).toContain('4:3');
    expect(CROP_ASPECTS.find(a => a.key === 'free').ratio).toBe(0);
    expect(CROP_ASPECTS.find(a => a.key === '16:9').ratio).toBeCloseTo(16 / 9, 5);
  });

  it('fullCropRect covers the whole record', () => {
    expect(fullCropRect({ width: 356, height: 313 })).toEqual({
      x: 0, y: 0, w: 356, h: 313
    });
  });
});

describe('crop record tree delete (origId chain)', () => {
  it('deletes a crop and its original when nothing else references it', async () => {
    cacheQuestionImageRecord({ id: 'qimg_orig1', dataUrl: 'data:image/png;base64,AAA', width: 100, height: 50, mime: 'image/png' });
    cacheQuestionImageRecord({ id: 'qimg_crop1', dataUrl: 'data:image/png;base64,BBB', width: 80, height: 40, mime: 'image/png', origId: 'qimg_orig1' });
    await deleteQuestionImageFully('idb:qimg_crop1', []);
    expect(getCachedQuestionImage('qimg_crop1')).toBeNull();
    expect(getCachedQuestionImage('qimg_orig1')).toBeNull();
  });

  it('keeps the original when another question still references it', async () => {
    cacheQuestionImageRecord({ id: 'qimg_orig2', dataUrl: 'data:image/png;base64,AAA', width: 100, height: 50, mime: 'image/png' });
    cacheQuestionImageRecord({ id: 'qimg_crop2', dataUrl: 'data:image/png;base64,BBB', width: 80, height: 40, mime: 'image/png', origId: 'qimg_orig2' });
    const sections = [{ name: 'S', qs: [{ image: 'idb:qimg_orig2' }] }];
    await deleteQuestionImageFully('idb:qimg_crop2', sections);
    expect(getCachedQuestionImage('qimg_crop2')).toBeNull();
    expect(getCachedQuestionImage('qimg_orig2')).not.toBeNull();
  });

  it('deleting a plain (uncropped) image only removes that record', async () => {
    cacheQuestionImageRecord({ id: 'qimg_plain1', dataUrl: 'data:image/png;base64,AAA', width: 100, height: 50, mime: 'image/png' });
    await deleteQuestionImageFully('idb:qimg_plain1', []);
    expect(getCachedQuestionImage('qimg_plain1')).toBeNull();
  });
});
