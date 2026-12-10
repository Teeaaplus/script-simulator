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
  deleteAct,
  renderFormattedStory,
  maskApiKeyPreview
} from '../js/state.js';
import { loadState, saveState, sanitizeImportedScript } from '../js/storage.js';
import { buildScriptMarkdown } from '../js/export.js';
import { createSnapshotRecord } from '../js/timeline.js';
import { getNewActRecommendation, resolveSummaryMessageLimit, estimateNewActSummaryMetrics, NEW_ACT_RECOMMEND_THRESHOLD, NEW_ACT_REMIND_STEP } from '../js/story-engine.js';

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

test('getNewActRecommendation triggers at threshold on latest act, respects dismiss + remind step, and ignores older acts', () => {
  const script = structuredClone(DEFAULT_SCRIPTS[0]);
  ensureScriptActs(script);
  script.messages.length = 0;

  for (let i = 0; i < NEW_ACT_RECOMMEND_THRESHOLD - 1; i++) {
    script.messages.push({ id: `m-${i}`, role: i % 2 === 0 ? 'user' : 'ai', content: `對話 ${i}` });
  }
  // Error messages do not count toward threshold
  script.messages.push({ id: 'm-err', role: 'ai', content: '錯誤訊息', isError: true });
  assert.equal(getNewActRecommendation(script).shouldRecommend, false);

  script.messages.push({ id: 'm-hit', role: 'ai', content: '剛好達標' });
  const rec1 = getNewActRecommendation(script);
  assert.equal(rec1.shouldRecommend, true);
  assert.equal(rec1.count, NEW_ACT_RECOMMEND_THRESHOLD);
  assert.equal(rec1.isUrgent, false);

  // Dismissing suppresses until count reaches dismissedAt + NEW_ACT_REMIND_STEP
  const dismissed = { [rec1.key]: rec1.count };
  assert.equal(getNewActRecommendation(script, dismissed).shouldRecommend, false);

  for (let i = 0; i < NEW_ACT_REMIND_STEP; i++) {
    script.messages.push({ id: `m-more-${i}`, role: 'ai', content: `後續 ${i}` });
  }
  const rec2 = getNewActRecommendation(script, dismissed);
  assert.equal(rec2.shouldRecommend, true);
  assert.equal(rec2.isUrgent, true);

  // Switching back to an older completed act must not recommend opening a new act
  createNewAct(script, { title: '第二幕', scene: '新場景' });
  switchAct(script, 'act-1');
  assert.equal(getNewActRecommendation(script).shouldRecommend, false);
});

test('resolveSummaryMessageLimit handles presets, all, and bounds safely', () => {
  assert.equal(resolveSummaryMessageLimit(undefined), 60);
  assert.equal(resolveSummaryMessageLimit(40), 40);
  assert.equal(resolveSummaryMessageLimit(120), 120);
  assert.equal(resolveSummaryMessageLimit('all'), 0);
  assert.equal(resolveSummaryMessageLimit(0), 0);
  assert.equal(resolveSummaryMessageLimit(5), 10);
  assert.equal(resolveSummaryMessageLimit(9999), 500);
});

