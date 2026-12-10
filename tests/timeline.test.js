import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSnapshotRecord,
  applyRewindToIndex,
  applyUndoLastTurn,
  applyRestoreSnapshot,
  applyDeleteMessage,
  renameSnapshotRecord,
  compareSnapshotWithCurrent
} from '../js/timeline.js';
import {
  insertNewCharactersBelowProtagonist,
  applyCharacterStatusUpdates,
  AVATAR_PRESET_CATEGORIES
} from '../js/character-manager.js';

function makeSampleScript() {
  return {
    id: 'script-test',
    title: '測試劇本',
    currentScene: '第一章・雨夜',
    characters: [
      { id: 'c1', name: '林默', role: '主角', active: true },
      { id: 'c2', name: '蘇晚晴', role: '書記', active: true }
    ],
    messages: [
      { id: 'm1', role: 'ai', content: '開場劇情' },
      { id: 'm2', role: 'user', content: '我推開門' },
      { id: 'm3', role: 'ai', content: '門後站著一個人' },
      { id: 'm4', role: 'user', content: '我問他是誰' },
      { id: 'm5', role: 'ai', content: '他亮出了懷錶' }
    ],
    snapshots: []
  };
}

test('createSnapshotRecord deep-clones messages and caps snapshot history at 20', () => {
  const script = makeSampleScript();
  const snap = createSnapshotRecord(script, '測試存檔');
  script.messages.push({ id: 'm6', role: 'user', content: '後續修改' });
  assert.equal(snap.messages.length, 5);

  for (let i = 0; i < 25; i++) {
    createSnapshotRecord(script, `存檔 ${i}`);
  }
  assert.equal(script.snapshots.length, 20);
});

test('createSnapshotRecord records the act it belongs to', () => {
  const script = makeSampleScript();
  script.acts = [
    { id: 'act-1', title: '第一幕', messages: script.messages, snapshots: [] },
    { id: 'act-2', title: '第二幕', messages: [], snapshots: [] }
  ];
  script.activeActId = 'act-2';
  const snap = createSnapshotRecord(script, '第二幕存檔');
  assert.equal(snap.actId, 'act-2');
  assert.equal(snap.actTitle, '第二幕');
});

test('applyDeleteMessage backs up before deleting and removes only that message', () => {
  const script = makeSampleScript();
  const res = applyDeleteMessage(script, 'm3');
  assert.equal(res.ok, true);
  assert.equal(script.messages.length, 4);
  assert.equal(script.messages.some(m => m.id === 'm3'), false);
  assert.equal(script.snapshots.length, 1);
  assert.equal(script.snapshots[0].messages.length, 5);
  assert.match(script.snapshots[0].label, /刪除前自動備份/);
});

test('applyDeleteMessage returns ok:false for an unknown message id', () => {
  const script = makeSampleScript();
  const res = applyDeleteMessage(script, 'no-such-id');
  assert.equal(res.ok, false);
  assert.equal(script.messages.length, 5);
  assert.equal(script.snapshots.length, 0);
});

test('applyRewindToIndex backs up original branch and truncates cleanly', () => {
  const script = makeSampleScript();
  const res = applyRewindToIndex(script, 2);
  assert.equal(res.ok, true);
  assert.equal(res.droppedCount, 2);
  assert.equal(script.messages.length, 3);
  assert.equal(script.messages[2].id, 'm3');
  assert.equal(script.snapshots.length, 1);
  assert.equal(script.snapshots[0].messageCount, 5);
});

test('applyUndoLastTurn removes last AI + User pair and returns restored user input', () => {
  const script = makeSampleScript();
  const res = applyUndoLastTurn(script);
  assert.equal(res.ok, true);
  assert.equal(res.restoredInput, '我問他是誰');
  assert.equal(script.messages.length, 3);
  assert.equal(script.messages[2].id, 'm3');
});

test('applyRestoreSnapshot restores target branch and backs up current state', () => {
  const script = makeSampleScript();
  const snap = createSnapshotRecord(script, '分支 A');
  script.currentScene = '第二章・地下室';
  script.messages = [{ id: 'm1', role: 'ai', content: '開場劇情' }];

  const res = applyRestoreSnapshot(script, snap.id);
  assert.equal(res.ok, true);
  assert.equal(script.messages.length, 5);
  assert.equal(script.currentScene, '第一章・雨夜');
  assert.equal(script.snapshots.length, 2);
});

test('insertNewCharactersBelowProtagonist inserts new characters at index 1 and deduplicates', () => {
  const script = makeSampleScript();
  const added = insertNewCharactersBelowProtagonist(script, [
    { name: '林默', role: '重複主角' },
    { name: '夜鶯', avatar: '🦉', role: '情報販子' },
    { name: '霍克警長', avatar: '🎩', role: '警長' }
  ]);
  assert.equal(added.length, 2);
  assert.equal(script.characters[0].name, '林默');
  assert.equal(script.characters[1].name, '夜鶯');
  assert.equal(script.characters[2].name, '霍克警長');
  assert.equal(script.characters[3].name, '蘇晚晴');
});

