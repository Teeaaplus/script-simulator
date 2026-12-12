import { webcrypto } from 'node:crypto';
if (!globalThis.crypto?.subtle) { Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true }); }
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  generateSyncCode,
  parseSyncCode,
  encryptSyncPayload,
  decryptSyncPayload,
  pushToKvSync,
  pullFromKvSync,
  deleteKvSync,
  KV_SYNC_TTL_DAYS
} from '../js/kv-sync.js';
import { submitIssueReport } from '../js/issue-report.js';
import { isTurnstileEnabled } from '../js/turnstile.js';
import saveSyncWorker from '../cloudflare-worker/save-sync.js';
import issueProxyWorker from '../cloudflare-worker/issue-proxy.js';

function makeSampleState() {
  return {
    activeScriptId: 'script-1',
    scripts: [
      {
        id: 'script-1',
        title: '永夜之塔',
        genre: '奇幻懸疑',
        worldview: '永夜籠罩的高塔世界',
        styleRules: '第三人稱敘事',
        currentScene: '塔底大廳',
        clues: ['青銅鑰匙'],
        characters: [{ id: 'c1', name: '林夜', role: '主角', active: true }],
        messages: [{ id: 'm1', role: 'assistant', content: '鐘聲響起。' }],
        apiKey: 'AIzaSySECRET_SHOULD_BE_STRIPPED_1234567890'
      }
    ]
  };
}

test('generateSyncCode and parseSyncCode produce valid dual-part ss1 codes and reject malformed input', () => {
  const code = generateSyncCode();
  assert.match(code, /^ss1\.[A-Za-z0-9_-]{16,48}\.[A-Za-z0-9_-]{40,48}$/);
  const parsed = parseSyncCode(`  ${code}\n`);
  assert.equal(parsed.normalized, code);
  assert.equal(parsed.keyBytes.length, 32);

  assert.throws(() => parseSyncCode('bad-code'), /格式不正確/);
  assert.throws(() => parseSyncCode('ss1.short.abc'), /編號區段/);
  assert.throws(() => parseSyncCode(`ss1.${parsed.slotId}.AAAA`), /金鑰長度不符/);
});

test('encryptSyncPayload and decryptSyncPayload roundtrip with AES-GCM and reject wrong key', async () => {
  const codeA = parseSyncCode(generateSyncCode());
  const codeB = parseSyncCode(generateSyncCode());
  const payload = { schemaVersion: 1, updatedAt: '2026-12-12T06:00:00.000Z', scripts: [{ id: 's1', title: '測試劇本' }] };

  const envelope = await encryptSyncPayload(payload, codeA.keyBytes);
  assert.equal(envelope.v, 1);
  assert.equal(envelope.alg, 'AES-GCM');
  assert.equal(envelope.scriptCount, 1);
  assert.doesNotMatch(envelope.ct, /測試劇本/);

  const plainJson = await decryptSyncPayload(envelope, codeA.keyBytes);
  assert.deepEqual(JSON.parse(plainJson), payload);

  await assert.rejects(() => decryptSyncPayload(envelope, codeB.keyBytes), /解密失敗/);
});

test('pushToKvSync strips API keys, handles 409 conflict & force overwrite, and pullFromKvSync decrypts cleanly', async () => {
  const code = generateSyncCode();
  const { slotId } = parseSyncCode(code);
  const store = new Map();

  const mockEnv = {
    SAVES_KV: {
      async get(key) { return store.has(key) ? store.get(key).value : null; },
      async put(key, value, opts) { store.set(key, { value, opts }); },
      async delete(key) { store.delete(key); }
    }
  };

  const fetchViaWorker = async (url, init = {}) => {
    const req = new Request(url, {
      method: init.method || 'GET',
      headers: { Origin: 'https://teeaaplus.github.io', ...(init.headers || {}) },
      body: init.body
    });
    return saveSyncWorker.fetch(req, mockEnv);
  };

  // 1. Initial upload succeeds and stores 90-day TTL ciphertext without plaintext or API key
  const state = makeSampleState();
  const push1 = await pushToKvSync({
    syncCode: code,
    state,
    endpoint: 'https://save-sync.example.workers.dev',
    fetchImpl: fetchViaWorker
  });
  assert.equal(push1.ok, true);
  assert.equal(push1.ttlDays, KV_SYNC_TTL_DAYS);

  const storedEntry = store.get(`save:${slotId}`);
  assert.ok(storedEntry);
  assert.equal(storedEntry.opts.expirationTtl, 90 * 24 * 60 * 60);
  assert.doesNotMatch(storedEntry.value, /永夜之塔|AIzaSySECRET/);

  // 2. Upload with older expectedUpdatedAt triggers 409 conflict
  const conflictRes = await pushToKvSync({
    syncCode: code,
    state,
    expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
    force: false,
    endpoint: 'https://save-sync.example.workers.dev',
    fetchImpl: fetchViaWorker
  });
  assert.equal(conflictRes.ok, false);
  assert.equal(conflictRes.conflict, true);

  // 3. Force overwrite succeeds
  const forceRes = await pushToKvSync({
    syncCode: code,
    state,
    expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
    force: true,
    endpoint: 'https://save-sync.example.workers.dev',
    fetchImpl: fetchViaWorker
  });
  assert.equal(forceRes.ok, true);

  // 4. Pull decrypts cleanly and confirms API key was stripped
  const pulled = await pullFromKvSync({
    syncCode: code,
    endpoint: 'https://save-sync.example.workers.dev',
    fetchImpl: fetchViaWorker
  });
  assert.equal(pulled.source, 'kv');
  assert.equal(pulled.scripts.length, 1);
  assert.equal(pulled.scripts[0].title, '永夜之塔');
  assert.equal(pulled.scripts[0].apiKey, undefined);

  // 5. Delete removes cloud record and subsequent pull throws 404 message
  const delRes = await deleteKvSync({
    syncCode: code,
    endpoint: 'https://save-sync.example.workers.dev',
    fetchImpl: fetchViaWorker
  });
  assert.equal(delRes.ok, true);
  await assert.rejects(
    () => pullFromKvSync({ syncCode: code, endpoint: 'https://save-sync.example.workers.dev', fetchImpl: fetchViaWorker }),
    /找不到此同步碼/
  );
});

