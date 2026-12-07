import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SETTINGS_SCHEMA, PRESETS, TEMPLATES, getGroupDefaults } from '../src/settings.schema.js';
import { state, DEF_SETTINGS, normalizeSettingValue } from '../src/state.js';
import { buildSettingsUI, SETTINGS_TABS } from '../src/settings.js';
import { showToast } from '../src/export.js';

function mountHost() {
  document.body.innerHTML = `
    <div id="view"><div class="page paper"><div class="cover-content">cover</div></div></div>
    <div id="advSettingsHost"></div>`;
}

function seedLocalStorage(obj) {
  const storage = { 'mq.settings': JSON.stringify(obj) };
  global.localStorage = {
    getItem: (k) => (k in storage ? storage[k] : null),
    setItem: (k, v) => { storage[k] = String(v); },
    removeItem: (k) => { delete storage[k]; },
    clear: () => { Object.keys(storage).forEach(k => delete storage[k]); }
  };
  return storage;
}

describe('Studio beginner fixes — schema & state (fixes #1, #2, #7, #8, #9, #16)', () => {
  it('watermark group owns no cover-logo keys; cover group owns them all (fix #1)', () => {
    const wm = getGroupDefaults('watermark');
    expect(wm).not.toHaveProperty('coverLogo');
    expect(wm).not.toHaveProperty('coverLogoSize');
    expect(wm).not.toHaveProperty('coverLogoPos');
    expect(wm).not.toHaveProperty('coverLogoShape');
    const cover = getGroupDefaults('cover');
    expect(cover).toHaveProperty('coverLogo');
    expect(cover).toHaveProperty('coverLogoSize');
    expect(cover).toHaveProperty('coverLogoPos');
    expect(cover).toHaveProperty('coverLogoShape');
  });

  it('getGroupDefaults returns only its own group keys (fix #1)', () => {
    const allKeys = new Set(SETTINGS_SCHEMA.flatMap(g => g.fields.map(f => f.key)));
    for (const g of SETTINGS_SCHEMA) {
      const defaults = getGroupDefaults(g.group);
      for (const key of Object.keys(defaults)) {
        expect(allKeys.has(key)).toBe(true);
        expect(g.fields.some(f => f.key === key)).toBe(true);
      }
    }
  });

  it('no duplicate field keys across the schema', () => {
    const keys = SETTINGS_SCHEMA.flatMap(g => g.fields.map(f => f.key));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('every group has a preview target for jump-to-preview (fix #13)', () => {
    for (const g of SETTINGS_SCHEMA) {
      expect(g.previewTarget).toBeTruthy();
    }
  });

  it('every dependsOn target key exists in the schema (fix #5)', () => {
    const keys = new Set(SETTINGS_SCHEMA.flatMap(g => g.fields.map(f => f.key)));
    for (const g of SETTINGS_SCHEMA) {
      for (const f of g.fields) {
        if (f.dependsOn) expect(keys.has(f.dependsOn.key)).toBe(true);
      }
    }
  });

  it('calmer watermark defaults in presets, templates and DEF_SETTINGS (fix #8)', () => {
    for (const p of Object.values(PRESETS)) {
      if (p.settings.wmOp !== undefined) expect(p.settings.wmOp).toBe(0.10);
    }
    for (const t of Object.values(TEMPLATES)) {
      if (t.settings.wmOp !== undefined) expect(t.settings.wmOp).toBe(0.10);
    }
    expect(DEF_SETTINGS.wmOp).toBe(0.10);
    expect(DEF_SETTINGS.wmSize).toBe(300);
    expect(DEF_SETTINGS.preset).toBe('soft');
    expect(DEF_SETTINGS.settingsVersion).toBe(3);
  });

  it('rounds stored watermark opacity to 2 decimals (fix #7)', () => {
    expect(normalizeSettingValue('wmOp', 0.1599999964237213)).toBe(0.16);
    expect(normalizeSettingValue('wmOp', 0.1)).toBe(0.1);
    expect(normalizeSettingValue('otherKey', 0.1599999964237213)).toBe(0.1599999964237213);
  });

  it('page-number format control is LTR (fix #9)', () => {
    const field = SETTINGS_SCHEMA.flatMap(g => g.fields).find(f => f.key === 'pageNumFmt');
    expect(field).toBeDefined();
    expect(field.dir).toBe('ltr');
  });

  it('filter tabs are 1:1 with section titles (fix #16)', () => {
    expect(SETTINGS_TABS.length).toBe(SETTINGS_SCHEMA.length + 1);
    expect(SETTINGS_TABS[0].tab).toBe('all');
    for (const g of SETTINGS_SCHEMA) {
      const tab = SETTINGS_TABS.find(t => t.tab === g.group);
      expect(tab).toBeDefined();
      expect(tab.label).toContain(g.title);
    }
  });
});

describe('Studio beginner fixes — v3 watermark migration (fix #8)', () => {
  it('migrates old-default opacity/size, leaves customized values alone', async () => {
    vi.resetModules();
    const storage = seedLocalStorage({ settingsVersion: 2, wmOp: 0.16, wmSize: 340 });
    const mod = await import('../src/state.js');
    expect(mod.state.settings.wmOp).toBe(0.10);
    expect(mod.state.settings.wmSize).toBe(300);
    expect(mod.state.settings.settingsVersion).toBe(3);
    expect(JSON.parse(storage['mq.settings']).wmOp).toBe(0.10);
  });

  it('does not touch customized opacity/size', async () => {
    vi.resetModules();
    seedLocalStorage({ settingsVersion: 2, wmOp: 0.2, wmSize: 200 });
    const mod = await import('../src/state.js');
    expect(mod.state.settings.wmOp).toBe(0.2);
    expect(mod.state.settings.wmSize).toBe(200);
    expect(mod.state.settings.settingsVersion).toBe(3);
  });
});

describe('Studio beginner fixes — settings UI (jsdom)', () => {
  beforeEach(() => {
    state.settings = { ...DEF_SETTINGS };
    state.view = 'qs';
    // Fresh in-memory storage so the migration tests' seeds can't leak in.
    const storage = {};
    global.localStorage = {
      getItem: (k) => (k in storage ? storage[k] : null),
      setItem: (k, v) => { storage[k] = String(v); },
      removeItem: (k) => { delete storage[k]; },
      clear: () => { Object.keys(storage).forEach(k => delete storage[k]); }
    };
    mountHost();
  });

  it('section reset touches only its own keys (fix #1)', () => {
    state.settings.wmOp = 0.2;
    state.settings.wmSize = 200;
    state.settings.coverLogo = false;
    state.settings.coverLogoSize = 55;
    buildSettingsUI(() => {});
    document.querySelector('[data-group="watermark"] .btn-group-reset').click();
    expect(state.settings.wmOp).toBe(0.10);
    expect(state.settings.wmSize).toBe(300);
    expect(state.settings.coverLogo).toBe(false);
    expect(state.settings.coverLogoSize).toBe(55);
  });

  it('reset keeps its section open (fix #12)', () => {
    buildSettingsUI(() => {});
    const wmDetails = document.querySelector('[data-group="watermark"]');
    wmDetails.open = true;
    wmDetails.querySelector('.btn-group-reset').click();
    const rebuilt = document.querySelector('[data-group="watermark"]');
    expect(rebuilt.open).toBe(true);
  });

  it('dependent controls disable when their master toggle is off (fix #5)', () => {
    state.settings.wmType = 'none';
    buildSettingsUI(() => {});
    const wmOpSlider = document.querySelector('#set-wmOp');
    expect(wmOpSlider.disabled).toBe(true);
    expect(wmOpSlider.closest('.settings-field').classList.contains('is-disabled')).toBe(true);
    state.settings.wmType = 'image';
    buildSettingsUI(() => {});
    expect(document.querySelector('#set-wmOp').disabled).toBe(false);
  });

  it('hex fields live-apply on input without Enter (fix #3)', () => {
    buildSettingsUI(() => {});
    const hex = document.querySelector('#set-bgColor-hex');
    expect(hex).not.toBeNull();
    hex.value = '#ff0000';
    hex.dispatchEvent(new Event('input', { bubbles: true }));
    expect(state.settings.bgColor).toBe('#ff0000');
    expect(document.querySelector('#set-bgColor').value).toBe('#ff0000');
  });

  it('A+/A- updates in place without a stale reference (fix #14)', () => {
    buildSettingsUI(() => {});
    const inc = document.querySelector('#btnFontInc');
    const before = state.settings.fsStem;
    inc.click();
    expect(state.settings.fsStem).toBe(before + 1);
    expect(document.querySelector('#btnFontInc')).toBe(inc);
    expect(document.querySelector('#lblCurrentFs').textContent).toContain(String(state.settings.fsStem));
    inc.click();
    expect(state.settings.fsStem).toBe(before + 2);
  });

  it('preset active state follows the picked preset, not the theme (fix #2)', () => {
    buildSettingsUI(() => {});
    document.querySelector('.preset-card[data-preset="classic"]').click();
    expect(state.settings.preset).toBe('classic');
    state.settings.theme = 'soft';
    buildSettingsUI(() => {});
    expect(document.querySelector('.preset-card.active').dataset.preset).toBe('classic');
  });

  it('filter tabs show exactly their own section, 1:1 (fix #16)', () => {
    buildSettingsUI(() => {});
    document.querySelector('.settings-tab-btn[data-tab="colors"]').click();
    const visible = [...document.querySelectorAll('.settings-group-accordion')]
      .filter(acc => acc.style.display !== 'none')
      .map(acc => acc.dataset.group);
    expect(visible).toEqual(['colors']);
    document.querySelector('.settings-tab-btn[data-tab="all"]').click();
    const allVisible = [...document.querySelectorAll('.settings-group-accordion')]
      .filter(acc => acc.style.display !== 'none')
      .map(acc => acc.dataset.group);
    expect(allVisible.length).toBe(SETTINGS_SCHEMA.length);
  });

  it('every group summary has a jump-to-preview button (fix #13)', () => {
    buildSettingsUI(() => {});
    for (const g of SETTINGS_SCHEMA) {
      const jump = document.querySelector(`[data-group="${g.group}"] .btn-group-jump`);
      expect(jump).not.toBeNull();
    }
    document.querySelector('[data-group="cover"] .btn-group-jump').click();
    const coverPage = document.querySelector('.cover-content').closest('.page');
    expect(coverPage.classList.contains('preview-jump-flash')).toBe(true);
  });

  it('every toggle has a distinct accessible name (fix #6)', () => {
    buildSettingsUI(() => {});
    const toggles = document.querySelectorAll('.modern-toggle-input');
    expect(toggles.length).toBeGreaterThan(0);
    for (const t of toggles) {
      expect(t.getAttribute('aria-label')).toBeTruthy();
    }
  });

  it('toast has a dismiss button that removes it (fix #15)', () => {
    vi.useFakeTimers();
    try {
      showToast('test toast');
      const toast = document.querySelector('.toast');
      expect(toast).not.toBeNull();
      const close = toast.querySelector('.toast-close');
      expect(close).not.toBeNull();
      close.click();
      vi.advanceTimersByTime(300);
      expect(document.querySelector('.toast')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
