import test from 'node:test';
import assert from 'node:assert/strict';
import {
  redactPotentialSecrets,
  collectSafeDiagnostics,
  buildPrefilledGithubIssueUrl,
  submitIssueReport
} from '../js/issue-report.js';

test('collectSafeDiagnostics never exposes API keys, tokens, or script content', () => {
  const fakeState = {
    theme: 'dark',
    uiPrefs: { surfacePreset: 'midnight' },
    aiConfig: {
      provider: 'gemini',
      apiKey: 'AIzaSySECRETKEY1234567890123456',
      apiKeys: { gemini: 'AIzaSySECRETKEY1234567890123456' },
      model: 'gemini-3.5-flash-lite'
    },
    scripts: [{ title: '機密劇本', worldview: '不該外洩的劇情' }]
  };
  const diag = collectSafeDiagnostics(fakeState, {
    window: { innerWidth: 1440, innerHeight: 900 },
    navigator: { userAgent: 'TestBrowser/1.0' }
  });
  const serialized = JSON.stringify(diag);
  assert.doesNotMatch(serialized, /AIzaSy/);
  assert.doesNotMatch(serialized, /機密劇本/);
  assert.equal(diag.theme, 'midnight');
  assert.equal(diag.provider, 'gemini');
  assert.equal(diag.viewport, '1440x900');
});

test('redactPotentialSecrets masks common API key prefixes', () => {
  const masked = redactPotentialSecrets('key AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz and gsk_1234567890abcdef');
  assert.doesNotMatch(masked, /AIzaSy/);
  assert.doesNotMatch(masked, /gsk_1234/);
  assert.match(masked, /\[REDACTED_KEY\]/);
});

test('buildPrefilledGithubIssueUrl builds valid GitHub issues/new URL with encoded fields', () => {
  const url = buildPrefilledGithubIssueUrl({
    category: 'bug',
    title: '亮暗切換異常',
    description: '點擊右上角按鈕沒有變亮',
    includeDiagnostics: false
  });
  assert.match(url, /^https:\/\/github\.com\/Teeaaplus\/script-simulator\/issues\/new\?/);
  assert.match(url, /labels=bug/);
});

test('submitIssueReport posts to Worker endpoint on success and falls back cleanly on error or empty endpoint', async () => {
  const bad = await submitIssueReport({ title: 'a', description: 'short' });
  assert.equal(bad.ok, false);
  assert.ok(bad.validationError);

  const noEndpoint = await submitIssueReport({
    title: '測試標題',
    description: '這是一段超過五字的測試說明',
    endpoint: ''
  });
  assert.equal(noEndpoint.ok, false);
  assert.equal(noEndpoint.reason, 'no_endpoint');
  assert.match(noEndpoint.fallbackUrl, /issues\/new\?/);

  const okRes = await submitIssueReport({
    title: '測試站內送出',
    description: '測試呼叫 Cloudflare Worker 建立 Issue',
    endpoint: 'https://example-worker.workers.dev',
    fetchImpl: async () => ({
      ok: true,
      status: 201,
      json: async () => ({ ok: true, issueNumber: 42, issueUrl: 'https://github.com/Teeaaplus/script-simulator/issues/42' })
    })
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.issueNumber, 42);

  const failRes = await submitIssueReport({
    title: '測試錯誤回退',
    description: '測試 Worker 回傳 502 時自動提供備援連結',
    endpoint: 'https://example-worker.workers.dev',
    fetchImpl: async () => ({
      ok: false,
      status: 502,
      json: async () => ({ ok: false, error: 'GitHub API 錯誤' })
    })
  });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.mode, 'fallback');
  assert.match(failRes.fallbackUrl, /issues\/new\?/);
});
