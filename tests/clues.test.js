import test from 'node:test';
import assert from 'node:assert/strict';
import { appState, DEFAULT_SCRIPTS } from '../js/state.js';
import {
  buildSystemPrompt,
  parseAiOutput,
  applyClueUpdates,
  parseOrganizedCluesJson,
  previewClueOrganization
} from '../js/prompt-builder.js';
import { setEngineHooks, handleOrganizeClues } from '../js/story-engine.js';

test('buildSystemPrompt includes role division and high-count clue pressure hint', () => {
  const prev = appState.aiConfig.autoUpdateClues;
  try {
    appState.aiConfig.autoUpdateClues = true;
    const script = structuredClone(DEFAULT_SCRIPTS[0]);
    const promptNormal = buildSystemPrompt(script);
    assert.match(promptNormal, /線索與前情提要分工/);
    assert.match(promptNormal, /"remove"/);
    assert.match(promptNormal, /非持續生效的核心變數請勿隨意 add/);

    script.clues = Array.from({ length: 10 }, (_, i) => `線索${i + 1}`);
    const promptHigh = buildSystemPrompt(script);
    assert.match(promptHigh, /目前已有 10 條線索，請優先 update 或 remove 已結案條目/);
  } finally {
    appState.aiConfig.autoUpdateClues = prev;
  }
});

test('parseAiOutput parses clue_updates remove in object and array forms while preserving backwards compat', () => {
  const sampleScript = structuredClone(DEFAULT_SCRIPTS[0]);

  const noRemove = parseAiOutput('文字。<clue_updates>{"add":["新物件"]}</clue_updates>', '', sampleScript);
  assert.deepEqual(noRemove.clueUpdates, { add: ['新物件'], update: [] });

  const objForm = parseAiOutput(
    '門已解鎖。<clue_updates>{"add":["密室暗門位置"],"update":[{"from":"銀質鑰匙（未取得）","to":"銀質鑰匙（已使用）"}],"remove":["生鏽鐵鑰匙"],"resolved":["舊警衛交班時間"]}</clue_updates>',
    '',
    sampleScript
  );
  assert.deepEqual(objForm.clueUpdates, {
    add: ['密室暗門位置'],
    update: [{ from: '銀質鑰匙（未取得）', to: '銀質鑰匙（已使用）' }],
    remove: ['生鏽鐵鑰匙', '舊警衛交班時間']
  });

  const arrForm = parseAiOutput(
    '文字。<clue_updates>[{"remove":"1"},{"action":"remove","from":"舊線索B"},{"delete":"舊線索C"}]</clue_updates>',
    '',
    sampleScript
  );
  assert.deepEqual(arrForm.clueUpdates, {
    add: [],
    update: [],
    remove: ['1', '舊線索B', '舊線索C']
  });
});

test('applyClueUpdates handles update -> multi-remove without index drift -> add', () => {
  const script = {
    clues: [
      'A：生鏽鐵鑰匙（已用過）',
      'B：黑衣人留在碼頭的密信',
      'C：警長承諾保留一晚時間',
      'D：舊的街區巡邏表（已過時）'
    ]
  };

  const res = applyClueUpdates(script, {
    update: [{ from: '黑衣人留在碼頭的密信', to: 'B：密信已破譯（指向鐘樓地下室）' }],
    remove: ['1', '舊的街區巡邏表', '不存在的條目'],
    add: ['E：鐘樓地下室暗門密碼', 'B：密信已破譯（指向鐘樓地下室）']
  });

  assert.equal(res.updated.length, 1);
  assert.equal(res.removed.length, 2);
  assert.equal(res.added.length, 1);
  assert.deepEqual(script.clues, [
    'B：密信已破譯（指向鐘樓地下室）',
    'C：警長承諾保留一晚時間',
    'E：鐘樓地下室暗門密碼'
  ]);
});

test('parseOrganizedCluesJson & previewClueOrganization parse fenced JSON and compute accurate diffs', () => {
  const current = ['舊線索A', '舊線索B（已結案）', '核心鑰匙', '核心鑰匙'];
  const organized = parseOrganizedCluesJson(`\`\`\`json
  {"keep":["核心鑰匙","核心密函（合併）"],"removed":[{"text":"舊線索B（已結案）","reason":"已寫入前情提要"}]}
  \`\`\``);
  assert.deepEqual(organized.keep, ['核心鑰匙', '核心密函（合併）']);

  const preview = previewClueOrganization(current, organized);
  assert.equal(preview.changed, true);
  assert.equal(preview.removedItems.length, 2);
  assert.equal(preview.removedItems[0].text, '舊線索A');
  assert.equal(preview.removedItems[1].reason, '已寫入前情提要');
});

test('handleOrganizeClues previews and applies AI-pruned clues on confirmation', async () => {
  const origFetch = globalThis.fetch;
  const prevConfig = structuredClone(appState.aiConfig);
  const prevScripts = appState.scripts;
  const prevActiveId = appState.activeScriptId;

  const script = structuredClone(DEFAULT_SCRIPTS[0]);
  script.clues = [
    '生鏽鑰匙（已開鎖消耗）',
    '密函：約定午夜於鐘樓見面',
    '主角昨晚跟特使談判的過程（已在前情提要）',
    '希爾薇婭交給主角的家族徽章'
  ];

  let confirmPromptText = '';
  let renderCalled = 0;
  let toastMsg = '';
  setEngineHooks({
    openConfirm: (_title, msg, onOk) => {
      confirmPromptText = msg;
      onOk();
    },
    renderPlotTab: () => { renderCalled++; },
    showToast: (m) => { toastMsg = m; }
  });

  globalThis.fetch = async () => new Response(
    JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            keep: ['密函：約定午夜於鐘樓見面', '希爾薇婭交給主角的家族徽章'],
            removed: [
              { text: '生鏽鑰匙（已開鎖消耗）', reason: '道具已消耗' },
              { text: '主角昨晚跟特使談判的過程（已在前情提要）', reason: '前情提要已記' }
            ]
          })
        }
      }]
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );

  try {
    appState.scripts = [script];
    appState.activeScriptId = script.id;
    appState.aiConfig.provider = 'openai';
    appState.aiConfig.baseUrl = 'https://api.openai.com/v1';
    appState.aiConfig.apiKeysByBaseUrl['https://api.openai.com/v1'] = 'sk-test-clues';

    const ok = await handleOrganizeClues();
    assert.equal(ok, true);
    assert.match(confirmPromptText, /4 條 → 2 條/);
    assert.match(confirmPromptText, /道具已消耗/);
    assert.deepEqual(script.clues, [
      '密函：約定午夜於鐘樓見面',
      '希爾薇婭交給主角的家族徽章'
    ]);
    assert.equal(renderCalled, 1);
    assert.match(toastMsg, /剩餘 2 條核心變數/);
  } finally {
    globalThis.fetch = origFetch;
    appState.aiConfig = prevConfig;
    appState.scripts = prevScripts;
    appState.activeScriptId = prevActiveId;
  }
});
