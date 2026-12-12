import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appState,
  isLocalBaseUrl,
  isValidBaseUrl,
  defaultModelForBaseUrl,
  sanitizeScriptAiPreset,
  normalizeLocalTimeoutSec,
  resolveLocalTimeoutMs
} from '../js/state.js';
import { createStreamGuard } from '../js/providers/stream-utils.js';
import { callRealOpenAI } from '../js/providers/openai.js';
import { bindEvents } from '../js/ui/bindings.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); }
  };
}

test('isLocalBaseUrl and isValidBaseUrl allow localhost and 127.0.0.1 with any port while blocking non-local http', () => {
  assert.equal(isLocalBaseUrl('http://localhost:1235/v1'), true);
  assert.equal(isLocalBaseUrl('http://127.0.0.1:1235/v1'), true);
  assert.equal(isLocalBaseUrl('http://localhost:11434/v1'), true);
  assert.equal(isLocalBaseUrl('http://example.com/v1'), false);
  assert.equal(isValidBaseUrl('http://localhost:1235/v1'), true);
  assert.equal(isValidBaseUrl('http://127.0.0.1:1235/v1'), true);
  assert.equal(isValidBaseUrl('http://example.com/v1'), false);
  assert.equal(defaultModelForBaseUrl('http://127.0.0.1:1235/v1'), 'local-model');
  const preset = sanitizeScriptAiPreset({ provider: 'openai', baseUrl: 'http://127.0.0.1:1235/v1', model: 'qwen4-35b@iq4_xs' });
  assert.equal(preset.baseUrl, 'http://127.0.0.1:1235/v1');
  assert.equal(preset.model, 'qwen4-35b@iq4_xs');
});

