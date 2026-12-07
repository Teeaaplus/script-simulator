import test from 'node:test';
import assert from 'node:assert/strict';
import { parseApiErrorBody, createApiError } from '../js/providers/error-utils.js';

test('createApiError preserves full Gemini 402 JSON message and URL without 140-char truncation', () => {
  const fullMessage =
    'Your prepayment credits are depleted. Please go to AI Studio at https://ai.studio/projects to top up your balance and continue using the Gemini API.';
  const rawBody = JSON.stringify(
    {
      error: {
        code: 402,
        message: fullMessage,
        status: 'FAILED_PRECONDITION'
      }
    },
    null,
    2
  );

  const err = createApiError('Gemini API 錯誤', 402, rawBody, { model: 'gemini-3.5-flash-lite' });
  assert.equal(err.status, 402);
  assert.equal(
    err.message,
    `Gemini API 錯誤 (402)：[FAILED_PRECONDITION] ${fullMessage}`
  );
  assert.ok(err.debugDetail.includes('HTTP 402 · Model: gemini-3.5-flash-lite'));
  assert.ok(err.debugDetail.includes('"status": "FAILED_PRECONDITION"'));
  assert.ok(err.debugDetail.includes('https://ai.studio/projects'));
});

test('parseApiErrorBody handles array-wrapped Gemini JSON errors', () => {
  const rawBody = JSON.stringify([
    {
      error: {
        code: 400,
        message: 'API key not valid. Please pass a valid API key.',
        status: 'INVALID_ARGUMENT'
      }
    }
  ]);

  const parsed = parseApiErrorBody(rawBody, 400);
  assert.equal(parsed.summary, '[INVALID_ARGUMENT] API key not valid. Please pass a valid API key.');
  assert.ok(parsed.rawDetail.includes('"INVALID_ARGUMENT"'));
});

test('parseApiErrorBody extracts OpenAI and Claude JSON error objects with type tag', () => {
  const openaiBody = JSON.stringify({
    error: {
      message: 'Incorrect API key provided: sk-test***1234. You can find your API key at https://platform.openai.com/account/api-keys.',
      type: 'invalid_request_error',
      code: 'invalid_api_key'
    }
  });
  const openaiParsed = parseApiErrorBody(openaiBody, 401);
  assert.equal(
    openaiParsed.summary,
    '[invalid_request_error] Incorrect API key provided: sk-test***1234. You can find your API key at https://platform.openai.com/account/api-keys.'
  );

  const claudeBody = JSON.stringify({
    type: 'error',
    error: {
      type: 'authentication_error',
      message: 'invalid x-api-key'
    }
  });
  const claudeParsed = parseApiErrorBody(claudeBody, 401);
  assert.equal(claudeParsed.summary, '[authentication_error] invalid x-api-key');
});

test('parseApiErrorBody preserves long plain-text errors and handles empty body', () => {
  const longText = 'Gateway error: '.padEnd(260, 'x');
  const parsedLong = parseApiErrorBody(longText, 502);
  assert.equal(parsedLong.summary, longText);
  assert.equal(parsedLong.rawDetail, longText);

  const parsedEmpty = parseApiErrorBody('   ', 500);
  assert.equal(parsedEmpty.summary, '無詳細錯誤訊息');
  assert.equal(parsedEmpty.rawDetail, '');
});

test('parseApiErrorBody caps oversized bodies gracefully with explicit truncation notice', () => {
  const hugeMsg = 'A'.repeat(9000);
  const parsed = parseApiErrorBody(hugeMsg, 500);
  assert.ok(parsed.summary.startsWith('A'.repeat(2000)));
  assert.ok(parsed.summary.includes('內容過長，僅顯示前 2000 字元'));
  assert.ok(parsed.rawDetail.startsWith('A'.repeat(8000)));
  assert.ok(parsed.rawDetail.includes('內容過長，僅顯示前 8000 字元'));
});
