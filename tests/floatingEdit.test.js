import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { parse } from '../src/parser.js';
import { qHTML } from '../src/paper.js';
import { state, DEF_SETTINGS } from '../src/state.js';
import { renderEditorHTML } from '../src/editor.js';
import {
  PAGE_TEXT_FIELDS,
  addQuestionToSection,
  addSection,
  buildQuickEditPanelHTML,
  createBlankQuestion,
  jumpToQuestion,
  jumpToSection,
  mountFab,
  qepMatches,
  renderFabHTML,
  syncFabVisibility
} from '../src/floatingEdit.js';

describe('stable question ids (floating edit jump target)', () => {
  it('assigns deterministic positional ids to parsed MCQ questions', () => {
    const res = parse(`# Physiology

1- What is shown?
a) Heart *
b) Lung

2- What is next?
a) A *
b) B
`, '');
    expect(res.sections[0].qs[0].id).toBe('q_0_0');
    expect(res.sections[0].qs[1].id).toBe('q_0_1');
  });

  it('keeps the same ids across re-parses of the same text', () => {
    const text = '# Physiology\n\n1- What is shown?\na) Heart *\nb) Lung\n';
    const a = parse(text, '');
    const b = parse(text, '');
    expect(a.sections[0].qs[0].id).toBe(b.sections[0].qs[0].id);
  });

  it('qHTML tags the question with its id for edit-on-page', () => {
    const q = { id: 'q_0_0', num: 1, stem: 'What is shown?', opts: ['Heart', 'Lung'], ans: 0, expl: '' };
    const html = qHTML(q, 1, false, {});
    expect(html).toContain('data-qid="q_0_0"');
    const noId = qHTML({ num: 1, stem: 'Plain?', opts: ['A', 'B'], ans: 0, expl: '' }, 1, false, {});
    expect(noId).toContain('data-qid=""');
  });
});

describe('add question / add section (FAB gaps)', () => {
  let savedSections;
  beforeEach(() => {
    savedSections = state.data.sections;
    state.data.sections = [];
  });
  afterEach(() => {
    state.data.sections = savedSections;
  });

  it('creates a blank MCQ question with placeholder options that survive text round-trip', () => {
    const q = createBlankQuestion(1);
    expect(q.type).toBe('mcq');
    expect(q.opts).toHaveLength(4);
    expect(q.opts.every(o => o && o.length > 0)).toBe(true);
    expect(q.ans).toBeNull();
    expect(q.id.startsWith('q_')).toBe(true);
  });

  it('addQuestionToSection creates a section when there is none', () => {
    const { s, q, id } = addQuestionToSection();
    expect(s).toBe(0);
    expect(q).toBe(0);
    expect(state.data.sections).toHaveLength(1);
    expect(state.data.sections[0].qs[0].id).toBe(id);
    expect(state.data.sections[0].qs[0].opts).toHaveLength(4);
  });

  it('addQuestionToSection appends to the last section', () => {
    addSection();
    addQuestionToSection();
    addQuestionToSection();
    expect(state.data.sections).toHaveLength(1);
    expect(state.data.sections[0].qs).toHaveLength(3);
  });

  it('addSection creates a named section with one blank question', () => {
    const { s } = addSection();
    expect(s).toBe(0);
    expect(state.data.sections[0].name).toBe('مادة جديدة');
    expect(state.data.sections[0].qs).toHaveLength(1);
    addSection();
    expect(state.data.sections).toHaveLength(2);
  });
});

describe('FAB menu markup', () => {
  it('renders the floating button and all seven menu actions', () => {
    const html = renderFabHTML();
    expect(html).toContain('fab-edit-btn');
    expect(html).toContain('data-fab-act="toggle"');
    expect(html).toContain('data-fab-act="addq"');
    expect(html).toContain('data-fab-act="addsec"');
    expect(html).toContain('data-fab-act="jump"');
    expect(html).toContain('data-fab-act="mcq"');
    expect(html).toContain('data-fab-act="essay"');
    expect(html).toContain('data-fab-act="sync"');
    expect(html).toContain('data-fab-act="preview"');
  });
});

