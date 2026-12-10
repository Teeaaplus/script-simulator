import test from 'node:test';
import assert from 'node:assert/strict';

import {
  appState,
  ensureScriptActs,
  switchAct,
  syncActiveActFromScript
} from '../js/state.js';
import {
  setTimelineHooks,
  createSnapshotRecord,
  restoreSnapshot,
  deleteMessage,
  searchMessagesAcrossActs
} from '../js/timeline.js';
import {
  parseRetryAfterMs,
  fetchWithRateLimitRetry
} from '../js/providers/stream-utils.js';
import { normalizeClaudeMessages } from '../js/providers/claude.js';
import {
  computeUtf8ByteSize,
  sanitizeRawStorageForExport
} from '../js/storage.js';
import {
  buildSystemPrompt,
  buildRefreshSuggestionsPrompt,
  parseAiOutput
} from '../js/prompt-builder.js';
import { applyCharacterStatusUpdates, clearCharacterTransientHighlights } from '../js/character-manager.js';
import { getModelTokenSpec, formatTokenCap, estimateNewActSummaryMetrics } from '../js/story-engine.js';

function makeMultiActScript() {
  const s = {
    id: 's_v3_test',
    title: '測試劇本',
    genre: '懸疑',
    currentScene: '一樓大廳',
    sceneLayout: '大廳左側壁爐、正面大門、二樓迴廊',
    worldview: '暴風雪山莊',
    styleRules: '第三人稱',
    storySummary: '',
    clues: [],
    characters: [
      { id: 'c1', name: '林墨', role: '偵探', location: '壁爐旁', status: '觀察中', active: true },
      { id: 'c2', name: '蘇晴', role: '管家', location: '正面大門', relationship: '表面合作、暗中提防', status: '戒備', active: true }
    ],
    acts: [
      {
        id: 'act_1',
        title: '第一幕',
        scene: '一樓大廳',
        sceneLayout: '大廳左側壁爐、正面大門、二樓迴廊',
        messages: [
          { id: 'm1', role: 'user', content: '我走近壁爐檢查灰燼。', timestamp: '10:00' },
          { id: 'm2', role: 'ai', content: '壁爐裡藏著半張燒焦的密信。', timestamp: '10:01' }
        ]
      },
      {
        id: 'act_2',
        title: '第二幕',
        scene: '二樓書房',
        sceneLayout: '書桌靠窗、右側暗門通往閣樓',
        messages: [
          { id: 'm3', role: 'user', content: '我推開書房暗門。', timestamp: '10:10' },
          { id: 'm4', role: 'ai', content: '閣樓裡傳來微弱的腳步聲，與第一幕的密信線索吻合。', timestamp: '10:11' },
          { id: 'm5', role: 'ai', content: '錯誤訊息不應被搜尋到 密信', isError: true, timestamp: '10:12' }
        ]
      }
    ],
    activeActId: 'act_1',
    messages: [],
    snapshots: []
  };
  ensureScriptActs(s);
  switchAct(s, 'act_1');
  return s;
}

test('P1-2: createSnapshotRecord stores actId/actTitle and cross-act restore asks confirmation', () => {
  const prevScripts = appState.scripts;
  const prevActive = appState.activeScriptId;
  const s = makeMultiActScript();
  appState.scripts = [s];
  appState.activeScriptId = s.id;

  try {
    const snap = createSnapshotRecord(s, '第一幕存檔');
    assert.equal(snap.actId, 'act_1');
    assert.equal(snap.actTitle, '第一幕');

    switchAct(s, 'act_2');
    if (!s.snapshots.some(x => x.id === snap.id)) s.snapshots.unshift(snap);
    let confirmTitle = '';
    let confirmMsg = '';
    let executedAction = null;
    setTimelineHooks({
      openConfirm: (title, msg, onConfirm) => {
        confirmTitle = title;
        confirmMsg = msg;
        executedAction = onConfirm;
      },
      abortActiveGeneration: () => {},
      renderAll: () => {},
      renderMessages: () => {},
      renderSnapshots: () => {},
      showToast: () => {}
    });

    restoreSnapshot(snap.id);
    assert.match(confirmTitle, /跨幕/);
    assert.match(confirmMsg, /第一幕/);
    assert.equal(s.messages[0].id, 'm3');

    executedAction();
    assert.equal(s.messages[0].id, 'm1');
    assert.ok(s.snapshots.length >= 2);
  } finally {
    appState.scripts = prevScripts;
    appState.activeScriptId = prevActive;
  }
});

test('P1-3: deleteMessage creates an automatic backup snapshot before deleting', () => {
  const prevScripts = appState.scripts;
  const prevActive = appState.activeScriptId;
  const s = makeMultiActScript();
  appState.scripts = [s];
  appState.activeScriptId = s.id;

  try {
    setTimelineHooks({
      renderMessages: () => {},
      renderSnapshots: () => {},
      showToast: () => {}
    });
    assert.equal(s.snapshots.length, 0);
    deleteMessage('m2');
    assert.equal(s.messages.length, 1);
    assert.equal(s.snapshots.length, 1);
    assert.match(s.snapshots[0].label, /刪除前自動備份/);
    assert.equal(s.snapshots[0].messageCount, 2);
  } finally {
    appState.scripts = prevScripts;
    appState.activeScriptId = prevActive;
  }
});

