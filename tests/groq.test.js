import test from 'node:test';
import assert from 'node:assert/strict';
import { appState, runtime, DEFAULT_SCRIPTS } from '../js/state.js';
import { callRealOpenAI } from '../js/providers/openai.js';
import {
  isGroqBaseUrl,
  isHighCapabilityGroqModel,
  scoreGroqModel,
  discoverGroqModels,
  callRealGroq,
  requestGroqSingleTurn,
  resetGroqModelCache
} from '../js/providers/groq.js';

function makeOpenAiSseResponse(chunks) {
  const sseText = chunks.map(c => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(sseText, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' }
  });
}

function makeTestScript() {
  const script = structuredClone(DEFAULT_SCRIPTS[0]);
  script.messages.push({ id: 'u1', role: 'user', content: '我推開檔案室的木門。' });
  return script;
}

test('isGroqBaseUrl identifies Groq endpoints accurately and rejects other hosts', () => {
  assert.equal(isGroqBaseUrl('https://api.groq.com/openai/v1'), true);
  assert.equal(isGroqBaseUrl('https://api.groq.com/openai/v1/'), true);
  assert.equal(isGroqBaseUrl('https://api.openai.com/v1'), false);
  assert.equal(isGroqBaseUrl('https://openrouter.ai/api/v1'), false);
  assert.equal(isGroqBaseUrl('https://evil-groq.com/v1'), false);
});

test('isHighCapabilityGroqModel & scoreGroqModel keep >= Gemini 3.5 models and filter weak/non-chat models', () => {
  const allowed = [
    'openai/gpt-oss-120b',
    'qwen/qwen3.8-27b',
    'moonshotai/kimi-k2-instruct-0905',
    'minimaxai/minimax-m2.7',
    'meta-llama/llama-4-maverick-17b-128e-instruct',
    'openai/gpt-oss-20b'
  ];
  const excluded = [
    'llama-3.3-70b-versatile',
    'llama-3.1-8b-instant',
    'meta-llama/llama-4-scout-17b-16e-instruct',
    'whisper-large-v3',
    'whisper-large-v3-turbo',
    'meta-llama/llama-guard-4-12b',
    'openai/gpt-oss-safeguard-20b',
    'groq/compound',
    'gemma2-9b-it'
  ];

  for (const m of allowed) {
    assert.equal(isHighCapabilityGroqModel(m), true, `expected ${m} to be allowed`);
  }
  for (const m of excluded) {
    assert.equal(isHighCapabilityGroqModel(m), false, `expected ${m} to be excluded`);
  }

  const ranked = [...allowed].sort((a, b) => scoreGroqModel(b) - scoreGroqModel(a));
  assert.equal(ranked[0], 'openai/gpt-oss-120b');
  assert.equal(ranked[1], 'qwen/qwen3.8-27b');
  assert.ok(ranked.indexOf('qwen/qwen3.8-27b') < ranked.indexOf('openai/gpt-oss-20b'));
});