test('callRealOpenAI allows local http endpoint without API key and omits Authorization header', async () => {
  const prevFetch = globalThis.fetch;
  const prevCfg = structuredClone(appState.aiConfig);
  let capturedUrl = '';
  let capturedHeaders = null;
  try {
    appState.aiConfig = {
      ...prevCfg,
      provider: 'openai',
      baseUrl: 'http://127.0.0.1:1235/v1',
      apiKey: '',
      apiKeysByBaseUrl: {},
      model: 'qwen4-35b@iq4_xs',
      modelsByBaseUrl: { 'http://127.0.0.1:1235/v1': 'qwen4-35b@iq4_xs' }
    };
    const sseBody = 'data: {"choices":[{"delta":{"content":"你好，本地模型已接通。"}}]}\n\ndata: [DONE]\n\n';
    globalThis.fetch = async (url, init) => {
      capturedUrl = url;
      capturedHeaders = init.headers;
      return new Response(sseBody, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    };
    const script = appState.scripts[0];
    const res = await callRealOpenAI(script, {}, {});
    assert.equal(capturedUrl, 'http://127.0.0.1:1235/v1/chat/completions');
    assert.equal(capturedHeaders.Authorization, undefined);
    assert.match(res.content, /本地模型已接通/);
  } finally {
    globalThis.fetch = prevFetch;
    appState.aiConfig = prevCfg;
  }
});

test('quick switcher lists local endpoint without key and asks confirmation before deleting any item', () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLucide = globalThis.lucide;
  const prevCfg = structuredClone(appState.aiConfig);
  globalThis.localStorage = createMemoryStorage();
  globalThis.sessionStorage = createMemoryStorage();

  const elements = new Map();
  const makeEl = (id) => {
    if (elements.has(id)) return elements.get(id);
    const listeners = new Map();
    const classes = new Set();
    const el = {
      id,
      value: '',
      textContent: '',
      innerHTML: '',
      checked: false,
      style: {},
      dataset: {},
      classList: {
        add: (...cs) => cs.forEach(c => classes.add(c)),
        remove: (...cs) => cs.forEach(c => classes.delete(c)),
        toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
        contains: (c) => classes.has(c)
      },
      addEventListener: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      dispatch: (ev, evt = {}) => {
        (listeners.get(ev) || []).forEach(fn => fn({ target: el, stopPropagation() {}, preventDefault() {}, ...evt }));
      },
      querySelectorAll: () => [],
      querySelector: () => null,
      closest: () => null,
      setAttribute: () => {},
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 30, width: 100, height: 30 }),
      focus: () => {},
      appendChild: () => {},
      remove: () => {}
    };
    elements.set(id, el);
    return el;
  };

  try {
    globalThis.document = {
      getElementById: (id) => makeEl(id),
      createElement: (tag) => makeEl(`__created_${tag}_${Math.random()}`),
      querySelectorAll: () => [],
      querySelector: () => null,
      addEventListener: () => {},
      documentElement: { classList: { toggle: () => {} }, style: { setProperty: () => {} } },
      body: { classList: { toggle: () => {} }, style: { setProperty: () => {} } }
    };
    globalThis.window = { innerWidth: 1280, innerHeight: 800, addEventListener: () => {}, matchMedia: () => ({ matches: false }) };
    globalThis.lucide = { createIcons: () => {} };

    makeEl('aiQuickSwitcherPopover').classList.add('hidden');
    makeEl('modalConfirm').classList.add('hidden');

    appState.aiConfig = {
      ...prevCfg,
      provider: 'openai',
      baseUrl: 'http://127.0.0.1:1235/v1',
      apiKey: '',
      apiKeys: { gemini: 'AIzaTestKey1234567890', openai: '', claude: '', xai: '' },
      apiKeysByBaseUrl: {},
      model: 'qwen4-35b@iq4_xs',
      modelsByProvider: { gemini: 'gemini-3.5-flash-lite', openai: 'qwen4-35b@iq4_xs', claude: 'claude-sonnet-4-6', xai: 'grok-4.3' },
      modelsByBaseUrl: { 'http://127.0.0.1:1235/v1': 'qwen4-35b@iq4_xs' }
    };

    bindEvents();
    makeEl('btnAiSettings').dispatch('click');
    const items = makeEl('aiQuickSwitcherList')._quickItems || [];
    const localIdx = items.findIndex(i => i.baseUrl === 'http://127.0.0.1:1235/v1');
    assert.ok(localIdx >= 0, 'Local model should appear in quick switcher without an API key');
    assert.equal(items[localIdx].label, '本地模型');

    // Click trash button on local item -> should open confirm modal instead of deleting immediately
    const fakeDelBtn = { dataset: { quickDeleteIdx: String(localIdx) } };
    makeEl('aiQuickSwitcherList').dispatch('click', {
      target: { closest: (sel) => (sel === '[data-quick-delete-idx]' ? fakeDelBtn : null) }
    });
    assert.equal(makeEl('modalConfirm').classList.contains('hidden'), false, 'Confirm modal must open before deleting');
    assert.equal(appState.aiConfig.modelsByBaseUrl['http://127.0.0.1:1235/v1'], 'qwen4-35b@iq4_xs', 'Model must NOT be deleted before confirming');

    // Confirm deletion via modal OK button
    makeEl('btnConfirmOk').dispatch('click');
    assert.equal(appState.aiConfig.modelsByBaseUrl['http://127.0.0.1:1235/v1'], undefined, 'Model should be removed after confirming');
    assert.equal(appState.aiConfig.provider, 'mock');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.lucide = prevLucide;
    appState.aiConfig = prevCfg;
  }
});

test('index.html CSP connect-src allows http://localhost:* and http://127.0.0.1:*', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /connect-src[^;]*http:\/\/localhost:\*/);
  assert.match(html, /connect-src[^;]*http:\/\/127\.0\.0\.1:\*/);
});

test('normalizeLocalTimeoutSec and createStreamGuard(0) support 0 (unlimited), 120, 180 and bounds', async () => {
  assert.equal(normalizeLocalTimeoutSec(undefined), 120);
  assert.equal(normalizeLocalTimeoutSec(''), 120);
  assert.equal(normalizeLocalTimeoutSec(0), 0);
  assert.equal(normalizeLocalTimeoutSec('0'), 0);
  assert.equal(normalizeLocalTimeoutSec(120), 120);
  assert.equal(normalizeLocalTimeoutSec(180), 180);
  assert.equal(normalizeLocalTimeoutSec(5), 15);
  assert.equal(normalizeLocalTimeoutSec(999), 600);
  assert.equal(resolveLocalTimeoutMs({ localTimeoutSec: 0 }), 0);
  assert.equal(resolveLocalTimeoutMs({ localTimeoutSec: 180 }), 180000);

  const guard = createStreamGuard(0);
  await new Promise(r => setTimeout(r, 30));
  assert.equal(guard.isTimedOut(), false);
  assert.equal(guard.signal.aborted, false);
  guard.cleanup();
});
