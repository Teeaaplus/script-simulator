import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SCRIPTS,
  STORAGE_KEY,
  CLOUD_TOKEN_SESSION_KEY,
  CLOUD_TOKEN_LOCAL_KEY,
  appState
} from '../js/state.js';
import {
  saveState,
  loadState,
  getCloudSyncToken,
  setCloudSyncToken,
  clearCloudSyncToken
} from '../js/storage.js';
import {
  BACKUP_FILENAME,
  buildCloudPayload,
  parseCloudPayload,
  findExistingBackupGist,
  pushToGist,
  pullFromGist,
  formatSyncTimestamp
} from '../js/cloud-sync.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); }
  };
}

test('buildCloudPayload excludes all API keys and GitHub tokens', () => {
  const dirtyState = {
    activeScriptId: 'script-detective',
    apiKey: 'secret-top-key',
    token: 'ghp_secret_token',
    aiConfig: {
      provider: 'gemini',
      apiKey: 'AIza-secret',
      apiKeys: { gemini: 'AIza-secret', openai: 'sk-secret' }
    },
    cloudSync: {
      gistId: 'abc12345',
      token: 'ghp_secret_token',
      persistToken: true
    },
    scripts: [
      {
        ...structuredClone(DEFAULT_SCRIPTS[0]),
        apiKey: 'leaked-on-script',
        token: 'leaked-token-on-script'
      }
    ]
  };

  const payload = buildCloudPayload(dirtyState);
  const serialized = JSON.stringify(payload);
  assert.equal(payload.schemaVersion, 1);
  assert.equal(payload.activeScriptId, 'script-detective');
  assert.equal(payload.scripts.length, 1);
  assert.ok(!serialized.includes('AIza-secret'));
  assert.ok(!serialized.includes('sk-secret'));
  assert.ok(!serialized.includes('ghp_secret_token'));
  assert.ok(!serialized.includes('leaked-on-script'));
  assert.equal('apiKey' in payload, false);
  assert.equal('apiKeys' in payload, false);
  assert.equal('token' in payload, false);
  assert.equal('apiKey' in payload.scripts[0], false);
  assert.equal('token' in payload.scripts[0], false);
});

test('parseCloudPayload sanitizes valid scripts, preserves activeScriptId, and rejects invalid JSON', () => {
  assert.throws(() => parseCloudPayload('{not valid json'), /不是合法的 JSON 格式/);
  assert.throws(() => parseCloudPayload('{"scripts":[]}'), /未包含任何有效劇本/);
  assert.throws(() => parseCloudPayload('[]'), /格式不符/);

  const raw = JSON.stringify({
    schemaVersion: 1,
    updatedAt: '2026-12-08T08:00:00.000Z',
    activeScriptId: 'custom_2',
    scripts: [
      {
        id: 'custom_1',
        title: '劇本一',
        characters: [{ name: '角色A', active: true }],
        messages: [{ role: 'ai', content: '第一段', usage: { inputTokens: 200, outputTokens: 50, estimated: false } }]
      },
      {
        id: 'custom_2',
        title: '劇本二',
        characters: [{ name: '角色B', active: true }],
        messages: [{ role: 'user', content: '行動' }]
      }
    ]
  });

  const parsed = parseCloudPayload(raw);
  assert.equal(parsed.scripts.length, 2);
  assert.equal(parsed.activeScriptId, 'custom_2');
  assert.equal(parsed.scripts[0].id, 'custom_1');
  assert.deepEqual(parsed.scripts[0].messages[0].usage, { inputTokens: 200, outputTokens: 50, estimated: false });
});

