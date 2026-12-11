import test from 'node:test';
import assert from 'node:assert/strict';
import { appState, STORAGE_KEY, SESSION_KEY_STORAGE, migrateLegacyModelId, PROVIDER_DEFAULT_MODELS, defaultModelForBaseUrl, normalizeBaseUrlKey, normalizeBaseUrlMap, sanitizeModelForBaseUrl } from '../js/state.js';
import { sanitizeImportedScript, saveState, loadState, scheduleSave, flushPendingSave, hasPendingSave, getStorageUsageInfo, getStorageLoadError, clearStorageLoadError, resetCorruptedStorage, setStorageHooks } from '../js/storage.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); }
  };
}

test('sanitizeImportedScript rejects invalid input and sanitizes valid script safely', () => {
  assert.throws(() => sanitizeImportedScript(null), /JSON 結構不符劇本格式/);
  assert.throws(() => sanitizeImportedScript({ title: '' }), /JSON 結構不符劇本格式/);

  const cleaned = sanitizeImportedScript({
    title: '  測試劇本  ',
    genre: '賽博龐克',
    currentScene: '雨夜霓虹街',
    clues: ['線索 A', '', '   '],
    characters: [
      { name: '主角', avatar: '🕶️', role: '駭客', active: true },
      { name: '' }
    ],
    messages: [
      { role: 'ai', content: '第一幕開始', usedModel: 'gemini-3.5-flash-lite', usage: { inputTokens: 1200, outputTokens: 340, estimated: false } },
      { role: 'unknown_role', content: '將被正規化為 user', usage: { inputTokens: 0, outputTokens: 0 } },
      { role: 'user', content: '', usage: 'invalid' }
    ],
    snapshots: [
      {
        label: '備份節點',
        createdAt: '12:00',
        messages: [
          { role: 'ai', content: '存檔內容', usage: { inputTokens: 500, outputTokens: 120, estimated: true } }
        ]
      }
    ]
  });

  assert.ok(cleaned);
  assert.equal(cleaned.title, '測試劇本');
  assert.equal(cleaned.clues[0], '線索 A');
  assert.equal(cleaned.characters.length, 2);
  assert.equal(cleaned.characters[1].name, '未命名角色');
  assert.equal(cleaned.characters[0].name, '主角');
  assert.equal(cleaned.messages.length, 3);
  assert.equal(cleaned.messages[1].role, 'user');
  assert.deepEqual(cleaned.messages[0].usage, { inputTokens: 1200, outputTokens: 340, estimated: false });
  assert.equal(cleaned.messages[1].usage, undefined);
  assert.equal(cleaned.messages[2].usage, undefined);
  assert.deepEqual(cleaned.snapshots[0].messages[0].usage, { inputTokens: 500, outputTokens: 120, estimated: true });
});

test('saveState & loadState isolate API keys in sessionStorage by default and never leak to localStorage', () => {
  globalThis.localStorage = createMemoryStorage();
  globalThis.sessionStorage = createMemoryStorage();

  appState.aiConfig.provider = 'gemini';
  appState.aiConfig.apiKeys.gemini = 'AQ.test-secret-key-12345';
  appState.aiConfig.persistApiKey = false;
  saveState();

  const savedLocal = JSON.parse(globalThis.localStorage.getItem(STORAGE_KEY));
  assert.equal(savedLocal.aiConfig.apiKeys.gemini, '', 'API key must be blanked in localStorage when persistApiKey is false');

  const savedSession = JSON.parse(globalThis.sessionStorage.getItem(SESSION_KEY_STORAGE));
  assert.equal(savedSession.providers.gemini, 'AQ.test-secret-key-12345');

  // Clear in-memory key and reload
  appState.aiConfig.apiKeys.gemini = '';
  loadState();
  assert.equal(appState.aiConfig.apiKeys.gemini, 'AQ.test-secret-key-12345');

  // Verify usage info reports non-zero bytes
  const usage = getStorageUsageInfo(globalThis.localStorage);
  assert.ok(usage.bytes > 0);
  assert.ok(usage.pct >= 0 && usage.pct <= 100);
});