test('P1-4: parseRetryAfterMs handles seconds, HTTP dates, and bounds', () => {
  assert.equal(parseRetryAfterMs('2', 1500), 2000);
  assert.equal(parseRetryAfterMs('999', 1500), 15000);
  assert.equal(parseRetryAfterMs('', 1500), 1500);
  const futureDate = new Date(Date.now() + 3000).toUTCString();
  const ms = parseRetryAfterMs(futureDate, 1500);
  assert.ok(ms >= 500 && ms <= 15000);
});

test('P1-4: fetchWithRateLimitRetry retries on 429/503 and returns success', async () => {
  let calls = 0;
  const res = await fetchWithRateLimitRetry(async () => {
    calls++;
    if (calls === 1) {
      return new Response('rate limited', { status: 429, headers: { 'Retry-After': '0' } });
    }
    return new Response('ok', { status: 200 });
  }, { maxRetries: 2, baseDelayMs: 1 });
  assert.equal(res.status, 200);
  assert.equal(calls, 2);
});

test('P1-5: sanitizeRawStorageForExport strips secrets from valid JSON and redacts broken JSON', () => {
  const rawValid = JSON.stringify({
    aiConfig: {
      provider: 'gemini',
      apiKey: 'AIzaSySecretKey123456789012345',
      apiKeys: { gemini: 'AIzaSySecretKey123456789012345', openai: 'sk-proj-abc1234567890123' },
      apiKeysByBaseUrl: { 'https://api.groq.com/openai/v1': 'gsk_secret9876543210123' }
    },
    cloudSync: { token: 'ghp_1234567890abcdef1234567890abcdef1234' },
    scripts: [{ id: 's1', title: '劇本一' }]
  });
  const resValid = sanitizeRawStorageForExport(rawValid);
  assert.equal(resValid.sanitized, true);
  assert.doesNotMatch(resValid.text, /AIzaSySecretKey|sk-proj-abc|gsk_secret|ghp_123456/);
  assert.match(resValid.text, /劇本一/);

  const rawBroken = '{"aiConfig":{"apiKey":"sk-secretkeyvalue12345","token":"ghp_abcdef1234567890"},"scripts":[';
  const resBroken = sanitizeRawStorageForExport(rawBroken);
  assert.equal(resBroken.sanitized, false);
  assert.doesNotMatch(resBroken.text, /sk-secretkeyvalue12345|ghp_abcdef1234567890/);
  assert.match(resBroken.text, /\[REDACTED\]/);
});

test('P2-6: normalizeClaudeMessages preserves leading AI opening instead of dropping it', () => {
  const normalized = normalizeClaudeMessages([
    { role: 'ai', content: '開場白：暴風雪封鎖了山莊。' },
    { role: 'user', content: '我檢查大門。' }
  ]);
  assert.equal(normalized[0].role, 'user');
  assert.ok(normalized.some(m => m.role === 'assistant' && m.content.includes('暴風雪封鎖了山莊')));
  assert.equal(normalized[normalized.length - 1].role, 'user');
});

test('P2-8: computeUtf8ByteSize accurately measures UTF-8 bytes for ASCII and CJK', () => {
  assert.equal(computeUtf8ByteSize('abc'), 3);
  assert.equal(computeUtf8ByteSize('劇本'), 6);
  assert.equal(computeUtf8ByteSize(''), 0);
});

test('#4: buildSystemPrompt omits removed sceneLayout section while switchAct still works', () => {
  const s = makeMultiActScript();
  const prompt1 = buildSystemPrompt(s);
  assert.doesNotMatch(prompt1, /【本幕空間格局】/);

  syncActiveActFromScript(s);
  switchAct(s, 'act_2');
  assert.equal(s.activeActId, 'act_2');
  switchAct(s, 'act_1');
  assert.equal(s.activeActId, 'act_1');
});

test('character rename aliases inject 曾用名 into prompt and match offstage active: true updates', () => {
  const s = makeMultiActScript();
  s.characters[1].name = '小晴';
  s.characters[1].aliases = ['蘇晴'];
  s.characters[1].active = false;

  const prompt = buildSystemPrompt(s);
  assert.match(prompt, /曾用名：蘇晴/);
  assert.match(prompt, /務必在 <character_updates> 回報 active: true/);

  const applied = applyCharacterStatusUpdates(s, [{ name: '蘇晴', active: true, status: '推門進入書房' }]);
  assert.equal(applied.length, 1);
  assert.equal(s.characters[1].active, true);
  assert.equal(s.characters[1].status, '推門進入書房');
});

