import test from 'node:test';
import assert from 'node:assert/strict';
import { appState, STORAGE_KEY, SESSION_KEY_STORAGE } from '../js/state.js';
import { sanitizeImportedScript, saveState, loadState, getStorageUsageInfo } from '../js/storage.js';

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
      { role: 'ai', content: '第一幕開始' },
      { role: 'unknown_role', content: '將被正規化為 user' },
      { role: 'user', content: '' }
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