test('loadState preserves corrupted JSON in localStorage and blocks saveState from overwriting', () => {
  globalThis.localStorage = createMemoryStorage();
  globalThis.sessionStorage = createMemoryStorage();
  const brokenRaw = '{"scripts": [{"title": "未寫完的長篇劇本"';
  globalThis.localStorage.setItem(STORAGE_KEY, brokenRaw);

  const ok = loadState();
  assert.equal(ok, false);
  const err = getStorageLoadError();
  assert.ok(err, 'storageLoadError should be populated');
  assert.equal(err.rawData, brokenRaw);

  // Subsequent saveState must NOT overwrite the original corrupted raw string,
  // and must tell the user the save was refused instead of failing silently
  const toasts = [];
  setStorageHooks({ showToast: (msg, type) => toasts.push({ msg, type }) });
  const saved = saveState();
  assert.equal(saved, false);
  assert.equal(globalThis.localStorage.getItem(STORAGE_KEY), brokenRaw);
  assert.deepEqual(toasts, [{ msg: '本機資料損壞未儲存，請先匯出備份再重置', type: 'warn' }]);
  setStorageHooks({ showToast: () => {} });

  // Explicit reset unlocks saving cleanly
  resetCorruptedStorage();
  assert.equal(getStorageLoadError(), null);
  assert.notEqual(globalThis.localStorage.getItem(STORAGE_KEY), brokenRaw);
});

test('loadState rejects invalid structure (non-object root or non-array scripts) without overwriting raw data', () => {
  globalThis.localStorage = createMemoryStorage();
  globalThis.sessionStorage = createMemoryStorage();

  const badStruct = JSON.stringify({ scripts: 'corrupted-not-array' });
  globalThis.localStorage.setItem(STORAGE_KEY, badStruct);

  assert.equal(loadState(), false);
  const err = getStorageLoadError();
  assert.ok(err);
  assert.match(err.message, /scripts 必須為陣列/);
  assert.equal(err.rawData, badStruct);
  assert.equal(saveState(), false);
  assert.equal(globalThis.localStorage.getItem(STORAGE_KEY), badStruct);

  clearStorageLoadError();
  assert.equal(getStorageLoadError(), null);
});

test('OpenAI default model and legacy migration transition retiring GPT-4.1 / GPT-4o models to gpt-6-luna', () => {
  assert.equal(PROVIDER_DEFAULT_MODELS.openai, 'gpt-6-luna');
  assert.equal(defaultModelForBaseUrl('https://api.openai.com/v1'), 'gpt-6-luna');
  assert.equal(migrateLegacyModelId('gpt-4.1-mini'), 'gpt-6-luna');
  assert.equal(migrateLegacyModelId('gpt-4.1'), 'gpt-6-luna');
  assert.equal(migrateLegacyModelId('gpt-4.1-nano'), 'gpt-6-luna');
  assert.equal(migrateLegacyModelId('gpt-4.1-mini-2025-04-14'), 'gpt-6-luna');
  assert.equal(migrateLegacyModelId('gpt-4o'), 'gpt-6-luna');
  assert.equal(migrateLegacyModelId('gpt-4o-mini'), 'gpt-6-luna');
  assert.equal(migrateLegacyModelId('gpt-6.1-sol'), 'gpt-6.1-sol');
});

test('per-script aiPreset is sanitized (keys stripped) and kept on import', async () => {
  const { sanitizeScriptAiPreset } = await import('../js/state.js');

  const dirty = sanitizeScriptAiPreset({
    provider: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1/',
    model: 'meta/muse-ember-1.1:free',
    apiKey: 'sk-secret-must-strip'
  });
  assert.deepEqual(dirty, {
    provider: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'meta/muse-ember-1.1:free'
  });
  assert.equal('apiKey' in dirty, false);

  const imported = sanitizeImportedScript({
    title: '專屬模型劇本',
    characters: [{ name: '主角' }],
    messages: [],
    aiPreset: dirty
  });
  assert.deepEqual(imported.aiPreset, dirty);
});

