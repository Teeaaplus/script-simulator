import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SCRIPTS,
  STORAGE_KEY,
  appState,
  ensureScriptActs,
  createNewAct,
  switchAct,
  renameAct,
  deleteAct
} from '../js/state.js';
import { loadState, saveState, sanitizeImportedScript } from '../js/storage.js';
import { buildScriptMarkdown } from '../js/export.js';
import { createSnapshotRecord } from '../js/timeline.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); }
  };
}

test('legacy script without acts migrates automatically to 第一幕 via loadState and sanitizeImportedScript', () => {
  globalThis.localStorage = createMemoryStorage();
  globalThis.sessionStorage = createMemoryStorage();

  const legacyScript = {
    id: 'legacy-1',
    title: '舊版長劇本',
    genre: '懸疑',
    currentScene: '雨夜檔案室',
    worldview: '舊世界觀',
    styleRules: '冷硬派',
    storySummary: '已有長期記憶',
    clues: ['黃銅鑰匙'],
    characters: [{ id: 'c1', name: '林默', active: true }],
    messages: [
      { id: 'm1', role: 'ai', content: '第1則開場' },
      { id: 'm2', role: 'user', content: '第2則行動' }
    ],
    snapshots: [
      { id: 'snap-1', label: '舊存檔', createdAt: '12:00', messageCount: 1, messages: [{ id: 'm1', role: 'ai', content: '第1則開場' }] }
    ]
  };

  globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify({
    scripts: [legacyScript],
    activeScriptId: 'legacy-1'
  }));

  loadState();
  const loaded = appState.scripts[0];
  assert.equal(loaded.id, 'legacy-1');
  assert.equal(loaded.acts.length, 1);
  assert.equal(loaded.activeActId, 'act-1');
  assert.equal(loaded.acts[0].title, '第一幕');
  assert.equal(loaded.acts[0].scene, '雨夜檔案室');
  assert.equal(loaded.acts[0].messages.length, 2);
  assert.equal(loaded.acts[0].snapshots.length, 1);
  assert.equal(loaded.messages.length, 2);

  const imported = sanitizeImportedScript(legacyScript);
  assert.equal(imported.acts.length, 1);
  assert.equal(imported.acts[0].title, '第一幕');
  assert.equal(imported.acts[0].messages.length, 2);
  assert.equal(imported.acts[0].snapshots.length, 1);
});

test('createNewAct isolates context and switchAct preserves 第一幕 messages and snapshots', () => {
  const script = structuredClone(DEFAULT_SCRIPTS[0]);
  ensureScriptActs(script);
  script.messages.push({ id: 'm-102', role: 'user', content: '第一幕第二輪行動' });
  createSnapshotRecord(script, '第一幕存檔');
  assert.equal(script.acts[0].messages.length, 2);
  assert.equal(script.acts[0].snapshots.length, 1);

  const act2 = createNewAct(script, { title: '第二幕：永夜之塔', scene: '黎明・塔頂觀測室' });
  assert.equal(script.acts.length, 2);
  assert.equal(script.activeActId, act2.id);
  assert.equal(script.messages.length, 0);
  assert.equal(script.snapshots.length, 0);
  assert.equal(script.currentScene, '黎明・塔頂觀測室');

  script.messages.push({ id: 'm-201', role: 'ai', content: '第二幕全新開場' });
  assert.equal(script.acts[1].messages.length, 1);
  assert.equal(script.acts[0].messages.length, 2);

  const back = switchAct(script, 'act-1');
  assert.equal(back.id, 'act-1');
  assert.equal(script.activeActId, 'act-1');
  assert.equal(script.messages.length, 2);
  assert.equal(script.snapshots.length, 1);
  assert.equal(script.currentScene, '23:15・舊港區閣樓偵探社（暴雨）');

  renameAct(script, 'act-1', '第一幕：暴雨偵探社');
  const md = buildScriptMarkdown(script);
  assert.match(md, /^## 第一幕：暴雨偵探社/m);
  assert.match(md, /^## 第二幕：永夜之塔/m);
  assert.match(md, /第二幕全新開場/);
  assert.match(md, /第一幕第二輪行動/);

  // Re-importing multi-act export preserves both acts
  globalThis.localStorage = createMemoryStorage();
  globalThis.sessionStorage = createMemoryStorage();
  appState.scripts = [script];
  appState.activeScriptId = script.id;
  saveState();
  const reimported = sanitizeImportedScript(script);
  assert.equal(reimported.acts.length, 2);
  assert.equal(reimported.acts[0].title, '第一幕：暴雨偵探社');
  assert.equal(reimported.acts[1].messages[0].content, '第二幕全新開場');
});

test('deleteAct deletes target act, falls back activeAct cleanly, and keeps at least one act', () => {
  const script = structuredClone(DEFAULT_SCRIPTS[0]);
  ensureScriptActs(script);
  const act1 = script.acts[0];
  const act2 = createNewAct(script, { title: '第二幕', scene: '鐘樓頂端' });
  script.messages.push({ id: 'm-a2', role: 'ai', content: '第二幕內容' });
  const act3 = createNewAct(script, { title: '第三幕', scene: '地下墓穴' });
  script.messages.push({ id: 'm-a3', role: 'ai', content: '第三幕內容' });

  // Switch to act2 and delete active act2 -> falls back to preceding act1
  switchAct(script, act2.id);
  const res1 = deleteAct(script, act2.id);
  assert.ok(res1);
  assert.equal(res1.deletedAct.id, act2.id);
  assert.equal(res1.activeAct.id, act1.id);
  assert.equal(script.activeActId, act1.id);
  assert.equal(script.acts.length, 2);

  // Delete non-active act3 -> keeps act1 active
  const res2 = deleteAct(script, act3.id);
  assert.ok(res2);
  assert.equal(script.activeActId, act1.id);
  assert.equal(script.acts.length, 1);

  // Refuses deleting the last remaining act
  const res3 = deleteAct(script, act1.id);
  assert.equal(res3, null);
  assert.equal(script.acts.length, 1);
});