test('applyCharacterStatusUpdates updates matching characters case-insensitively and respects statusLocked', () => {
  const script = {
    characters: [
      { id: 'c1', name: '林默', status: '冷靜', statusLocked: false, statusUpdated: true },
      { id: 'c2', name: '老馬修', status: '警戒中', statusLocked: true },
      { id: 'c3', name: 'Alex', status: '觀望', statusLocked: false }
    ]
  };

  const updated = applyCharacterStatusUpdates(script, [
    { name: '林默', status: '冷靜' }, // unchanged -> skipped and previous statusUpdated cleared
    { name: '老馬修', status: '驚慌失措' }, // locked -> skipped
    { name: 'alex', status: '神色緊繃、準備撤離' }, // case-insensitive match
    { name: '不存在的角色', status: '生氣' } // unknown -> skipped
  ]);

  assert.equal(updated.length, 1);
  assert.equal(updated[0].id, 'c3');
  assert.equal(script.characters[0].status, '冷靜');
  assert.equal(script.characters[0].statusUpdated, undefined);
  assert.equal(script.characters[1].status, '警戒中');
  assert.equal(script.characters[2].status, '神色緊繃、準備撤離');
  assert.equal(script.characters[2].statusUpdated, true);
});

test('AVATAR_PRESET_CATEGORIES provides 4 categories with 64 unique emojis', () => {
  assert.equal(AVATAR_PRESET_CATEGORIES.length, 4);
  const all = AVATAR_PRESET_CATEGORIES.flatMap(c => c.items);
  assert.equal(all.length, 64);
  assert.equal(new Set(all).size, 64);
});

test('createSnapshotRecord and applyRestoreSnapshot preserve and restore character statuses and clues', () => {
  const script = makeSampleScript();
  script.clues = ['線索甲（尚未取得）'];
  script.characters[1].status = '初始狀態';
  script.characters[1].outfit = '深灰風衣';
  const snap = createSnapshotRecord(script, '狀態備份');
  script.characters[1].status = '後來改變的狀態';
  script.characters[1].outfit = '沾滿泥濘的外套';
  script.clues = ['線索甲（已取得）', '新增線索乙'];

  const res = applyRestoreSnapshot(script, snap.id);
  assert.equal(res.ok, true);
  assert.equal(script.characters[1].status, '初始狀態');
  assert.equal(script.characters[1].outfit, '深灰風衣');
  assert.deepEqual(script.clues, ['線索甲（尚未取得）']);
});

test('applyCharacterStatusUpdates updates outfit independently or with status and respects statusLocked', () => {
  const script = {
    characters: [
      { id: 'c1', name: '蘇晚晴', status: '神色緊繃', outfit: '濕透風衣', statusLocked: false, outfitUpdated: true },
      { id: 'c2', name: '老馬修', status: '警戒中', outfit: '油布雨衣', statusLocked: true },
      { id: 'c3', name: '林默', status: '冷靜', outfit: '深灰馬甲', statusLocked: false }
    ]
  };

  const updated = applyCharacterStatusUpdates(script, [
    { name: '蘇晚晴', outfit: '乾燥羊毛披肩' }, // outfit-only update, status untouched
    { name: '老馬修', status: '驚慌', outfit: '破損雨衣' }, // locked -> skipped
    { name: '林默', status: '起身追查', outfit: '披上黑色大衣' } // both updated
  ]);

  assert.equal(updated.length, 2);
  assert.equal(script.characters[0].status, '神色緊繃');
  assert.equal(script.characters[0].statusUpdated, undefined);
  assert.equal(script.characters[0].outfit, '乾燥羊毛披肩');
  assert.equal(script.characters[0].outfitUpdated, true);
  assert.equal(script.characters[1].status, '警戒中');
  assert.equal(script.characters[1].outfit, '油布雨衣');
  assert.equal(script.characters[2].status, '起身追查');
  assert.equal(script.characters[2].statusUpdated, true);
  assert.equal(script.characters[2].outfit, '披上黑色大衣');
  assert.equal(script.characters[2].outfitUpdated, true);
});

test('renameSnapshotRecord updates label and compareSnapshotWithCurrent reports divergence point', () => {
  const script = makeSampleScript();
  const snap = createSnapshotRecord(script, '原存檔');
  assert.ok(renameSnapshotRecord(script, snap.id, '關鍵抉擇線：進入地下室'));
  assert.equal(script.snapshots[0].label, '關鍵抉擇線：進入地下室');

  script.messages = script.messages.slice(0, 3);
  script.messages.push({ id: 'm-alt', role: 'user', content: '改走暗門離開' });

  const diff = compareSnapshotWithCurrent(script, snap.id);
  assert.equal(diff.sharedCount, 3);
  assert.equal(diff.currentAhead, 1);
  assert.equal(diff.snapshotAhead, 2);
  assert.match(diff.currentLatestPreview, /改走暗門離開/);
});

