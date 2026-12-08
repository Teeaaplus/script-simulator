import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseApiErrorBody,
  classifyApiErrorReason,
  createApiError,
  createStreamError
} from '../js/providers/error-utils.js';

test('createApiError shows plain-language Chinese reason in message and keeps full JSON in debugDetail', () => {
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
  assert.equal(err.reasonLabel, '額度不足');
  assert.equal(err.message, 'API 額度或餘額不足，請前往供應商後台確認額度或儲值');
  assert.doesNotMatch(err.message, /prepayment|https:\/\/ai\.studio/i);
  assert.ok(err.debugDetail.includes('Gemini API 錯誤 · HTTP 402 · Model: gemini-3.5-flash-lite'));
  assert.ok(err.debugDetail.includes('"status": "FAILED_PRECONDITION"'));
  assert.ok(err.debugDetail.includes('https://ai.studio/projects'));
});

test('createApiError classifies rate limits, invalid keys, overloaded servers, and missing models', () => {
  const err429 = createApiError(
    'Gemini API 錯誤',
    429,
    JSON.stringify({ error: { code: 429, message: 'Resource exhausted: rate limit exceeded', status: 'RESOURCE_EXHAUSTED' } }),
    { model: 'gemini-3.5-flash-lite' }
  );
  assert.equal(err429.reasonLabel, '目前限流或額度達上限');
  assert.match(err429.message, /目前限流/);

  const err401 = createApiError(
    'OpenAI API 錯誤',
    401,
    JSON.stringify({ error: { message: 'Incorrect API key provided', type: 'invalid_request_error' } }),
    { model: 'gpt-4.1-mini' }
  );
  assert.equal(err401.reasonLabel, '金鑰無效');
  assert.match(err401.message, /API Key 無效/);

  const err503 = createApiError(
    'Gemini API 錯誤',
    503,
    JSON.stringify({ error: { message: 'The model is currently overloaded.' } }),
    { model: 'gemini-4-neon' }
  );
  assert.equal(err503.reasonLabel, '伺服器忙碌');
  assert.match(err503.message, /伺服器目前忙碌/);

  const err404 = createApiError('Gemini API 錯誤', 404, '{"error":{"message":"Model not found"}}', { model: 'bad-model' });
  assert.equal(err404.reasonLabel, '模型不存在');
  assert.match(err404.message, /找不到指定模型/);
});

test('createStreamError and classifyApiErrorReason handle quota, safety, context length, timeout, and network errors', () => {
  const quotaStreamErr = createStreamError('OpenAI 串流錯誤', { message: 'You exceeded your current quota' }, { model: 'gpt-4.1' });
  assert.equal(quotaStreamErr.reasonLabel, '目前限流或額度達上限');
  assert.match(quotaStreamErr.message, /目前限流或免費額度已達上限/);
  assert.ok(quotaStreamErr.debugDetail.includes('You exceeded your current quota'));

  assert.equal(classifyApiErrorReason(null, 'SAFETY').label, '安全過濾攔截');
  assert.equal(classifyApiErrorReason(400, 'maximum context length is 128000 tokens').label, '內容過長');
  assert.equal(classifyApiErrorReason(null, 'Request timed out').label, '連線逾時');
  assert.equal(classifyApiErrorReason(null, 'Failed to fetch').label, '網路異常');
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

test('parseApiErrorBody preserves long plain-text errors, empty body, and caps oversized bodies', () => {
  const longText = 'Gateway error: '.padEnd(260, 'x');
  const parsedLong = parseApiErrorBody(longText, 502);
  assert.equal(parsedLong.summary, longText);
  assert.equal(parsedLong.rawDetail, longText);

  const parsedEmpty = parseApiErrorBody('   ', 500);
  assert.equal(parsedEmpty.summary, '無詳細錯誤訊息');
  assert.equal(parsedEmpty.rawDetail, '');

  const hugeMsg = 'A'.repeat(9000);
  const parsedHuge = parseApiErrorBody(hugeMsg, 500);
  assert.ok(parsedHuge.summary.startsWith('A'.repeat(2000)));
  assert.ok(parsedHuge.summary.includes('內容過長，僅顯示前 2000 字元'));
  assert.ok(parsedHuge.rawDetail.startsWith('A'.repeat(8000)));
  assert.ok(parsedHuge.rawDetail.includes('內容過長，僅顯示前 8000 字元'));
});