test('pushToGist creates Secret Gist (public: false) when no gistId or existing backup exists', async () => {
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, method: init?.method, headers: init?.headers, body: init?.body ? JSON.parse(init.body) : null });
    if (calls.length === 1) {
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ id: 'new_secret_gist_99' }), { status: 201, headers: { 'Content-Type': 'application/json' } });
  };

  try {
    const res = await pushToGist({
      token: 'ghp_test_token_123',
      gistId: '',
      state: { activeScriptId: DEFAULT_SCRIPTS[0].id, scripts: [structuredClone(DEFAULT_SCRIPTS[0])] }
    });

    assert.equal(res.gistId, 'new_secret_gist_99');
    assert.equal(res.scriptCount, 1);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].method, 'GET');
    assert.match(calls[0].url, /\/gists\?per_page=100&page=1$/);
    assert.equal(calls[1].method, 'POST');
    assert.equal(calls[1].body.public, false);
    assert.ok(calls[1].body.files[BACKUP_FILENAME].content);
    assert.equal(calls[1].headers.Authorization, 'Bearer ghp_test_token_123');
    assert.equal(calls[1].headers['X-GitHub-Api-Version'], '2022-11-28');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('pushToGist verifies Secret Gist before PATCH when gistId is provided', async () => {
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, method: init?.method, body: init?.body ? JSON.parse(init.body) : null });
    if (init?.method === 'GET') {
      return new Response(JSON.stringify({ id: 'existing_gist_42', public: false }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ id: 'existing_gist_42', public: false }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  try {
    const res = await pushToGist({
      token: 'ghp_test_token_123',
      gistId: 'existing_gist_42',
      state: { activeScriptId: DEFAULT_SCRIPTS[0].id, scripts: [structuredClone(DEFAULT_SCRIPTS[0])] }
    });
    assert.equal(res.gistId, 'existing_gist_42');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].method, 'GET');
    assert.match(calls[0].url, /\/gists\/existing_gist_42$/);
    assert.equal(calls[1].method, 'PATCH');
    assert.match(calls[1].url, /\/gists\/existing_gist_42$/);
    assert.ok(calls[1].body.files[BACKUP_FILENAME].content);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('pushToGist rejects updating a public Gist and never sends PATCH', async () => {
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, method: init?.method });
    return new Response(JSON.stringify({ id: 'public_gist_999', public: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  try {
    await assert.rejects(
      () => pushToGist({
        token: 'ghp_test_token_123',
        gistId: 'public_gist_999',
        state: { activeScriptId: DEFAULT_SCRIPTS[0].id, scripts: [structuredClone(DEFAULT_SCRIPTS[0])] }
      }),
      /拒絕寫入公開 Gist/
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'GET');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('findExistingBackupGist ignores public Gists and paginates to find Secret Gist', async () => {
  const origFetch = globalThis.fetch;
  const requestedUrls = [];
  globalThis.fetch = async (url) => {
    requestedUrls.push(url);
    if (url.includes('&page=1')) {
      return new Response(
        JSON.stringify([
          { id: 'public_trap_gist', public: true, files: { [BACKUP_FILENAME]: { filename: BACKUP_FILENAME } } },
          { id: 'other_secret_gist', public: false, files: { 'notes.txt': { filename: 'notes.txt' } } }
        ]),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            Link: '<https://api.github.com/gists?per_page=100&page=2>; rel="next"'
          }
        }
      );
    }
    return new Response(
      JSON.stringify([
        { id: 'secret_backup_page2', public: false, files: { [BACKUP_FILENAME]: { filename: BACKUP_FILENAME } } }
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    const foundId = await findExistingBackupGist('ghp_test_token');
    assert.equal(foundId, 'secret_backup_page2');
    assert.equal(requestedUrls.length, 2);
    assert.match(requestedUrls[0], /page=1/);
    assert.match(requestedUrls[1], /page=2/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('pullFromGist auto-discovers backup gist and translates 401/403/404 errors clearly', async () => {
  const origFetch = globalThis.fetch;
  const cloudJson = JSON.stringify({
    schemaVersion: 1,
    updatedAt: '2026-12-08T08:30:00.000Z',
    activeScriptId: 's_cloud',
    scripts: [{ id: 's_cloud', title: '雲端同步劇本', characters: [], messages: [] }]
  });

  try {
    // 1. Auto-discover & pull success
    globalThis.fetch = async (url) => {
      if (url.includes('per_page=100')) {
        return new Response(
          JSON.stringify([{ id: 'found_gist_7', public: false, files: { [BACKUP_FILENAME]: { filename: BACKUP_FILENAME } } }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          id: 'found_gist_7',
          files: { [BACKUP_FILENAME]: { content: cloudJson } }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const pulled = await pullFromGist({ token: 'ghp_ok', gistId: '' });
    assert.equal(pulled.gistId, 'found_gist_7');
    assert.equal(pulled.activeScriptId, 's_cloud');
    assert.equal(pulled.scripts[0].title, '雲端同步劇本');

    // 2. 401 error
    globalThis.fetch = async () => new Response('{"message":"Bad credentials"}', { status: 401 });
    await assert.rejects(() => findExistingBackupGist('bad_tok'), /Token 無效或已過期/);

    // 3. 403 missing gist scope
    globalThis.fetch = async () => new Response('{"message":"Resource not accessible"}', { status: 403 });
    await assert.rejects(() => pullFromGist({ token: 'tok', gistId: 'gist_1' }), /缺少 gist 權限/);

    // 4. 404 missing gist id
    globalThis.fetch = async () => new Response('{"message":"Not Found"}', { status: 404 });
    await assert.rejects(() => pullFromGist({ token: 'tok', gistId: 'missing_gist' }), /找不到指定的 Gist ID/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('cloudSync token stays isolated in sessionStorage by default and supports opt-in localStorage', () => {
  globalThis.localStorage = createMemoryStorage();
  globalThis.sessionStorage = createMemoryStorage();

  appState.cloudSync = { gistId: 'gist_abc', lastSyncedAt: '2026-12-08T08:00:00.000Z', persistToken: false };
  setCloudSyncToken('ghp_session_only', false);
  saveState();

  assert.equal(globalThis.sessionStorage.getItem(CLOUD_TOKEN_SESSION_KEY), 'ghp_session_only');
  assert.equal(globalThis.localStorage.getItem(CLOUD_TOKEN_LOCAL_KEY), null);
  const storedMain = JSON.parse(globalThis.localStorage.getItem(STORAGE_KEY));
  assert.equal('token' in storedMain.cloudSync, false);
  assert.equal(storedMain.cloudSync.gistId, 'gist_abc');
  assert.equal(getCloudSyncToken(), 'ghp_session_only');

  // Opt-in persistent storage moves token to localStorage and removes session copy
  setCloudSyncToken('ghp_persist_local', true);
  saveState();
  assert.equal(globalThis.localStorage.getItem(CLOUD_TOKEN_LOCAL_KEY), 'ghp_persist_local');
  assert.equal(globalThis.sessionStorage.getItem(CLOUD_TOKEN_SESSION_KEY), null);

  loadState();
  assert.equal(appState.cloudSync.persistToken, true);
  assert.equal(getCloudSyncToken(), 'ghp_persist_local');

  clearCloudSyncToken();
  assert.equal(getCloudSyncToken(), '');
  assert.equal(formatSyncTimestamp(''), '尚未同步');
});