test('callRealOpenAI with Groq baseUrl stops after 1 request on HTTP 401 without calling /models', async () => {
  const origFetch = globalThis.fetch;
  const prevConfig = structuredClone(appState.aiConfig);
  const prevAbort = runtime.activeAbortController;
  resetGroqModelCache();

  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    return new Response(
      JSON.stringify({ error: { message: 'Invalid API Key', type: 'invalid_request_error', code: 'invalid_api_key' } }),
      { status: 401, headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    appState.aiConfig.provider = 'openai';
    appState.aiConfig.baseUrl = 'https://api.groq.com/openai/v1';
    appState.aiConfig.model = 'openai/gpt-oss-120b';
    appState.aiConfig.apiKeysByBaseUrl['https://api.groq.com/openai/v1'] = 'gsk_invalid_test';
    appState.aiConfig.autoFallback = true;
    runtime.activeAbortController = new AbortController();

    await assert.rejects(
      () => callRealOpenAI(makeTestScript(), {}, { updateStreamingDraft: () => {} }),
      (err) => {
        assert.equal(err.reasonLabel, '金鑰無效');
        return true;
      }
    );
    assert.equal(calls.length, 1);
    assert.match(calls[0], /\/chat\/completions$/);
  } finally {
    globalThis.fetch = origFetch;
    appState.aiConfig = prevConfig;
    runtime.activeAbortController = prevAbort;
    resetGroqModelCache();
  }
});

test('callRealOpenAI with Groq baseUrl skips /models discovery on success and captures x_groq.usage', async () => {
  const origFetch = globalThis.fetch;
  const prevConfig = structuredClone(appState.aiConfig);
  const prevAbort = runtime.activeAbortController;
  resetGroqModelCache();

  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    return makeOpenAiSseResponse([
      { choices: [{ delta: { reasoning: '思考中', content: '<thinking>推理</thinking>室內一片寂靜。' } }] },
      {
        choices: [{ delta: {}, finish_reason: 'stop' }],
        x_groq: { usage: { prompt_tokens: 320, completion_tokens: 88 } }
      }
    ]);
  };

  try {
    appState.aiConfig.provider = 'openai';
    appState.aiConfig.baseUrl = 'https://api.groq.com/openai/v1';
    appState.aiConfig.model = 'openai/gpt-oss-120b';
    appState.aiConfig.apiKeysByBaseUrl['https://api.groq.com/openai/v1'] = 'gsk_valid_test';
    appState.aiConfig.autoFallback = true;
    runtime.activeAbortController = new AbortController();

    const result = await callRealOpenAI(makeTestScript(), {}, { updateStreamingDraft: () => {} });
    assert.equal(result.usedModel, 'openai/gpt-oss-120b');
    assert.equal(result.content, '室內一片寂靜。');
    assert.deepEqual(result.usage, { inputTokens: 320, outputTokens: 88, estimated: false });
    assert.equal(calls.length, 1);
  } finally {
    globalThis.fetch = origFetch;
    appState.aiConfig = prevConfig;
    runtime.activeAbortController = prevAbort;
    resetGroqModelCache();
  }
});