test('saveEditedMessageAndGenerate updates edited message, backs up & truncates following turns, and triggers AI generation', async () => {
  const { appState, runtime } = await import('../js/state.js');
  const { setEngineHooks, saveEditedMessageAndGenerate } = await import('../js/story-engine.js');
  const { setTimelineHooks } = await import('../js/timeline.js');

  const origScripts = appState.scripts;
  const origActiveId = appState.activeScriptId;
  const origProvider = appState.aiConfig.provider;
  const origGenerating = runtime.isGenerating;

  try {
    appState.aiConfig.provider = 'mock';
    runtime.isGenerating = false;
    const script = {
      id: 's-edit-run',
      title: '編輯重推測試',
      genre: '奇幻',
      currentScene: '茶室',
      worldview: '測試',
      styleRules: '標準',
      storySummary: '',
      clues: [],
      characters: [{ id: 'c1', name: '主角', role: '主角', status: '平常', active: true }],
      acts: [{
        id: 'act-1',
        title: '第一幕',
        scene: '茶室',
        messages: [
          { id: 'm1', role: 'user', content: '舊的行動內容', timestamp: '12:00' },
          { id: 'm2', role: 'ai', content: '舊的AI回應', timestamp: '12:01' }
        ],
        snapshots: []
      }],
      activeActId: 'act-1',
      messages: [
        { id: 'm1', role: 'user', content: '舊的行動內容', timestamp: '12:00' },
        { id: 'm2', role: 'ai', content: '舊的AI回應', timestamp: '12:01' }
      ],
      snapshots: []
    };
    appState.scripts = [script];
    appState.activeScriptId = 's-edit-run';
    runtime.editingMessageId = 'm1';

    setTimelineHooks({ renderSnapshots: () => {}, showToast: () => {} });
    setEngineHooks({
      renderMessages: () => {},
      renderCharactersTab: () => {},
      renderPlotTab: () => {},
      renderSuggestions: () => {},
      showToast: () => {}
    });

    const ok = await saveEditedMessageAndGenerate('m1', '修改後的茶點閒聊內容');
    assert.equal(ok, true);
    assert.equal(runtime.editingMessageId, null);
    assert.equal(script.snapshots.length, 1);
    assert.match(script.snapshots[0].label, /編輯重推前備份/);
    assert.equal(script.messages[0].content, '修改後的茶點閒聊內容');
    assert.equal(script.messages.length, 2);
    assert.equal(script.messages[1].role, 'ai');
    assert.notEqual(script.messages[1].content, '舊的AI回應');
  } finally {
    appState.scripts = origScripts;
    appState.activeScriptId = origActiveId;
    appState.aiConfig.provider = origProvider;
    runtime.isGenerating = origGenerating;
  }
});

test('createSnapshotRecord caps auto-backups at 5 without evicting manual saves', () => {
  const script = makeSampleScript();
  const manual = createSnapshotRecord(script, '重要手動存檔');
  for (let i = 0; i < 8; i++) {
    createSnapshotRecord(script, `回朔前自動備份（原 ${5 + i} 則）`, { auto: true });
  }
  const autos = script.snapshots.filter(s => s.isAuto);
  assert.equal(autos.length, 5);
  assert.equal(script.snapshots.some(s => s.id === manual.id), true);
  assert.equal(script.snapshots.length, 6);
});

test('renameSnapshotRecord promotes an auto-backup to a manual save by clearing isAuto', () => {
  const script = makeSampleScript();
  const autoSnap = createSnapshotRecord(script, '回朔前自動備份（原 5 則）', { auto: true });
  assert.equal(autoSnap.isAuto, true);
  assert.ok(renameSnapshotRecord(script, autoSnap.id, '保留分支：雨夜對話'));
  assert.equal(autoSnap.isAuto, undefined);
});

test('createSnapshotRecord slims heavy message fields and transient character highlight flags', () => {
  const script = makeSampleScript();
  script.messages[2].thinking = '超長思考過程'.repeat(500);
  script.messages[2].suggestions = ['選項A', '選項B', '選項C'];
  script.messages[2].directorIdeas = ['靈感1', '靈感2', '靈感3'];
  script.messages[2].errorDetail = '冗長除錯資訊';
  script.messages[2].usage = { inputTokens: 1000, outputTokens: 500 };
  script.messages[2].usedModel = 'gemini-3.8-flash';
  script.characters[1].isNew = true;
  script.characters[1].statusUpdated = true;

  const snap = createSnapshotRecord(script, '瘦身測試');
  const m = snap.messages[2];
  assert.equal(m.content, '門後站著一個人');
  assert.equal(m.usedModel, 'gemini-3.8-flash');
  assert.equal(m.thinking, undefined);
  assert.equal(m.suggestions, undefined);
  assert.equal(m.directorIdeas, undefined);
  assert.equal(m.errorDetail, undefined);
  assert.equal(m.usage, undefined);
  assert.equal(snap.characters[1].isNew, undefined);
  assert.equal(snap.characters[1].statusUpdated, undefined);
});