describe('quick-edit panel', () => {
  let savedSections;
  let savedSettings;
  beforeEach(() => {
    savedSections = state.data.sections;
    savedSettings = { ...state.settings };
    state.data.sections = [
      { name: 'Physiology', qs: [
        { id: 'q_0_0', num: 1, stem: 'What is shown in the figure?', opts: ['Heart', 'Lung'], ans: 0, expl: '' },
        { id: 'q_0_1', num: 2, stem: 'Which vessel carries blood?', opts: ['Aorta', 'Vein'], ans: null, expl: '' }
      ] },
      { name: 'Histology', qs: [
        { id: 'q_1_0', num: 1, type: 'essay', label: 'Q1', stem: 'Describe the tissue.', parts: [], ans: null, expl: '' }
      ] }
    ];
    Object.assign(state.settings, DEF_SETTINGS);
  });
  afterEach(() => {
    state.data.sections = savedSections;
    Object.assign(state.settings, savedSettings);
  });

  it('lists every question with its id and a no-answer flag', () => {
    const html = buildQuickEditPanelHTML();
    expect(html).toContain('data-qid="q_0_0"');
    expect(html).toContain('data-qid="q_0_1"');
    expect(html).toContain('data-qid="q_1_0"');
    expect(html).toContain('data-noans="1"');
    expect(html).toContain('Physiology');
    expect(html).toContain('Histology');
    expect(html).toContain('Which vessel carries blood?');
  });

  it('lists the page-text fields incl. title / header / footer / watermark', () => {
    const html = buildQuickEditPanelHTML();
    for (const key of ['title', 'header', 'footer', 'wmText', 'wmOp', 'wmSize', 'wmPos']) {
      expect(html).toContain(`data-qep-key="${key}"`);
    }
    expect(PAGE_TEXT_FIELDS.map(f => f.key)).toContain('subtitle');
  });

  it('qepMatches filters by text and by the no-answer toggle', () => {
    expect(qepMatches('q1 what is shown physiology', false, '', false)).toBe(true);
    expect(qepMatches('q1 what is shown physiology', false, 'vessel', false)).toBe(false);
    expect(qepMatches('q2 which vessel carries blood physiology', true, 'VESSEL', false)).toBe(true);
    expect(qepMatches('q1 what is shown physiology', false, '', true)).toBe(false);
    expect(qepMatches('q2 which vessel carries blood physiology', true, '', true)).toBe(true);
    expect(qepMatches('q2 which vessel carries blood physiology', true, 'tissue', true)).toBe(false);
  });
});

