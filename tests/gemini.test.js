import test from 'node:test';
import assert from 'node:assert/strict';
import { appState, runtime, DEFAULT_SCRIPTS } from '../js/state.js';
import { callRealGemini, resetGeminiModelCache } from '../js/providers/gemini.js';

function makeSseResponse(events) {
  const sseText = events.map(e => `data: ${JSON.stringify(e)}\n\n`).join('');
  return new Response(sseText, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' }
  });
}

function makeTestScript() {
  const script = structuredClone(DEFAULT_SCRIPTS[0]);
  script.messages.push({ id: 'u1', role: 'user', content: '我打開門查看外面。' });
  return script;
}

test('callRealGemini stops after 1 request when HTTP 400 reports API key not valid', async () => {
  const origFetch = globalThis.fetch;
  const prevConfig = structuredClone(appState.aiConfig);
  const prevAbort = runtime.activeAbortController;
  resetGeminiModelCache();

  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: init?.body ? JSON.parse(init.body) : null });
    return new Response(
      JSON.stringify({
        error: {
          code: 400,
          message: 'API key not valid. Please pass a valid API key.',
          status: 'INVALID_ARGUMENT'
        }
      }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    appState.aiConfig.provider = 'gemini';
    appState.aiConfig.model = 'gemini-3.5-flash-lite';
    appState.aiConfig.apiKeys.gemini = 'AIza-invalid-key-test';
    appState.aiConfig.autoFallback = true;
    appState.aiConfig.thinkingLevel = 'low';
    runtime.activeAbortController = new AbortController();

    await assert.rejects(
      () => callRealGemini(makeTestScript(), { updateStreamingDraft: () => {} }),
      (err) => {
        assert.equal(err.reasonLabel, '金鑰無效');
        assert.match(err.message, /API Key 無效/);
        return true;
      }
    );

    assert.equal(calls.length, 1, 'must stop immediately on invalid key 400 without retrying or falling back');
    assert.match(calls[0].url, /models\/gemini-3\.5-flash-lite:streamGenerateContent/);
  } finally {
    globalThis.fetch = origFetch;
    appState.aiConfig = prevConfig;
    runtime.activeAbortController = prevAbort;
    resetGeminiModelCache();
  }
});