test('#5: character relationship is injected in prompt, parsed from AI output, and applied', () => {
  const s = makeMultiActScript();
  const prompt = buildSystemPrompt(s);
  assert.match(prompt, /與主角關係：表面合作、暗中提防/);

  const parsed = parseAiOutput('<thinking>ok</thinking>正文<character_updates>[{"name":"蘇晴","relationship":"開始產生信任"}]</character_updates>');
  assert.equal(parsed.characterUpdates.length, 1);
  assert.equal(parsed.characterUpdates[0].relationship, '開始產生信任');

  const applied = applyCharacterStatusUpdates(s, parsed.characterUpdates);
  assert.equal(applied.length, 1);
  assert.equal(s.characters[1].relationship, '開始產生信任');
  assert.equal(s.characters[1].relationshipUpdated, true);
});

test('#7: searchMessagesAcrossActs finds matches across acts and skips error messages', () => {
  const s = makeMultiActScript();
  const hits = searchMessagesAcrossActs(s, '密信');
  assert.equal(hits.length, 2);
  assert.equal(hits[0].actId, 'act_1');
  assert.equal(hits[0].msgId, 'm2');
  assert.equal(hits[1].actId, 'act_2');
  assert.equal(hits[1].msgId, 'm4');
});

test('unified per-character template applies structured persona anchors to every active character and refresh prompt', () => {
  const s = makeMultiActScript();
  s.characters[0].traits = '宅、懶惰、吐槽役';
  s.characters[0].motivation = '只想趕快回家睡覺';
  s.characters[1].traits = '表面客氣、眼神銳利';
  const prompt = buildSystemPrompt(s);
  assert.match(prompt, /### 林墨【主角／玩家】（偵探）/);
  assert.match(prompt, /- 核心人設：性格：宅、懶惰、吐槽役 \| 動機：只想趕快回家睡覺/);
  assert.match(prompt, /### 蘇晴（管家）/);
  assert.match(prompt, /- 核心人設：性格：表面客氣、眼神銳利 \| 與主角關係：表面合作、暗中提防/);
  assert.match(prompt, /核心人設（性格、關係、動機）/);

  const refreshPrompt = buildRefreshSuggestionsPrompt(s, 'action');
  assert.match(refreshPrompt, /林墨【主角／玩家】/);
  assert.match(refreshPrompt, /緊扣主角的性格特徵與說話風格/);
});

test('backlog #1: clearCharacterTransientHighlights clears stale isNew and *Updated flags cleanly', () => {
  const s = makeMultiActScript();
  s.characters[1].isNew = true;
  s.characters[1].locationUpdated = true;
  s.characters[1].statusUpdated = true;
  s.characters[1].outfitUpdated = true;
  s.characters[1].relationshipUpdated = true;

  assert.equal(clearCharacterTransientHighlights(s), true);
  assert.equal(s.characters[1].isNew, undefined);
  assert.equal(s.characters[1].locationUpdated, undefined);
  assert.equal(s.characters[1].statusUpdated, undefined);
  assert.equal(s.characters[1].outfitUpdated, undefined);
  assert.equal(s.characters[1].relationshipUpdated, undefined);
  assert.equal(clearCharacterTransientHighlights(s), false);
});

test('backlog #2: buildSystemPrompt enforces real character naming, moves titles to role, and skips nameless extras', () => {
  const s = makeMultiActScript();
  const prompt = buildSystemPrompt(s);
  assert.match(prompt, /符合當前世界觀的正式姓名/);
  assert.match(prompt, /嚴禁使用頭銜、稱謂或職業/);
  assert.match(prompt, /頭銜與職業一律寫在此欄/);
  assert.match(prompt, /無名過場龍套切勿收錄/);
});

test('backlog #3: getModelTokenSpec & estimateNewActSummaryMetrics expose concrete token limits and usage percentage', () => {
  assert.equal(formatTokenCap(1000000), '1M tok');
  assert.equal(formatTokenCap(200000), '200K tok');
  assert.equal(formatTokenCap(131072), '128K tok');
  assert.equal(formatTokenCap(null), '上限未知');

  const gemSpec = getModelTokenSpec('gemini', 'gemini-3.5-flash-lite');
  assert.equal(gemSpec.contextTokens, 1000000);
  const groqSpec = getModelTokenSpec('openai', 'openai/gpt-oss-120b', 'https://api.groq.com/openai/v1');
  assert.equal(groqSpec.contextTokens, 131072);
  assert.equal(groqSpec.freeTpmLimit, 8000);
  const unknownSpec = getModelTokenSpec('openai', 'my-custom-local-model', 'https://custom.example.com/v1');
  assert.equal(unknownSpec.contextTokens, null);

  const s = makeMultiActScript();
  const metrics = estimateNewActSummaryMetrics(s, 60, { provider: 'gemini', model: 'gemini-3.5-flash-lite' });
  assert.equal(metrics.modelContextTokens, 1000000);
  assert.equal(metrics.modelContextLabel, '1M tok');
  assert.equal(typeof metrics.modelUsagePct, 'number');
  assert.match(metrics.currentModelNote, /1M tok/);
});
