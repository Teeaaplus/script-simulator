import test from 'node:test';
import assert from 'node:assert/strict';

function setupDomMock() {
  const noop = () => {};
  const els = new Map();
  function makeEl(id = '', dataset = {}) {
    if (id && els.has(id)) return els.get(id);
    const listeners = {};
    const cls = new Set(['hidden']);
    const el = {
      id,
      type: 'text',
      value: '',
      textContent: '',
      innerHTML: '',
      placeholder: '',
      disabled: false,
      checked: false,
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

  const providerBtns = ['mock', 'gemini', 'openai', 'claude', 'xai'].map(p => makeEl('', { provider: p }));
  const doc = {
    getElementById: (id) => makeEl(id),
    createElement: () => makeEl(''),
    querySelector: () => null,
    querySelectorAll: (sel) => (sel === '.provider-btn' ? providerBtns : []),
    addEventListener: noop,
    documentElement: { classList: { toggle: noop, add: noop, remove: noop }, style: { setProperty: noop } },
    body: { classList: { toggle: noop } }
  };
  return { makeEl, doc };
}

test('cleanApiKeyInput and parseAndDetectApiKey strip Bearer/quotes/env prefixes and identify providers accurately', async () => {
  const { cleanApiKeyInput, parseAndDetectApiKey } = await import('../js/ui/ai-settings.js');

  assert.equal(cleanApiKeyInput('  Authorization: Bearer "gsk_1234567890abcdef"  '), 'gsk_1234567890abcdef');
  assert.equal(cleanApiKeyInput("GROQ_API_KEY='gsk_9876543210zyxwvu'\n"), 'gsk_9876543210zyxwvu');
  assert.equal(cleanApiKeyInput('  `AIzaSyDummyKey1234567890` ; '), 'AIzaSyDummyKey1234567890');

  const gemini = parseAndDetectApiKey('Bearer AIzaSyDummyKey1234567890');
  assert.equal(gemini.provider, 'gemini');
  assert.equal(gemini.confident, true);

  const groq = parseAndDetectApiKey('gsk_1234567890abcdef');
  assert.equal(groq.provider, 'openai');
  assert.equal(groq.baseUrl, 'https://api.groq.com/openai/v1');
  assert.equal(groq.confident, true);

  const openrouter = parseAndDetectApiKey('sk-or-v1-1234567890abcdef');
  assert.equal(openrouter.provider, 'openai');
  assert.equal(openrouter.baseUrl, 'https://openrouter.ai/api/v1');
  assert.equal(openrouter.confident, true);

  const meta = parseAndDetectApiKey('llm|1234567890|abcdef1234');
  assert.equal(meta.provider, 'openai');
  assert.equal(meta.baseUrl, 'https://api.meta.ai/v1');
  assert.equal(meta.confident, true);

  const claude = parseAndDetectApiKey('sk-ant-api03-1234567890');
  assert.equal(claude.provider, 'claude');
  assert.equal(claude.confident, true);

  const xai = parseAndDetectApiKey('xai-1234567890abcdef');
  assert.equal(xai.provider, 'xai');
  assert.equal(xai.confident, true);

  const genericSk = parseAndDetectApiKey('sk-1234567890abcdef');
  assert.equal(genericSk.provider, 'openai');
  assert.equal(genericSk.baseUrl, '');
  assert.equal(genericSk.confident, false);
});

test('applySmartApiKeyInModal switches from mock to Groq, clears smart input, and preserves DeepSeek baseUrl for generic sk-', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLucide = globalThis.lucide;
  const { makeEl, doc } = setupDomMock();
  globalThis.document = doc;
  globalThis.window = { addEventListener: () => {}, innerWidth: 1280, innerHeight: 800 };
  globalThis.lucide = { createIcons: () => {} };

  try {
    const { aiDraft, applySmartApiKeyInModal, selectProviderInModal } = await import('../js/ui/ai-settings.js');
    selectProviderInModal('mock', { skipSavePrev: true });
    makeEl('inputSmartApiKeyPaste').value = 'Bearer "gsk_testGroqKey123456"';

    const res1 = applySmartApiKeyInModal(makeEl('inputSmartApiKeyPaste').value);
    assert.equal(res1.ok, true);
    assert.equal(res1.matched, true);
    assert.equal(aiDraft.provider, 'openai');
    assert.equal(aiDraft.openaiBaseUrl, 'https://api.groq.com/openai/v1');
    assert.equal(aiDraft.apiKeysByBaseUrl['https://api.groq.com/openai/v1'], 'gsk_testGroqKey123456');
    assert.equal(makeEl('inputApiKey').value, 'gsk_testGroqKey123456');
    assert.equal(makeEl('inputSmartApiKeyPaste').value, '');
    assert.equal(makeEl('smartApiKeyFeedback').classList.contains('hidden'), false);

    // Ambiguous sk- while already on DeepSeek should keep DeepSeek endpoint
    makeEl('inputApiBaseUrl').value = 'https://api.deepseek.com/v1';
    aiDraft.openaiBaseUrl = 'https://api.deepseek.com/v1';
    const res2 = applySmartApiKeyInModal('sk-deepseekTestKey123456');
    assert.equal(res2.ok, true);
    assert.equal(res2.targetUrl, 'https://api.deepseek.com/v1');
    assert.equal(aiDraft.apiKeysByBaseUrl['https://api.deepseek.com/v1'], 'sk-deepseekTestKey123456');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.lucide = prevLucide;
  }
});