describe('jump to card / section (jsdom)', () => {
  it('jumpToQuestion scrolls to the card and highlights it', () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <div class="ecard" data-qid="q_0_0"><textarea class="ecard-stem">Q1</textarea></div>
      <div class="ecard" data-qid="q_0_1"><textarea class="ecard-stem">Q2</textarea></div>`;
    document.body.appendChild(root);
    try {
      expect(jumpToQuestion('q_0_1', root)).toBe(true);
      const card = root.querySelector('[data-qid="q_0_1"]');
      expect(card.classList.contains('fab-highlight')).toBe(true);
      expect(jumpToQuestion('q_9_9', root)).toBe(false);
    } finally {
      root.remove();
    }
  });

  it('jumpToQuestion falls back to section/question indices', () => {
    const root = document.createElement('div');
    root.innerHTML = `<div class="ecard"><input data-s="1" data-q="2"></div>`;
    document.body.appendChild(root);
    try {
      expect(jumpToQuestion('', root, { s: 1, q: 2 })).toBe(true);
      expect(jumpToQuestion('', root, { s: 0, q: 0 })).toBe(false);
    } finally {
      root.remove();
    }
  });

  it('jumpToSection focuses the section name input', () => {
    const root = document.createElement('div');
    root.innerHTML = `<div class="edit-sec-card"><input class="sec-name-input" data-s="1" value="Histology"></div>`;
    document.body.appendChild(root);
    try {
      expect(jumpToSection(1, root, { focusName: true })).toBe(true);
      expect(document.activeElement).toBe(root.querySelector('.sec-name-input'));
      expect(jumpToSection(5, root)).toBe(false);
    } finally {
      root.remove();
    }
  });
});

describe('FAB mounted at body level (follows the viewport)', () => {
  // Regression test: the FAB used to be rendered inside the editor HTML
  // (renderEditorHTML), which sits inside a `.glass-card` whose
  // `backdrop-filter` makes it the containing block for fixed-position
  // descendants — so the `position: fixed` button positioned itself
  // against the card and scrolled away with the content instead of
  // following the viewport. It is now mounted once as a direct child of
  // <body>, and only shown while an editor is visible.
  let savedSections;
  let savedView;

  beforeEach(() => {
    savedSections = state.data.sections;
    savedView = state.view;
    state.data.sections = [
      { name: 'Physiology', qs: [
        { id: 'q_0_0', num: 1, stem: 'What is shown?', opts: ['A', 'B', 'C', 'D'], ans: 0, expl: '' }
      ] }
    ];
    document.body.innerHTML = `
      <section id="step1"></section>
      <section id="step2"><div id="editorHost"></div></section>
      <section id="step3" hidden><div id="view"></div></section>`;
  });

  afterEach(() => {
    document.querySelector('.fab-edit-wrap')?.remove();
    document.body.innerHTML = '';
    state.data.sections = savedSections;
    state.view = savedView;
  });

  it('mountFab appends exactly one wrap as a direct child of body', () => {
    const w1 = mountFab();
    const w2 = mountFab();
    expect(w1).toBe(w2);
    expect(w1.parentElement).toBe(document.body);
    expect(document.querySelectorAll('.fab-edit-wrap')).toHaveLength(1);
  });

  it('mountFab moves a stray copy rendered inside the editor out to body', () => {
    const host = document.getElementById('editorHost');
    host.innerHTML = renderFabHTML();
    expect(host.querySelector('.fab-edit-wrap')).not.toBeNull();
    const wrap = mountFab();
    expect(wrap.parentElement).toBe(document.body);
    expect(host.querySelector('.fab-edit-wrap')).toBeNull();
    expect(document.querySelectorAll('.fab-edit-wrap')).toHaveLength(1);
  });

  it('renderEditorHTML no longer embeds the FAB (empty and non-empty states)', () => {
    expect(renderEditorHTML()).not.toContain('fab-edit-wrap');
    expect(renderEditorHTML()).not.toContain('data-fab-act');
    state.data.sections = [];
    expect(renderEditorHTML()).not.toContain('fab-edit-wrap');
    expect(renderEditorHTML()).not.toContain('data-fab-act');
  });

  it('syncFabVisibility shows it on Step 2, hides it on Step 1 and Step 3 preview', () => {
    mountFab();
    const wrap = document.querySelector('.fab-edit-wrap');
    syncFabVisibility();
    expect(wrap.hidden).toBe(false);

    document.getElementById('step2').hidden = true;
    syncFabVisibility();
    expect(wrap.hidden).toBe(true);

    const s3 = document.getElementById('step3');
    s3.hidden = false;
    state.view = 'edit';
    syncFabVisibility();
    expect(wrap.hidden).toBe(false);

    state.view = 'qs';
    syncFabVisibility();
    expect(wrap.hidden).toBe(true);
  });

  it('clicking the toggle button opens the menu via the document-level handler', () => {
    mountFab();
    syncFabVisibility();
    const btn = document.querySelector('.fab-edit-btn');
    const menu = document.querySelector('.fab-menu');
    expect(menu.hidden).toBe(true);
    btn.click();
    expect(menu.hidden).toBe(false);
    expect(document.querySelector('.fab-edit-wrap').classList.contains('open')).toBe(true);
    // Clicking outside the button/menu closes it again.
    document.body.click();
    expect(menu.hidden).toBe(true);
    expect(document.querySelector('.fab-edit-wrap').classList.contains('open')).toBe(false);
  });
});