test('Turnstile validation enforces token on submitIssueReport and Workers when TURNSTILE_SECRET_KEY is configured', async () => {
  assert.equal(isTurnstileEnabled(''), false);
  assert.equal(isTurnstileEnabled('0x4AAAAAAA_demo'), true);

  // Frontend validation blocks empty token when requireTurnstile is true
  const blocked = await submitIssueReport({
    category: 'bug',
    title: '測試標題',
    description: '測試詳細說明內容',
    turnstileToken: '',
    requireTurnstile: true,
    endpoint: 'https://issue-proxy.example.workers.dev'
  });
  assert.equal(blocked.ok, false);
  assert.match(blocked.validationError, /人機驗證/);

  // Worker issue-proxy rejects missing token with 403 when TURNSTILE_SECRET_KEY is set
  const reqMissing = new Request('https://issue-proxy.example.workers.dev', {
    method: 'POST',
    headers: { Origin: 'https://teeaaplus.github.io', 'Content-Type': 'application/json' },
    body: JSON.stringify({ category: 'bug', title: '測試', description: '至少五個字的說明' })
  });
  const resMissing = await issueProxyWorker.fetch(reqMissing, {
    GITHUB_TOKEN: 'ghp_dummy',
    TURNSTILE_SECRET_KEY: 'secret_dummy'
  });
  assert.equal(resMissing.status, 403);

  // Worker save-sync rejects missing token with 403 when TURNSTILE_SECRET_KEY is set
  const reqSaveMissing = new Request('https://save-sync.example.workers.dev/save/abcdefghijklmnop', {
    method: 'PUT',
    headers: { Origin: 'https://teeaaplus.github.io', 'Content-Type': 'application/json' },
    body: JSON.stringify({ envelope: { v: 1, alg: 'AES-GCM', iv: '123456789012', ct: '1234567890123456' } })
  });
  const resSaveMissing = await saveSyncWorker.fetch(reqSaveMissing, {
    SAVES_KV: { async get() { return null; }, async put() {}, async delete() {} },
    TURNSTILE_SECRET_KEY: 'secret_dummy'
  });
  assert.equal(resSaveMissing.status, 403);
});

test('index.html allows Cloudflare Turnstile in CSP and includes strengthened KV sync warnings and backup acknowledgment', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /script-src 'self' https:\/\/challenges\.cloudflare\.com/);
  assert.match(html, /frame-src https:\/\/challenges\.cloudflare\.com/);
  assert.match(html, /id="issueTurnstileWrap"/);
  assert.match(html, /id="kvCloudSyncFold"/);
  assert.match(html, /class="kv-sync-warning-box/);
  assert.match(html, /同步碼遺失永久無法找回/);
  assert.match(html, /90 天自動清除/);
  assert.match(html, /id="toggleKvSyncAck"/);
});