test('API key isolation: normalizeBaseUrlMap and resolveApiKeyForConfig resolve strictly per provider/endpoint', async () => {
  const { normalizeBaseUrlMap, resolveApiKeyForConfig } = await import('../js/state.js');

  const norm = normalizeBaseUrlMap({
    'https://OpenRouter.ai/api/v1/': '  sk-or-abc  ',
    'https://api.meta.ai/v1/': 'meta-xyz',
    'https://api.groq.com/openai/v1': ''
  });
  assert.deepEqual(norm, {
    'https://openrouter.ai/api/v1': 'sk-or-abc',
    'https://api.meta.ai/v1': 'meta-xyz'
  });

  // Switching between Meta, OpenRouter, Groq (empty), and Gemini never leaks another endpoint's key
  const cfg = {
    provider: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'meta/muse-ember-1.1:free',
    apiKey: 'sk-or-abc',
    apiKeys: { gemini: 'AIza-gem', openai: '', claude: '', xai: '' },
    apiKeysByBaseUrl: {
      'https://openrouter.ai/api/v1/': 'sk-or-abc',
      'https://api.meta.ai/v1/': 'meta-xyz'
    },
    modelsByProvider: {},
    modelsByBaseUrl: {}
  };
  assert.equal(resolveApiKeyForConfig(cfg, { provider: 'openai', baseUrl: 'https://openrouter.ai/api/v1' }), 'sk-or-abc');
  assert.equal(resolveApiKeyForConfig(cfg, { provider: 'openai', baseUrl: 'https://api.meta.ai/v1' }), 'meta-xyz');
  assert.equal(resolveApiKeyForConfig(cfg, { provider: 'openai', baseUrl: 'https://api.groq.com/openai/v1' }), '');
  assert.equal(resolveApiKeyForConfig(cfg, { provider: 'gemini' }), 'AIza-gem');
  assert.equal(resolveApiKeyForConfig(cfg, { provider: 'claude' }), '');
});

test('getStorageUsageInfo counts UTF-8 bytes, matching the usage meter', () => {
  const storage = createMemoryStorage();
  // 4 個中文字 = 12 UTF-8 位元組；舊的 length * 2 會算成 8
  storage.setItem(STORAGE_KEY, '中文測試');
  const cjk = getStorageUsageInfo(storage);
  assert.equal(cjk.bytes, 12);
  assert.equal(cjk.kb, 0);
  storage.setItem(STORAGE_KEY, 'abcd');
  assert.equal(getStorageUsageInfo(storage).bytes, 4);
  assert.equal(getStorageUsageInfo(null).bytes, 0);
});

test('scheduleSave debounces writes and flushPendingSave forces an immediate write', async () => {
  globalThis.localStorage = createMemoryStorage();
  globalThis.sessionStorage = createMemoryStorage();
  clearStorageLoadError();
  flushPendingSave();

  scheduleSave(true);
  assert.equal(hasPendingSave(), true);
  assert.equal(globalThis.localStorage.getItem(STORAGE_KEY), null, 'must not write synchronously');

  assert.equal(flushPendingSave(), true);
  assert.equal(hasPendingSave(), false);
  assert.notEqual(globalThis.localStorage.getItem(STORAGE_KEY), null, 'flush must write immediately');
  assert.equal(flushPendingSave(), false, 'second flush is a no-op');
});

test('scheduleSave writes after the debounce window', async () => {
  globalThis.localStorage = createMemoryStorage();
  globalThis.sessionStorage = createMemoryStorage();
  clearStorageLoadError();
  flushPendingSave();

  scheduleSave();
  assert.equal(globalThis.localStorage.getItem(STORAGE_KEY), null);
  await new Promise(r => setTimeout(r, 600));
  assert.equal(hasPendingSave(), false);
  assert.notEqual(globalThis.localStorage.getItem(STORAGE_KEY), null, 'debounced write must fire');
});

