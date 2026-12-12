import { webcrypto } from 'node:crypto';
if (!globalThis.crypto?.subtle) { Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true }); }
import test from 'node:test';
import assert from 'node:assert/strict';

function createDomMock() {
  const noop = () => {};
  const els = new Map();

  function makeEl(id = '', dataset = {}) {
    if (id && els.has(id)) return els.get(id);
    const listeners = {};
    const cls = new Set(['hidden']);
    const el = {
      id,
      value: '',
      textContent: '',
      innerHTML: '',
      disabled: false,
      checked: false,
      scrollTop: 0,
      scrollHeight: 100,
      dataset: { ...dataset },
      style: { setProperty: noop },
      classList: {
        add: (...c) => c.forEach(x => cls.add(x)),
        remove: (...c) => c.forEach(x => cls.delete(x)),
        toggle: (c, f) => (f === undefined ? (cls.has(c) ? cls.delete(c) : cls.add(c)) : (f ? cls.add(c) : cls.delete(c))),
        contains: c => cls.has(c)
      },
      addEventListener: (ev, fn) => { (listeners[ev] ||= []).push(fn); },
      dispatch: (ev, extra = {}) => (listeners[ev] || []).forEach(fn => fn({ stopPropagation: noop, preventDefault: noop, target: el, ...extra })),
      click: () => (listeners.click || []).forEach(fn => fn({ stopPropagation: noop, preventDefault: noop, target: el })),
      querySelector: () => null,
      querySelectorAll: () => [],
      contains: () => false,
      closest: () => null,
      setAttribute: noop,
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }),
      focus: noop,
      appendChild: noop,
      remove: noop,
      children: []
    };
    if (id) els.set(id, el);
    return el;
  }

  const sidebarTabs = [
    makeEl('', { tab: 'plot' }),
    makeEl('', { tab: 'characters' })
  ];
  const selectorMap = {
    '.sidebar-tab': sidebarTabs
  };

  const doc = {
    getElementById: (id) => makeEl(id),
    createElement: () => makeEl(''),
    querySelector: (sel) => (selectorMap[sel] || [])[0] || null,
    querySelectorAll: (sel) => selectorMap[sel] || [],
    addEventListener: noop,
    documentElement: { classList: { toggle: noop, add: noop, remove: noop }, style: { setProperty: noop } },
    body: { classList: { toggle: noop } }
  };

  return { makeEl, sidebarTabs, doc };
}

test('UI smoke test: bindEvents and key toolbar, modal, and sidebar tab actions execute without error', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLucide = globalThis.lucide;
  const prevRaf = globalThis.requestAnimationFrame;

  const { makeEl, sidebarTabs, doc } = createDomMock();
  globalThis.document = doc;
  globalThis.window = { addEventListener: () => {}, innerWidth: 1280, innerHeight: 800 };
  globalThis.lucide = { createIcons: () => {} };
  globalThis.requestAnimationFrame = (cb) => { cb(); return 0; };

  try {
    const { appState, runtime } = await import('../js/state.js');
    const { bindEvents } = await import('../js/ui/bindings.js');
    const { setEngineHooks } = await import('../js/story-engine.js');
    const { renderAll, renderCharactersTab, renderPlotTab, renderMessages, renderInputModeButtons, scrollToBottom } = await import('../js/ui/render.js');
    const { showToast, openConfirm } = await import('../js/ui/feedback.js');

    setEngineHooks({
      renderAll,
      renderCharactersTab,
      renderPlotTab,
      renderMessages,
      renderInputModeButtons,
      scrollToBottom,
      showToast,
      openConfirm
    });

    bindEvents();

    // 1. Top-right AI quick switcher & full AI settings modal
    makeEl('btnAiSettings').click();
    assert.equal(makeEl('aiQuickSwitcherPopover').classList.contains('hidden'), false);
    makeEl('btnOpenFullAiSettings').click();
    assert.equal(makeEl('modalAiSettings').classList.contains('hidden'), false);

    // 2. Sidebar tabs (plot <-> characters)
    sidebarTabs[1].click();
    assert.equal(appState.activeTab, 'characters');
    assert.equal(makeEl('tabCharacters').classList.contains('hidden'), false);
    assert.equal(makeEl('tabPlot').classList.contains('hidden'), true);
    sidebarTabs[0].click();
    assert.equal(appState.activeTab, 'plot');
    assert.equal(makeEl('tabPlot').classList.contains('hidden'), false);

    // 3. Theme, font size, UI settings, script manager
    const prevFontSize = appState.fontSize;
    makeEl('btnFontInc').click();
    assert.equal(appState.fontSize, prevFontSize + 1);
    makeEl('btnFontDec').click();
    assert.equal(appState.fontSize, prevFontSize);
    makeEl('btnThemeToggle').click();
    makeEl('btnUiSettings').click();
    assert.equal(makeEl('modalUiSettings').classList.contains('hidden'), false);
    makeEl('btnScriptManager').click();
    assert.equal(makeEl('modalScriptManager').classList.contains('hidden'), false);

    // 4. Composer send button in mock mode (with abort cleanup)
    appState.aiConfig.provider = 'mock';
    makeEl('inputAction').value = '推開書房門';
    makeEl('btnSend').click();
    if (runtime.activeAbortController) runtime.activeAbortController.abort();
    while (runtime.isGenerating) await new Promise(r => setTimeout(r, 20));
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.lucide = prevLucide;
    globalThis.requestAnimationFrame = prevRaf;
  }
});

