import test from 'node:test';
import assert from 'node:assert/strict';
import { appState, STORAGE_KEY, SESSION_KEY_STORAGE, migrateLegacyModelId, PROVIDER_DEFAULT_MODELS, defaultModelForBaseUrl } from '../js/state.js';
import { sanitizeImportedScript, saveState, loadState, scheduleSave, flushPendingSave, hasPendingSave, getStorageUsageInfo, getStorageLoadError, clearStorageLoadError, resetCorruptedStorage } from '../js/storage.js';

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

  // Subsequent saveState must NOT overwrite the original corrupted raw string
  const saved = saveState();
  assert.equal(saved, false);
  assert.equal(globalThis.localStorage.getItem(STORAGE_KEY), brokenRaw);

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

test('per-script aiPreset switches provider/model and rehydrates matching API key without leaking keys', async () => {
  const {
    sanitizeScriptAiPreset,
    applyActiveScriptAiPreset
  } = await import('../js/state.js');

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

  const testState = {
    activeScriptId: 's-bound',
    scripts: [
      { id: 's-bound', title: '劇本A', aiPreset: dirty },
      { id: 's-global', title: '劇本B' }
    ],
    aiConfig: {
      provider: 'gemini',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gemini-3.5-flash-lite',
      apiKey: 'gem-key-123',
      apiKeys: { gemini: 'gem-key-123', openai: '', claude: '', xai: '' },
      apiKeysByBaseUrl: { 'https://openrouter.ai/api/v1': 'or-key-456' },
      modelsByProvider: { gemini: 'gemini-3.5-flash-lite', openai: 'gpt-6-luna', claude: 'claude-sonnet-5-5', xai: 'grok-4.3' },
      modelsByBaseUrl: {},
      globalPreset: { provider: 'gemini', model: 'gemini-3.5-flash-lite' }
    }
  };

  const r1 = applyActiveScriptAiPreset(testState);
  assert.equal(r1.appliedFromScript, true);
  assert.equal(testState.aiConfig.provider, 'openai');
  assert.equal(testState.aiConfig.baseUrl, 'https://openrouter.ai/api/v1');
  assert.equal(testState.aiConfig.model, 'meta/muse-ember-1.1:free');
  assert.equal(testState.aiConfig.apiKey, 'or-key-456');

  testState.activeScriptId = 's-global';
  const r2 = applyActiveScriptAiPreset(testState);
  assert.equal(r2.appliedFromScript, false);
  assert.equal(testState.aiConfig.provider, 'gemini');
  assert.equal(testState.aiConfig.model, 'gemini-3.5-flash-lite');
  assert.equal(testState.aiConfig.apiKey, 'gem-key-123');
});

test('API key isolation prevents cross-BaseURL contamination and resolves strictly per provider/endpoint', async () => {
  const {
    normalizeBaseUrlMap,
    resolveApiKeyForConfig,
    applyActiveScriptAiPreset
  } = await import('../js/state.js');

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
  const state = {
    activeScriptId: 's-or',
    scripts: [
      { id: 's-or', title: 'OR', aiPreset: { provider: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'meta/muse-ember-1.1:free' } },
      { id: 's-meta', title: 'Meta', aiPreset: { provider: 'openai', baseUrl: 'https://api.meta.ai/v1', model: 'muse-ember-1.1' } },
      { id: 's-groq', title: 'Groq', aiPreset: { provider: 'openai', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b' } },
      { id: 's-gem', title: 'Gem', aiPreset: { provider: 'gemini', model: 'gemini-3.5-flash-lite' } }
    ],
    aiConfig: {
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
      modelsByBaseUrl: {},
      globalPreset: { provider: 'gemini', model: 'gemini-3.5-flash-lite' }
    }
  };

  applyActiveScriptAiPreset(state);
  assert.equal(state.aiConfig.apiKey, 'sk-or-abc');

  state.activeScriptId = 's-meta';
  applyActiveScriptAiPreset(state);
  assert.equal(state.aiConfig.apiKey, 'meta-xyz');

  state.activeScriptId = 's-groq';
  applyActiveScriptAiPreset(state);
  assert.equal(state.aiConfig.apiKey, '');
  assert.equal(resolveApiKeyForConfig(state.aiConfig, { provider: 'openai', baseUrl: 'https://api.groq.com/openai/v1' }), '');

  state.activeScriptId = 's-gem';
  applyActiveScriptAiPreset(state);
  assert.equal(state.aiConfig.apiKey, 'AIza-gem');
  assert.equal(resolveApiKeyForConfig(state.aiConfig, { provider: 'claude' }), '');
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