test('callRealOpenAI with Groq baseUrl discovers high-tier models on 429 TPD / 503 and fails over with handoff sync', async () => {
  const origFetch = globalThis.fetch;
  const prevConfig = structuredClone(appState.aiConfig);
  const prevAbort = runtime.activeAbortController;
  resetGroqModelCache();

  const requests = [];
  globalThis.fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : null;
    const auth = init?.headers?.Authorization || init?.headers?.authorization || '';
    requests.push({ url, model: body?.model || null, auth, body });

    if (url.endsWith('/models')) {
      return new Response(
        JSON.stringify({
          data: [
            { id: 'whisper-large-v3', active: true },
            { id: 'llama-3.1-8b-instant', active: true },
            { id: 'llama-3.3-70b-versatile', active: true },
            { id: 'openai/gpt-oss-20b', active: true },
            { id: 'qwen/qwen3.8-27b', active: true },
            { id: 'openai/gpt-oss-120b', active: true }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (body?.model === 'openai/gpt-oss-120b') {
      return new Response(
        JSON.stringify({
          error: { message: 'Rate limit reached for tokens per day (TPD)', type: 'tokens', code: 'rate_limit_exceeded' }
        }),
        { status: 429, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (body?.model === 'qwen/qwen3.8-27b') {
      return makeOpenAiSseResponse([
        { choices: [{ delta: { content: '<thinking>備援接手</thinking>塵封的卷宗滑落地面。' }, finish_reason: 'stop' }] }
      ]);
    }

    return new Response(JSON.stringify({ error: { message: 'Service unavailable' } }), { status: 503 });
  };

  try {
    appState.aiConfig.provider = 'openai';
    appState.aiConfig.baseUrl = 'https://api.groq.com/openai/v1';
    appState.aiConfig.model = 'openai/gpt-oss-120b';
    appState.aiConfig.apiKeysByBaseUrl['https://api.groq.com/openai/v1'] = 'gsk_same_key_123';
    appState.aiConfig.autoFallback = true;
    runtime.activeAbortController = new AbortController();

    const result = await callRealOpenAI(makeTestScript(), {}, { updateStreamingDraft: () => {} });
    assert.equal(result.usedModel, 'qwen/qwen3.8-27b');
    assert.equal(result.content, '塵封的卷宗滑落地面。');
    assert.equal(requests[0].model, 'openai/gpt-oss-120b', 'primary tried first');
    assert.equal(requests[1].url, 'https://api.groq.com/openai/v1/models', 'discovers models lazily after primary 429 TPD');
    assert.equal(requests[1].auth, 'Bearer gsk_same_key_123', 'uses same Groq key for /models');
    assert.equal(requests[2].model, 'qwen/qwen3.8-27b', 'fails over to top high-capability model, skipping 8b/llama3/whisper');
    assert.match(requests[2].body.messages[0].content, /無縫接續校驗/, 'injects handoff continuity sync on failover');
  } finally {
    globalThis.fetch = origFetch;
    appState.aiConfig = prevConfig;
    runtime.activeAbortController = prevAbort;
    resetGroqModelCache();
  }
});

test('callRealGroq aborts in-flight /models discovery when user stops generation', async () => {
  const origFetch = globalThis.fetch;
  const prevConfig = structuredClone(appState.aiConfig);
  const prevAbort = runtime.activeAbortController;
  resetGroqModelCache();

  const controller = new AbortController();
  globalThis.fetch = async (url, init) => {
    if (url.endsWith('/models')) {
      setTimeout(() => controller.abort(), 15);
      return new Promise((_, reject) => {
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        if (init?.signal?.aborted) return reject(abortErr);
        init?.signal?.addEventListener('abort', () => reject(abortErr), { once: true });
      });
    }
    return new Response(JSON.stringify({ error: { message: 'Overloaded' } }), { status: 503 });
  };

  try {
    appState.aiConfig.autoFallback = true;
    runtime.activeAbortController = controller;
    await assert.rejects(
      () => callRealGroq(makeTestScript(), {
        apiKey: 'gsk_abort_test',
        model: 'openai/gpt-oss-120b',
        sleep: () => Promise.resolve()
      }),
      (err) => err.message === '已手動停止推演'
    );
  } finally {
    globalThis.fetch = origFetch;
    appState.aiConfig = prevConfig;
    runtime.activeAbortController = prevAbort;
    resetGroqModelCache();
  }
});

test('requestGroqSingleTurn fails over on 503/429 using discovered high-capability models', async () => {
  const origFetch = globalThis.fetch;
  const prevConfig = structuredClone(appState.aiConfig);
  resetGroqModelCache();

  const modelsCalled = [];
  globalThis.fetch = async (url, init) => {
    if (url.endsWith('/models')) {
      return new Response(
        JSON.stringify({
          data: [
            { id: 'openai/gpt-oss-120b', active: true },
            { id: 'qwen/qwen3.8-27b', active: true }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const body = JSON.parse(init.body);
    modelsCalled.push(body.model);
    if (body.model === 'openai/gpt-oss-120b') {
      return new Response(JSON.stringify({ error: { message: 'Overloaded' } }), { status: 503 });
    }
    return new Response(
      JSON.stringify({ choices: [{ message: { content: '<suggestions>選項A | 選項B | 選項C</suggestions>' } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    appState.aiConfig.autoFallback = true;
    const reply = await requestGroqSingleTurn('測試提示', '刷新行動選項', 0.4, {
      apiKey: 'gsk_single_turn_test',
      model: 'openai/gpt-oss-120b',
      sleep: () => Promise.resolve()
    });
    assert.equal(reply, '<suggestions>選項A | 選項B | 選項C</suggestions>');
    assert.deepEqual(modelsCalled, ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b']);
  } finally {
    globalThis.fetch = origFetch;
    appState.aiConfig = prevConfig;
    resetGroqModelCache();
  }
});

test('discoverGroqModels with throwOnError reports invalid key cleanly', async () => {
  const origFetch = globalThis.fetch;
  resetGroqModelCache();
  globalThis.fetch = async () => new Response(
    JSON.stringify({ error: { message: 'Invalid API Key' } }),
    { status: 401, headers: { 'Content-Type': 'application/json' } }
  );

  try {
    await assert.rejects(
      () => discoverGroqModels('gsk_bad', 'https://api.groq.com/openai/v1', null, { forceRefresh: true, throwOnError: true }),
      (err) => err.reasonLabel === '金鑰無效'
    );
  } finally {
    globalThis.fetch = origFetch;
    resetGroqModelCache();
  }
});