test('userInput Enter inserts newline on touch mobile (pointer: coarse) and sends on desktop (pointer: fine)', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLucide = globalThis.lucide;
  const prevRaf = globalThis.requestAnimationFrame;

  const { makeEl, doc } = createDomMock();
  let isCoarse = true;
  globalThis.document = doc;
  globalThis.window = {
    addEventListener: () => {},
    innerWidth: 390,
    innerHeight: 844,
    matchMedia: (q) => ({ matches: q === '(pointer: coarse)' ? isCoarse : (q === '(pointer: fine)' ? !isCoarse : false) })
  };
  globalThis.lucide = { createIcons: () => {} };
  globalThis.requestAnimationFrame = (cb) => { cb(); return 0; };

  try {
    const { appState, runtime } = await import('../js/state.js');
    const { bindEvents } = await import('../js/ui/bindings.js');
    const { setEngineHooks } = await import('../js/story-engine.js');
    const { renderAll, renderCharactersTab, renderPlotTab, renderMessages, renderInputModeButtons, scrollToBottom } = await import('../js/ui/render.js');
    const { showToast, openConfirm } = await import('../js/ui/feedback.js');

    setEngineHooks({ renderAll, renderCharactersTab, renderPlotTab, renderMessages, renderInputModeButtons, scrollToBottom, showToast, openConfirm });
    bindEvents();

    appState.aiConfig.provider = 'mock';
    const userInput = makeEl('userInput');
    userInput.value = '第一行文字';

    // Mobile (pointer: coarse): Enter should NOT call preventDefault or trigger generation
    let mobilePrevented = false;
    userInput.dispatch('keydown', { key: 'Enter', shiftKey: false, isComposing: false, preventDefault: () => { mobilePrevented = true; } });
    assert.equal(mobilePrevented, false);
    assert.equal(runtime.isGenerating, false);

    // Desktop (pointer: fine): Enter SHOULD call preventDefault and trigger send
    isCoarse = false;
    let desktopPrevented = false;
    userInput.dispatch('keydown', { key: 'Enter', shiftKey: false, isComposing: false, preventDefault: () => { desktopPrevented = true; } });
    assert.equal(desktopPrevented, true);
    if (runtime.activeAbortController) runtime.activeAbortController.abort();
    while (runtime.isGenerating) await new Promise(r => setTimeout(r, 20));
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.lucide = prevLucide;
    globalThis.requestAnimationFrame = prevRaf;
  }
});

test('btnThemeToggle remembers last light/dark presets and character cards render is-onstage + pin button', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLucide = globalThis.lucide;
  const prevRaf = globalThis.requestAnimationFrame;

  const { makeEl, doc } = createDomMock();
  globalThis.document = doc;
  globalThis.window = {
    addEventListener: () => {},
    innerWidth: 1280,
    innerHeight: 800,
    matchMedia: () => ({ matches: false })
  };
  globalThis.lucide = { createIcons: () => {} };
  globalThis.requestAnimationFrame = (cb) => { cb(); return 0; };

  try {
    const { appState } = await import('../js/state.js');
    const { bindEvents } = await import('../js/ui/bindings.js');
    const { renderCharactersTab } = await import('../js/ui/render.js');

    bindEvents();

    // Simulate user having picked sepia-dark & parchment previously, currently on parchment
    appState.uiPrefs.surfacePreset = 'parchment';
    appState.uiPrefs.lastLightPreset = 'parchment';
    appState.uiPrefs.lastDarkPreset = 'sepia-dark';

    const toggleBtn = makeEl('btnThemeToggle');
    toggleBtn.dispatch('click', {});
    assert.equal(appState.uiPrefs.surfacePreset, 'sepia-dark');

    toggleBtn.dispatch('click', {});
    assert.equal(appState.uiPrefs.surfacePreset, 'parchment');

    // Verify rendered HTML includes is-onstage and data-pin-char for non-protagonist cards
    renderCharactersTab();
    const listHtml = makeEl('characterList').innerHTML;
    assert.ok(listHtml.includes('is-protag'));
    assert.ok(listHtml.includes('is-onstage'));
    assert.ok(listHtml.includes('data-pin-char='));
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.lucide = prevLucide;
    globalThis.requestAnimationFrame = prevRaf;
  }
});