test('callRealGemini retries once without thinkingConfig on thinkingConfig 400 and skips /models discovery on success', async () => {
  const origFetch = globalThis.fetch;
  const prevConfig = structuredClone(appState.aiConfig);
  const prevAbort = runtime.activeAbortController;
  resetGeminiModelCache();

  const calls = [];
  globalThis.fetch = async (url, init) => {
    const parsedBody = init?.body ? JSON.parse(init.body) : null;
    calls.push({ url, body: parsedBody });
    if (calls.length === 1) {
      return new Response(
        JSON.stringify({
          error: {
            code: 400,
            message: 'Unknown name "thinkingConfig" at generationConfig',
            status: 'INVALID_ARGUMENT'
          }
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return makeSseResponse([
      {
        candidates: [{ content: { parts: [{ text: '<thinking>思索</thinking>門外下著大雨。' }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 25, totalTokenCount: 125 }
      }
    ]);
  };

  try {
    appState.aiConfig.provider = 'gemini';
    appState.aiConfig.model = 'gemini-3.5-flash-lite';
    appState.aiConfig.apiKeys.gemini = 'AIza-valid-key-test';
    appState.aiConfig.autoFallback = true;
    appState.aiConfig.thinkingLevel = 'low';
    runtime.activeAbortController = new AbortController();

    const result = await callRealGemini(makeTestScript(), { updateStreamingDraft: () => {} });
    assert.equal(result.usedModel, 'gemini-3.5-flash-lite');
    assert.equal(result.content, '門外下著大雨。');
    assert.equal(calls.length, 2);
    assert.ok(calls[0].body.generationConfig.thinkingConfig, 'first attempt sends thinkingConfig');
    assert.equal(calls[1].body.generationConfig.thinkingConfig, undefined, 'retry omits thinkingConfig');
    assert.ok(calls.every(c => !c.url.includes('/v1beta/models?')), 'must not call /models discovery when primary succeeds');
  } finally {
    globalThis.fetch = origFetch;
    appState.aiConfig = prevConfig;
    runtime.activeAbortController = prevAbort;
    resetGeminiModelCache();
  }
});

test('callRealGemini lazily discovers new models after primary fails and reserves slots within 6-model limit', async () => {
  const origFetch = globalThis.fetch;
  const prevConfig = structuredClone(appState.aiConfig);
  const prevAbort = runtime.activeAbortController;
  resetGeminiModelCache();

  const calledUrls = [];
  globalThis.fetch = async (url) => {
    calledUrls.push(url);
    if (url.includes('/v1beta/models?')) {
      return new Response(
        JSON.stringify({
          models: [
            { name: 'models/gemini-4.5-flash', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('models/gemini-4.5-flash:streamGenerateContent')) {
      return makeSseResponse([
        {
          candidates: [{ content: { parts: [{ text: '<thinking>新模型接手</thinking>走廊盡頭傳來低語。' }] }, finishReason: 'STOP' }]
        }
      ]);
    }
    return new Response(
      JSON.stringify({ error: { code: 404, message: 'Model not found' } }),
      { status: 404, headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    appState.aiConfig.provider = 'gemini';
    appState.aiConfig.model = 'gemini-custom-primary';
    appState.aiConfig.apiKeys.gemini = 'AIza-valid-key-discovery';
    appState.aiConfig.autoFallback = true;
    runtime.activeAbortController = new AbortController();

    const result = await callRealGemini(makeTestScript(), { updateStreamingDraft: () => {} });
    assert.equal(result.usedModel, 'gemini-4.5-flash');
    assert.equal(result.content, '走廊盡頭傳來低語。');
    assert.equal(calledUrls[0].includes('models/gemini-custom-primary'), true, 'primary tried before /models discovery');
    assert.equal(calledUrls[1].includes('/v1beta/models?'), true, 'discovery runs lazily after primary fails');
    assert.equal(calledUrls[2].includes('models/gemini-4.5-flash'), true, 'novel discovered model gets priority slot');
  } finally {
    globalThis.fetch = origFetch;
    appState.aiConfig = prevConfig;
    runtime.activeAbortController = prevAbort;
    resetGeminiModelCache();
  }
});

test('callRealGemini aborts in-flight model discovery when user stops generation', async () => {
  const origFetch = globalThis.fetch;
  const prevConfig = structuredClone(appState.aiConfig);
  const prevAbort = runtime.activeAbortController;
  resetGeminiModelCache();

  const controller = new AbortController();
  globalThis.fetch = async (url, init) => {
    if (url.includes('/v1beta/models?')) {
      setTimeout(() => controller.abort(), 15);
      return new Promise((_, reject) => {
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        if (init?.signal?.aborted) return reject(abortErr);
        init?.signal?.addEventListener('abort', () => reject(abortErr), { once: true });
      });
    }
    return new Response(
      JSON.stringify({ error: { code: 404, message: 'Model not found' } }),
      { status: 404, headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    appState.aiConfig.provider = 'gemini';
    appState.aiConfig.model = 'gemini-custom-primary';
    appState.aiConfig.apiKeys.gemini = 'AIza-valid-key-abort';
    appState.aiConfig.autoFallback = true;
    runtime.activeAbortController = controller;

    await assert.rejects(
      () => callRealGemini(makeTestScript(), { updateStreamingDraft: () => {} }),
      (err) => err.message === '已手動停止推演'
    );
  } finally {
    globalThis.fetch = origFetch;
    appState.aiConfig = prevConfig;
    runtime.activeAbortController = prevAbort;
    resetGeminiModelCache();
  }
});

test('callRealGemini honors Retry-After header on HTTP 429 before retrying', async () => {
  const origFetch = globalThis.fetch;
  const prevConfig = structuredClone(appState.aiConfig);
  const prevAbort = runtime.activeAbortController;
  resetGeminiModelCache();
  let calls = 0;

  try {
    appState.aiConfig.provider = 'gemini';
    appState.aiConfig.model = 'gemini-3.5-flash-lite';
    appState.aiConfig.apiKeys.gemini = 'AIza-valid-key-test';
    appState.aiConfig.autoFallback = false;
    runtime.activeAbortController = new AbortController();

    globalThis.fetch = async () => {
      calls++;
      if (calls === 1) {
        return new Response('rate limited', {
          status: 429,
          headers: { 'Retry-After': '0.1' }
        });
      }
      return makeSseResponse([
        { candidates: [{ content: { parts: [{ text: '重試後成功。<suggestions>A | B | C</suggestions>' }] }, finishReason: 'STOP' }] }
      ]);
    };

    const result = await callRealGemini(makeTestScript(), { updateStreamingDraft: () => {} });
    assert.equal(calls, 2);
    assert.match(result.content, /重試後成功/);
  } finally {
    globalThis.fetch = origFetch;
    appState.aiConfig = prevConfig;
    runtime.activeAbortController = prevAbort;
    resetGeminiModelCache();
  }
});
