import test from 'node:test';
import assert from 'node:assert/strict';
import { appState } from '../js/state.js';
import { readSseStream, fetchWithTimeout } from '../js/providers/stream-utils.js';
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
