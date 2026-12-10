import test from 'node:test';
import assert from 'node:assert/strict';
import { appState } from '../js/state.js';
import { readSseStream, fetchWithTimeout, isRetryableApiStatus, retryDelayMs, parseRetryAfterMs } from '../js/providers/stream-utils.js';
import { requestSingleTurnPrompt } from '../js/story-engine.js';

test('readSseStream cancels reader when shouldStop returns true mid-stream', async () => {
  let cancelCalled = false;
  let releaseCalled = false;
  let readCount = 0;
  const encoder = new TextEncoder();
  const chunks = [
    encoder.encode('data: {"step":1}\ndata: {"step":2}\n'),
    encoder.encode('data: {"step":3}\n')
  ];

  const fakeBody = {
    getReader() {
      return {
        async read() {
          if (readCount < chunks.length) {
            return { done: false, value: chunks[readCount++] };
          }
          return { done: true, value: undefined };
        },
        async cancel() {
          cancelCalled = true;
        },
        releaseLock() {
          releaseCalled = true;
        }
      };
    }
  };

  const received = [];
  await readSseStream(
    fakeBody,
    (data) => received.push(data),
    { shouldStop: () => received.length >= 1 }
  );

  assert.deepEqual(received, ['{"step":1}']);
  assert.equal(cancelCalled, true, 'reader.cancel() must be called on early stop');
  assert.equal(releaseCalled, true, 'reader.releaseLock() must be called in finally');
  assert.equal(readCount, 1, 'stream must stop reading subsequent chunks');
});

test('fetchWithTimeout aborts hanging requests after timeoutMs', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => {
      const err = new Error('Aborted');
      err.name = 'AbortError';
      reject(err);
    }, { once: true });
  });

  try {
    await assert.rejects(
      () => fetchWithTimeout('https://example.com/slow', {}, { timeoutMs: 25, timeoutMessage: '自訂逾時訊息' }),
      (err) => {
        assert.equal(err.isTimeout, true);
        assert.equal(err.message, '自訂逾時訊息');
        return true;
      }
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('requestSingleTurnPrompt supports user abort signal cleanly', async () => {
  const origFetch = globalThis.fetch;
  const origCfg = structuredClone(appState.aiConfig);
  appState.aiConfig.provider = 'openai';
  appState.aiConfig.baseUrl = 'https://api.openai.com/v1';
  appState.aiConfig.model = 'gpt-6-luna';
  appState.aiConfig.apiKeysByBaseUrl['https://api.openai.com/v1'] = 'sk-test-123';

  const controller = new AbortController();
  globalThis.fetch = (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => {
      const err = new Error('Aborted');
      err.name = 'AbortError';
      reject(err);
    }, { once: true });
    setTimeout(() => controller.abort(), 15);
  });

  try {
    await assert.rejects(
      () => requestSingleTurnPrompt('測試提示詞', '摘要', 0.4, { signal: controller.signal, timeoutMs: 5000 }),
      (err) => {
        assert.equal(err.isUserAborted, true);
        assert.match(err.message, /已取消/);
        return true;
      }
    );
  } finally {
    globalThis.fetch = origFetch;
    appState.aiConfig = origCfg;
  }
});

test('isRetryableApiStatus retries 429/503/5xx but not 400/401/402/404', () => {
  assert.equal(isRetryableApiStatus(429), true);
  assert.equal(isRetryableApiStatus(503), true);
  assert.equal(isRetryableApiStatus(500), true);
  assert.equal(isRetryableApiStatus(502), true);
  assert.equal(isRetryableApiStatus(400), false);
  assert.equal(isRetryableApiStatus(401), false);
  assert.equal(isRetryableApiStatus(402), false);
  assert.equal(isRetryableApiStatus(404), false);
  assert.equal(isRetryableApiStatus(200), false);
});

test('parseRetryAfterMs reads Retry-After in seconds, ignores invalid values', () => {
  const withHeader = { headers: { get: (name) => (name === 'retry-after' ? '2' : null) } };
  assert.equal(parseRetryAfterMs(withHeader), 2000);
  assert.equal(parseRetryAfterMs({ headers: { get: () => null } }), null);
  assert.equal(parseRetryAfterMs({ headers: { get: () => 'garbage' } }), null);
  assert.equal(parseRetryAfterMs(null), null);
});

test('retryDelayMs prefers Retry-After, otherwise exponential backoff capped at 15s', () => {
  const withHeader = { headers: { get: (name) => (name === 'retry-after' ? '1' : null) } };
  assert.equal(retryDelayMs(withHeader, 2), 1000);
  const longHeader = { headers: { get: (name) => (name === 'retry-after' ? '120' : null) } };
  assert.equal(retryDelayMs(longHeader, 0), 15000);
  const noHeader = { headers: { get: () => null } };
  assert.equal(retryDelayMs(noHeader, 0), 1200);
  assert.equal(retryDelayMs(noHeader, 1), 2400);
  assert.equal(retryDelayMs(noHeader, 5), 15000);
});