test('openConfirm supports Promise mode and btnGenerateKvSyncCode runs full 3-step confirmation before overwriting', async () => {
  const { doc, makeEl } = createDomMock();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLucide = globalThis.lucide;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevSession = globalThis.sessionStorage;
  const prevLocal = globalThis.localStorage;

  const makeStore = () => {
    const m = new Map();
    return {
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: (k) => m.delete(k),
      clear: () => m.clear()
    };
  };

  globalThis.document = doc;
  globalThis.window = {
    addEventListener: () => {},
    innerWidth: 1280,
    innerHeight: 800,
    matchMedia: () => ({ matches: false })
  };
  globalThis.lucide = { createIcons: () => {} };
  globalThis.requestAnimationFrame = (cb) => { cb(); return 0; };
  globalThis.sessionStorage = makeStore();
  globalThis.localStorage = makeStore();

  try {
    const { bindEvents } = await import('../js/ui/bindings.js');
    bindEvents();

    const codeInput = makeEl('inputKvSyncCode');
    const genBtn = makeEl('btnGenerateKvSyncCode');
    const okBtn = makeEl('btnConfirmOk');
    const cancelBtn = makeEl('btnConfirmCancel');
    const titleEl = makeEl('confirmTitle');

    const originalCode = 'ss1.existingcode123456.secretkey123456';
    codeInput.value = originalCode;

    // Case 1: Cancel on step 2 keeps originalCode
    genBtn.click();
    await Promise.resolve();
    assert.match(titleEl.textContent, /1 \/ 3/);
    assert.match(okBtn.textContent, /1\/3/);
    okBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.match(titleEl.textContent, /2 \/ 3/);
    assert.match(okBtn.textContent, /2\/3/);
    cancelBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(codeInput.value, originalCode);
    assert.equal(okBtn.textContent, '確認');

    // Case 2: Confirm all 3 steps generates a brand-new sync code
    genBtn.click();
    await Promise.resolve();
    assert.match(titleEl.textContent, /1 \/ 3/);
    okBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.match(titleEl.textContent, /2 \/ 3/);
    okBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.match(titleEl.textContent, /3 \/ 3/);
    assert.match(okBtn.textContent, /3\/3/);
    okBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.notEqual(codeInput.value, originalCode);
    assert.match(codeInput.value, /^ss1\./);
    assert.equal(okBtn.textContent, '確認');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.lucide = prevLucide;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.sessionStorage = prevSession;
    globalThis.localStorage = prevLocal;
  }
});

test('btnKvSyncDelete runs 3-step confirmation before deleting and css/app.css defines ml-auto', async () => {
  const fs = await import('node:fs');
  const css = fs.readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.ml-auto\s*\{\s*margin-left:\s*auto;/);

  const { doc, makeEl } = createDomMock();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLucide = globalThis.lucide;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevSession = globalThis.sessionStorage;
  const prevLocal = globalThis.localStorage;
  const prevFetch = globalThis.fetch;

  const makeStore = () => {
    const m = new Map();
    return {
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: (k) => m.delete(k),
      clear: () => m.clear()
    };
  };

  let deleteCalls = 0;
  globalThis.document = doc;
  globalThis.window = {
    addEventListener: () => {},
    innerWidth: 1280,
    innerHeight: 800,
    matchMedia: () => ({ matches: false })
  };
  globalThis.lucide = { createIcons: () => {} };
  globalThis.requestAnimationFrame = (cb) => { cb(); return 0; };
  globalThis.sessionStorage = makeStore();
  globalThis.localStorage = makeStore();
  globalThis.fetch = async (url, init) => {
    if (init?.method === 'DELETE') deleteCalls += 1;
    return { ok: true, status: 200, json: async () => ({ deleted: true }) };
  };

  try {
    const { bindEvents } = await import('../js/ui/bindings.js');
    const { generateSyncCode } = await import('../js/kv-sync.js');
    bindEvents();

    const codeInput = makeEl('inputKvSyncCode');
    const delBtn = makeEl('btnKvSyncDelete');
    const okBtn = makeEl('btnConfirmOk');
    const cancelBtn = makeEl('btnConfirmCancel');
    const titleEl = makeEl('confirmTitle');

    codeInput.value = generateSyncCode();

    // Cancel on step 2 -> no DELETE call
    delBtn.click();
    await Promise.resolve();
    assert.match(titleEl.textContent, /1 \/ 3/);
    assert.match(okBtn.textContent, /1\/3/);
    okBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.match(titleEl.textContent, /2 \/ 3/);
    assert.match(okBtn.textContent, /2\/3/);
    cancelBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(deleteCalls, 0);
    assert.equal(okBtn.textContent, '確認');

    // Confirm all 3 steps -> triggers DELETE
    delBtn.click();
    await Promise.resolve();
    assert.match(titleEl.textContent, /1 \/ 3/);
    okBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.match(titleEl.textContent, /2 \/ 3/);
    okBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.match(titleEl.textContent, /3 \/ 3/);
    assert.match(okBtn.textContent, /3\/3/);
    okBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(deleteCalls, 1);
    assert.equal(okBtn.textContent, '確認');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.lucide = prevLucide;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.sessionStorage = prevSession;
    globalThis.localStorage = prevLocal;
    globalThis.fetch = prevFetch;
  }
});
