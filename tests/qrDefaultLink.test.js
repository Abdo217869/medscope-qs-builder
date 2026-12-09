import { describe, it, expect } from 'vitest';
import { DEF_SETTINGS, migrateQrUrl, DEFAULT_QR_URL, OLD_QR_URLS } from '../src/state.js';
import { SETTINGS_SCHEMA, buildDefaultSettings } from '../src/settings.schema.js';

describe('QR default link (Linktree)', () => {
  it('defaults the cover QR link to the Linktree in code and schema', () => {
    expect(DEFAULT_QR_URL).toBe('https://linktr.ee/medscopers');
    expect(DEF_SETTINGS.coverQrUrl).toBe('https://linktr.ee/medscopers');
    expect(buildDefaultSettings().coverQrUrl).toBe('https://linktr.ee/medscopers');
    const field = SETTINGS_SCHEMA.flatMap(g => g.fields || []).find(f => f.key === 'coverQrUrl');
    expect(field).toBeDefined();
    expect(field.default).toBe('https://linktr.ee/medscopers');
  });

  it('migrates only the old Telegram defaults', () => {
    expect(migrateQrUrl('https://t.me/medscope')).toBe('https://linktr.ee/medscopers');
    expect(migrateQrUrl('https://t.me/medscope_mentors')).toBe('https://linktr.ee/medscopers');
    expect(OLD_QR_URLS).toEqual(['https://t.me/medscope', 'https://t.me/medscope_mentors']);
  });

  it('leaves custom links untouched', () => {
    expect(migrateQrUrl('https://t.me/my_channel')).toBe('https://t.me/my_channel');
    expect(migrateQrUrl('https://example.com/qr')).toBe('https://example.com/qr');
    expect(migrateQrUrl('')).toBe('');
    expect(migrateQrUrl(undefined)).toBe(undefined);
    expect(migrateQrUrl(null)).toBe(null);
  });
});