test('estimateNewActSummaryMetrics classifies volume tiers and flags Groq TPM / light-model risks', () => {
  const script = structuredClone(DEFAULT_SCRIPTS[0]);
  ensureScriptActs(script);
  script.messages.length = 0;

  // Light volume
  for (let i = 0; i < 6; i++) {
    script.messages.push({ id: `l-${i}`, role: 'ai', content: '簡短測試劇情對話內容。' });
  }
  const mLight = estimateNewActSummaryMetrics(script, 60, {
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite'
  });
  assert.equal(mLight.tier, 'light');
  assert.equal(mLight.coveragePct, 100);
  assert.equal(mLight.currentModelStatus, 'ok');

  // Long volume (80 dense Chinese messages, each > 220 chars -> capped at 220 chars * 80 = ~17.6k chars -> >= 8k tokens)
  const dense = '夜雨敲打著永夜之塔的彩色玻璃窗，希爾薇婭指尖滑過古老的星盤銘文，低聲分析密函裡藏著的暗號與議會內部的權力暗湧，同時提醒主角留意走廊盡頭漸近的腳步聲與燭火搖曳的方向。'.repeat(4);
  script.messages.length = 0;
  for (let i = 0; i < 80; i++) {
    script.messages.push({ id: `d-${i}`, role: i % 2 === 0 ? 'user' : 'ai', content: dense });
  }

  const mGroq = estimateNewActSummaryMetrics(script, 80, {
    provider: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'openai/gpt-oss-120b'
  });
  assert.ok(mGroq.tier === 'long' || mGroq.tier === 'xl');
  assert.equal(mGroq.selectedMessages, 80);
  assert.equal(mGroq.currentModelStatus, 'warn');
  assert.match(mGroq.currentModelNote, /Groq/);

  const mLiteLong = estimateNewActSummaryMetrics(script, 60, {
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite'
  });
  assert.equal(mLiteLong.coveragePct, 75);
  assert.equal(mLiteLong.currentModelStatus, 'warn');
  assert.match(mLiteLong.currentModelNote, /輕量/);

  const mAll = estimateNewActSummaryMetrics(script, 'all', {
    provider: 'claude',
    model: 'claude-sonnet-5-5'
  });
  assert.equal(mAll.selectedMessages, 80);
  assert.equal(mAll.coveragePct, 100);
  assert.equal(mAll.currentModelStatus, 'ok');
});

test('act scene sync avoids carrying stale previous-act title into new act and repairs existing stale scene', () => {
  const script = structuredClone(DEFAULT_SCRIPTS[0]);
  ensureScriptActs(script);
  script.currentScene = '第一幕';
  const act2 = createNewAct(script, { title: '第二幕', scene: '第一幕' });
  assert.equal(act2.scene, '第二幕');
  assert.equal(script.currentScene, '第二幕');

  const renamed = renameAct(script, act2.id, '第二幕：永夜之塔');
  assert.equal(renamed.scene, '第二幕：永夜之塔');
  assert.equal(script.currentScene, '第二幕：永夜之塔');

  // Simulate legacy save where act2 accidentally stored act1 title as its scene
  renamed.scene = '第一幕';
  script.currentScene = '第一幕';
  switchAct(script, 'act-1');
  const switched = switchAct(script, act2.id);
  assert.equal(switched.scene, '第二幕：永夜之塔');
  assert.equal(script.currentScene, '第二幕：永夜之塔');
});

test('maskApiKeyPreview shows only the last 4 characters', () => {
  assert.equal(maskApiKeyPreview(''), '');
  assert.equal(maskApiKeyPreview('abcd'), '••••');
  assert.equal(maskApiKeyPreview('abcdefghijklmnop'), '••••mnop');
  assert.equal(maskApiKeyPreview('  abcdefghijklmnop  '), '••••mnop');
  assert.equal(maskApiKeyPreview('abcdefghijklmnop').includes('abcdef'), false);
});

test('renderFormattedStory does not mis-pair ** markers and keeps * inside bold literal', () => {
  const multi = renderFormattedStory('**a**b**c**');
  assert.match(multi, /<strong class="font-semibold text-slate-950 dark:text-white">a<\/strong>b<strong class="font-semibold text-slate-950 dark:text-white">c<\/strong>/);
  assert.equal(multi.includes('<em'), false);
  assert.equal(renderFormattedStory('**a**'), '<p><strong class="font-semibold text-slate-950 dark:text-white">a</strong></p>');
  assert.equal(renderFormattedStory('*b*'), '<p><em class="italic opacity-90">b</em></p>');
  // 含單一 * 的粗體不應被拆成斜體殘片，寧可原樣保留
  const starInside = renderFormattedStory('**a * b**');
  assert.equal(starInside.includes('<em'), false);
  assert.equal(starInside.includes('**a * b**'), true);
});