test('kv-sync: gzip compression shrinks large saves, supports 5MB limit, and stays backward-compatible with uncompressed envelopes', async () => {
  const {
    generateSyncCode,
    parseSyncCode,
    encryptSyncPayload,
    decryptSyncPayload,
    KV_SYNC_MAX_BYTES
  } = await import('../js/kv-sync.js');

  assert.equal(KV_SYNC_MAX_BYTES, 5 * 1024 * 1024);

  const code = generateSyncCode();
  const { keyBytes } = parseSyncCode(code);

  const largePayload = {
    updatedAt: '2026-12-12T07:00:00.000Z',
    scripts: [
      {
        id: 's_big',
        title: '永夜之塔',
        logs: Array.from({ length: 120 }, (_, i) => ({
          role: i % 2 === 0 ? 'user' : 'assistant',
          text: `第 ${i + 1} 幕：細雨落在石階上，塔樓深處傳來低沉的鐘聲，眾人屏息凝神等待下一步指示。`
        }))
      }
    ]
  };
  const rawLen = new TextEncoder().encode(JSON.stringify(largePayload)).length;
  const env = await encryptSyncPayload(largePayload, keyBytes);
  assert.equal(env.comp, 'gzip');
  assert.ok(env.ct.length < rawLen * 0.4, `expected gzip ciphertext (${env.ct.length}) to be <40% of raw JSON (${rawLen})`);

  // Decrypt with comp flag
  const roundtrip = JSON.parse(await decryptSyncPayload(env, keyBytes));
  assert.equal(roundtrip.scripts[0].logs.length, 120);

  // Decrypt even if Worker strips comp metadata (gzip magic header auto-detection)
  const strippedEnv = { ...env };
  delete strippedEnv.comp;
  const roundtripStripped = JSON.parse(await decryptSyncPayload(strippedEnv, keyBytes));
  assert.equal(roundtripStripped.scripts[0].title, '永夜之塔');

  // Backward compatibility with legacy uncompressed AES-GCM envelope
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const cryptoKey = await globalThis.crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt']);
  const legacyPlain = JSON.stringify({ updatedAt: '2026-12-11T00:00:00.000Z', scripts: [{ id: 'old', title: '舊版未壓縮' }] });
  const legacyCt = await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cryptoKey, new TextEncoder().encode(legacyPlain));
  const { bytesToBase64Url } = await import('../js/kv-sync.js');
  const legacyEnv = {
    v: 1,
    alg: 'AES-GCM',
    iv: bytesToBase64Url(iv),
    ct: bytesToBase64Url(new Uint8Array(legacyCt))
  };
  const legacyDecrypted = JSON.parse(await decryptSyncPayload(legacyEnv, keyBytes));
  assert.equal(legacyDecrypted.scripts[0].title, '舊版未壓縮');
});

test('kv-sync: getKvSyncExpiryInfo computes remaining days, 14-day warning window, and expired state', async () => {
  const { getKvSyncExpiryInfo } = await import('../js/kv-sync.js');
  assert.equal(getKvSyncExpiryInfo(''), null);

  const now = Date.parse('2026-12-12T00:00:00.000Z');
  const fresh = getKvSyncExpiryInfo('2026-12-10T00:00:00.000Z', 90, now);
  assert.equal(fresh.remainingDays, 88);
  assert.equal(fresh.isExpiringSoon, false);
  assert.equal(fresh.isExpired, false);

  const soon = getKvSyncExpiryInfo('2026-09-23T00:00:00.000Z', 90, now);
  assert.equal(soon.remainingDays, 10);
  assert.equal(soon.isExpiringSoon, true);
  assert.equal(soon.isExpired, false);

  const expired = getKvSyncExpiryInfo('2026-09-01T00:00:00.000Z', 90, now);
  assert.equal(expired.remainingDays, 0);
  assert.equal(expired.isExpiringSoon, false);
  assert.equal(expired.isExpired, true);
});

test('issue-proxy Worker rejects payloads larger than 64 KB with HTTP 413', async () => {
  const { default: issueWorker } = await import('../cloudflare-worker/issue-proxy.js');
  const hugeBody = JSON.stringify({
    category: 'bug',
    title: 'Huge test',
    description: 'x'.repeat(70 * 1024)
  });
  const req = new Request('https://issue-proxy.example.workers.dev/', {
    method: 'POST',
    headers: {
      'Origin': 'https://teeaaplus.github.io',
      'Content-Type': 'application/json',
      'CF-Connecting-IP': '203.0.113.77'
    },
    body: hugeBody
  });
  const res = await issueWorker.fetch(req, { GITHUB_TOKEN: 'dummy_token' });
  assert.equal(res.status, 413);
  const data = await res.json();
  assert.equal(data.ok, false);
});

test('index.html & css/app.css include encryption reassurance, TTL countdown element, and act bar scroll + quick-jump controls', async () => {
  const fs = await import('node:fs');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');

  assert.ok(html.includes('劇本內容全程端對端加密'), 'index.html should explain script content is encrypted');
  assert.ok(html.includes('id="kvSyncExpiryText"'), 'index.html should include TTL countdown element');
  assert.ok(html.includes('id="btnActsScrollLeft"'), 'index.html should include left act scroll button');
  assert.ok(html.includes('id="btnActsScrollRight"'), 'index.html should include right act scroll button');
  assert.ok(html.includes('id="btnActsMenuToggle"'), 'index.html should include all-acts quick-jump button');
  assert.ok(html.includes('id="actsQuickMenuPopover"'), 'index.html should include all-acts quick-jump popover');
  assert.ok(css.includes('.acts-tab-bar.has-overflow-right'), 'css/app.css should include edge fade mask');
});