test('saveState cancels any pending scheduleSave timer cleanly', async () => {
  globalThis.localStorage = createMemoryStorage();
  globalThis.sessionStorage = createMemoryStorage();
  clearStorageLoadError();
  flushPendingSave();

  scheduleSave(true);
  assert.equal(hasPendingSave(), true);
  saveState(false);
  assert.equal(hasPendingSave(), false);
  assert.notEqual(globalThis.localStorage.getItem(STORAGE_KEY), null);
});

test('normalizeBaseUrlKey strips /chat/completions and normalizes root endpoints while normalizeBaseUrlMap drops partial URLs', () => {
  assert.equal(normalizeBaseUrlKey('https://api.meta.ai/v1/chat/completions/'), 'https://api.meta.ai/v1');
  assert.equal(normalizeBaseUrlKey('https://api.openai.com/v1/chat/completions'), 'https://api.openai.com/v1');
  assert.equal(normalizeBaseUrlKey('https://api.openai.com'), 'https://api.openai.com/v1');
  assert.equal(normalizeBaseUrlKey('https://api.groq.com/openai'), 'https://api.groq.com/openai/v1');

  const cleaned = normalizeBaseUrlMap({
    'https://api.meta.ai/v1/chat/completions': 'meta-key-1',
    'https://api': 'partial-junk',
    'https://': 'broken-junk',
    'https://api.openai.com/v1/': 'oa-key-1'
  });
  assert.deepEqual(cleaned, {
    'https://api.meta.ai/v1': 'meta-key-1',
    'https://api.openai.com/v1': 'oa-key-1'
  });
});

test('sanitizeModelForBaseUrl and loadState auto-heal cross-endpoint model mismatches', () => {
  assert.equal(sanitizeModelForBaseUrl('https://api.openai.com/v1', 'muse-ember-1.1'), 'gpt-6-luna');
  assert.equal(sanitizeModelForBaseUrl('https://api.meta.ai/v1', 'gpt-6-luna'), 'muse-ember-1.1');
  assert.equal(sanitizeModelForBaseUrl('https://api.openai.com/v1', 'gpt-6.1-sol'), 'gpt-6.1-sol');

  const mem = createMemoryStorage();
  const sess = createMemoryStorage();
  globalThis.localStorage = mem;
  globalThis.sessionStorage = sess;
  clearStorageLoadError();

  mem.setItem(STORAGE_KEY, JSON.stringify({
    activeScriptId: 's1',
    scripts: [],
    aiConfig: {
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1/chat/completions',
      model: 'muse-ember-1.1',
      modelsByBaseUrl: {
        'https://api.openai.com/v1': 'muse-ember-1.1',
        'https://api.meta.ai/v1': 'gpt-6-luna'
      }
    }
  }));

  loadState();
  assert.equal(appState.aiConfig.baseUrl, 'https://api.openai.com/v1');
  assert.equal(appState.aiConfig.model, 'gpt-6-luna');
  assert.equal(appState.aiConfig.modelsByBaseUrl['https://api.openai.com/v1'], 'gpt-6-luna');
  assert.equal(appState.aiConfig.modelsByBaseUrl['https://api.meta.ai/v1'], 'muse-ember-1.1');
});

test('bindEvents quick-switcher opens without ReferenceError and renders sanitized models', async () => {
  const noop = () => {};
  const els = new Map();
  function makeEl(id) {
    if (els.has(id)) return els.get(id);
    const listeners = {};
    const cls = new Set(['hidden']);
    const el = {
      id, value: '', textContent: '', innerHTML: '', disabled: false, checked: false,
      dataset: {}, style: { setProperty: noop },
      classList: {
        add: (...c) => c.forEach(x => cls.add(x)),
        remove: (...c) => c.forEach(x => cls.delete(x)),
        toggle: (c, f) => (f === undefined ? (cls.has(c) ? cls.delete(c) : cls.add(c)) : (f ? cls.add(c) : cls.delete(c))),
        contains: c => cls.has(c)
      },
      addEventListener: (ev, fn) => { (listeners[ev] ||= []).push(fn); },
      click: () => (listeners.click || []).forEach(fn => fn({ stopPropagation: noop, target: el, preventDefault: noop })),
      querySelector: () => null,
      querySelectorAll: () => [],
      contains: () => false,
      closest: () => null,
      setAttribute: noop,
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }),
      focus: noop,
      children: []
    };
    els.set(id, el);
    return el;
  }
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLucide = globalThis.lucide;
  globalThis.document = {
    getElementById: makeEl,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: noop,
    documentElement: { classList: { toggle: noop, add: noop, remove: noop }, style: { setProperty: noop } },
    body: { classList: { toggle: noop } }
  };
  globalThis.window = { addEventListener: noop, innerWidth: 1280, innerHeight: 800 };
  globalThis.lucide = { createIcons: noop };
  try {
    appState.aiConfig.provider = 'openai';
    appState.aiConfig.baseUrl = 'https://api.meta.ai/v1';
    appState.aiConfig.model = 'muse-ember-1.1';
    appState.aiConfig.apiKey = 'test-key';
    appState.aiConfig.apiKeysByBaseUrl = { 'https://api.meta.ai/v1': 'test-key', 'https://api.openai.com/v1': 'oa-key' };
    appState.aiConfig.modelsByBaseUrl = { 'https://api.openai.com/v1': 'muse-ember-1.1' };
    const { bindEvents } = await import('../js/ui/bindings.js');
    bindEvents();
    makeEl('btnAiSettings').click();
    assert.equal(makeEl('aiQuickSwitcherPopover').classList.contains('hidden'), false);
    const items = makeEl('aiQuickSwitcherList')._quickItems;
    assert.ok(Array.isArray(items) && items.length >= 3);
    const oaItem = items.find(i => i.baseUrl === 'https://api.openai.com/v1');
    assert.equal(oaItem.model, 'gpt-6-luna');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.lucide = prevLucide;
  }
});

test('loadState automatically slims legacy snapshots (strips thinking/errorDetail/usage and caps old auto-backups)', () => {
  globalThis.localStorage = createMemoryStorage();
  globalThis.sessionStorage = createMemoryStorage();

  const bloatedThinking = '思考過程'.repeat(500);
  const autoSnaps = Array.from({ length: 7 }, (_, i) => ({
    id: `snap-auto-${i}`,
    label: `回朔前自動備份（原 ${i + 1} 則）`,
    messages: [
      { id: 'm1', role: 'ai', content: '開場', thinking: bloatedThinking, errorDetail: 'debug', usage: { inputTokens: 100, outputTokens: 50 }, suggestions: ['A', 'B'] },
      { id: 'm2', role: 'user', content: '行動' },
      { id: 'm3', role: 'ai', content: '最新', thinking: bloatedThinking, suggestions: ['C', 'D'] }
    ],
    characters: [{ id: 'c1', name: '主角', isNew: true, statusUpdated: true }]
  }));

  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    activeScriptId: 'legacy-1',
    scripts: [{
      id: 'legacy-1',
      title: '舊版大劇本',
      acts: [{
        id: 'act-1',
        title: '第一幕',
        scene: '港口',
        messages: [{ id: 'm1', role: 'ai', content: '保留主線', thinking: bloatedThinking }],
        snapshots: autoSnaps
      }],
      activeActId: 'act-1'
    }]
  }));

  const ok = loadState();
  assert.equal(ok, true);
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
  const act = saved.scripts[0].acts[0];
  assert.equal(act.messages[0].thinking, bloatedThinking);
  assert.equal(act.snapshots.length, 5);
  assert.equal(act.snapshots[0].messages[0].thinking, undefined);
  assert.equal(act.snapshots[0].messages[0].errorDetail, undefined);
  assert.equal(act.snapshots[0].messages[0].usage, undefined);
  assert.equal(act.snapshots[0].messages[0].suggestions, undefined);
  assert.deepEqual(act.snapshots[0].messages[2].suggestions, ['C', 'D']);
  assert.equal(act.snapshots[0].characters[0].isNew, undefined);
});
