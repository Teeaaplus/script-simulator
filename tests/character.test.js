import test from 'node:test';
import assert from 'node:assert/strict';
import { appState, DEFAULT_SCRIPTS } from '../js/state.js';
import {
  reorderCharacters,
  parseCharacterSyncJson,
  applyCharacterStateSync,
  applyCharacterStatusUpdates,
  insertNewCharactersBelowProtagonist
} from '../js/character-manager.js';
import { setEngineHooks, handleSyncSingleCharacterStatus } from '../js/story-engine.js';

function makeCharsScript() {
  return {
    id: 's-char',
    title: '角色測試',
    characters: [
      {
        id: 'c1',
        name: '林默',
        role: '偵探',
        status: '冷靜思索',
        motivation: '追查失蹤案',
        active: true
      },
      {
        id: 'c2',
        name: '蘇晚晴',
        role: '書記',
        status: '神色緊繃',
        motivation: '尋找兄長',
        active: true
      },
      {
        id: 'c3',
        name: '霍克警長',
        role: '警長',
        status: '巡邏中',
        motivation: '限期破案',
        active: false
      }
    ]
  };
}

test('reorderCharacters swaps positions, promotes to protagonist index 0, and rejects invalid indices', () => {
  const script = makeCharsScript();

  assert.equal(reorderCharacters(script, 0, 2), true);
  assert.deepEqual(script.characters.map(c => c.name), ['蘇晚晴', '霍克警長', '林默']);

  // Promote index 1 to protagonist (index 0)
  assert.equal(reorderCharacters(script, 1, 0), true);
  assert.deepEqual(script.characters.map(c => c.name), ['霍克警長', '蘇晚晴', '林默']);

  // Invalid indices leave array untouched
  assert.equal(reorderCharacters(script, -1, 1), false);
  assert.equal(reorderCharacters(script, 0, 99), false);
  assert.equal(reorderCharacters(script, 1, 1), false);
  assert.equal(reorderCharacters(script, 0.5, 1), false);
  assert.deepEqual(script.characters.map(c => c.name), ['霍克警長', '蘇晚晴', '林默']);
});

test('applyCharacterStateSync updates status/active/motivationNote safely, ignores unknown names, and preserves omitted fields', () => {
  const script = makeCharsScript();
  const rawAi = `\`\`\`json
[
  { "name": " 蘇晚晴 ", "status": "鬆了一口氣", "active": true, "motivationNote": "決定暫時信任林默" },
  { "name": "霍克警長", "active": true },
  { "name": "幽靈路人", "status": "不存在", "active": true }
]
\`\`\``;

  const updates = parseCharacterSyncJson(rawAi);
  const changes = applyCharacterStateSync(script, updates);

  assert.equal(changes.length, 2);
  assert.equal(script.characters.length, 3);

  // 林默 was not mentioned -> completely untouched
  assert.equal(script.characters[0].status, '冷靜思索');
  assert.equal(script.characters[0].motivation, '追查失蹤案');

  // 蘇晚晴 updated status and appended motivationNote
  assert.equal(script.characters[1].status, '鬆了一口氣');
  assert.equal(script.characters[1].statusUpdated, true);
  assert.equal(script.characters[1].active, true);
  assert.match(script.characters[1].motivation, /尋找兄長/);
  assert.match(script.characters[1].motivation, /決定暫時信任林默/);

  // 霍克警長 updated active only, status preserved
  assert.equal(script.characters[2].active, true);
  assert.equal(script.characters[2].status, '巡邏中');
});

test('applyCharacterStatusUpdates matches parenthetical names, syncs active presence even when statusLocked, and prevents duplicate insert', () => {
  const script = {
    characters: [
      { id: 'c1', name: '主角', role: '主角', status: '清醒', outfit: '黑衣', active: true, statusLocked: false },
      { id: 'c2', name: '法蘭西絲卡（夜之女王）', role: '女王', status: '審視眾人', outfit: '黑紗禮服', active: true, statusLocked: true },
      { id: 'c3', name: '希爾薇婭', role: '魔女', status: '在外候命', outfit: '紫袍', active: false, statusLocked: false }
    ]
  };

  // AI refers to 法蘭西絲卡 without parenthetical suffix and leaves statusLocked character's status/outfit untouched while updating active
  const updated = applyCharacterStatusUpdates(script, [
    { name: '法蘭西絲卡', active: false, status: '不應被覆蓋', outfit: '不應換裝' },
    { name: '希爾薇婭', active: 'true', status: '推門入內' }
  ]);

  assert.equal(updated.length, 2);
  const byId = (id) => script.characters.find(c => c.id === id);
  // Active character 希爾薇婭 (c3) auto-moves above offstage 法蘭西絲卡 (c2)
  assert.deepEqual(script.characters.map(c => c.id), ['c1', 'c3', 'c2']);
  assert.equal(byId('c2').active, false);
  assert.equal(byId('c2').status, '審視眾人');
  assert.equal(byId('c2').outfit, '黑紗禮服');
  assert.equal(byId('c3').active, true);
  assert.equal(byId('c3').status, '推門入內');

  // applyCharacterStateSync also matches parenthetical names and respects respectLock
  const synced = applyCharacterStateSync(script, [
    { name: '法蘭西絲卡', active: true, status: '鎖定狀態不可改' }
  ], { respectLock: true });
  assert.equal(synced.length, 1);
  assert.equal(byId('c2').active, true);
  assert.equal(byId('c2').status, '審視眾人');

  // Prevents inserting duplicate character when base name already exists with parenthetical suffix
  const added = insertNewCharactersBelowProtagonist(script, [
    { name: '法蘭西絲卡', role: '重複體' },
    { name: '新角色艾琳', role: '侍女' }
  ]);
  assert.equal(added.length, 1);
  assert.equal(added[0].name, '新角色艾琳');
});

test('parseCharacterSyncJson handles single object and applyCharacterStateSync updates outfit/status/active for that character only', () => {
  const script = {
    characters: [
      { id: 'c1', name: '主角', status: '警戒中', outfit: '黑風衣', active: true },
      { id: 'c2', name: '希爾薇婭', status: '剛起床', outfit: '睡袍', active: false }
    ]
  };
  const rawSingle = `\`\`\`json
{"name":"希爾薇婭","status":"慵懶地靠在沙發上","outfit":"半透明銀白色絲綢長袍","active":true}
\`\`\``;
  const parsed = parseCharacterSyncJson(rawSingle);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].name, '希爾薇婭');

  const changes = applyCharacterStateSync(script, parsed);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].outfitChanged, true);
  assert.equal(changes[0].statusChanged, true);
  assert.equal(changes[0].activeChanged, true);

  assert.equal(script.characters[1].status, '慵懶地靠在沙發上');
  assert.equal(script.characters[1].statusUpdated, true);
  assert.equal(script.characters[1].outfit, '半透明銀白色絲綢長袍');
  assert.equal(script.characters[1].outfitUpdated, true);
  assert.equal(script.characters[1].active, true);

  // Other character remains untouched
  assert.equal(script.characters[0].status, '警戒中');
  assert.equal(script.characters[0].outfit, '黑風衣');
  assert.equal(script.characters[0].active, true);
});

test('applyCharacterStateSync supports includeProfile fields and preserves empty strings', () => {
  const script = {
    characters: [
      {
        id: 'c2',
        name: '希爾薇婭',
        role: '魔女',
        appearance: '',
        physique: '纖細修長',
        outfit: '紫袍',
        status: '冷靜觀察',
        traits: '外冷內熱',
        motivation: '守護永夜之塔秘密',
        active: true
      }
    ]
  };

  // Without includeProfile -> profile fields are ignored
  applyCharacterStateSync(script, [
    { name: '希爾薇婭', role: '不應更新', appearance: '不應更新', status: '微微笑著' }
  ]);
  assert.equal(script.characters[0].role, '魔女');
  assert.equal(script.characters[0].appearance, '');
  assert.equal(script.characters[0].status, '微微笑著');

  // With includeProfile: true -> updates non-empty profile fields & integrates motivation, preserves empty physique
  const changes = applyCharacterStateSync(script, [
    {
      name: '希爾薇婭',
      role: '永夜之塔守護者（暗中庇護主角）',
      appearance: '銀白長髮、左眼角有淚痣',
      physique: '',
      outfit: '暗紫色貼身禮服',
      status: '',
      traits: '外冷內熱、在主角面前格外溫柔依戀',
      motivation: '守護永夜之塔秘密並暗中保護主角免受議會追查'
    }
  ], { includeProfile: true });

  assert.equal(changes.length, 1);
  assert.equal(changes[0].roleChanged, true);
  assert.equal(changes[0].appearanceChanged, true);
  assert.equal(changes[0].physiqueChanged, false);
  assert.equal(changes[0].outfitChanged, true);
  assert.equal(changes[0].traitsChanged, true);
  assert.equal(changes[0].motivationChanged, true);

  assert.equal(script.characters[0].role, '永夜之塔守護者（暗中庇護主角）');
  assert.equal(script.characters[0].appearance, '銀白長髮、左眼角有淚痣');
  assert.equal(script.characters[0].physique, '纖細修長');
  assert.equal(script.characters[0].outfit, '暗紫色貼身禮服');
  assert.equal(script.characters[0].status, '微微笑著');
  assert.equal(script.characters[0].traits, '外冷內熱、在主角面前格外溫柔依戀');
  assert.equal(script.characters[0].motivation, '守護永夜之塔秘密並暗中保護主角免受議會追查');
});

test('handleSyncSingleCharacterStatus collects cross-act mentions, summary, clues, >220 chars, and updates dossier', async () => {
  const origFetch = globalThis.fetch;
  const prevConfig = structuredClone(appState.aiConfig);
  const prevScripts = appState.scripts;
  const prevActiveId = appState.activeScriptId;

  const longPrefix = '開場環境描寫與氣氛鋪陳。'.repeat(22); // > 240 chars before target character details
  const script = structuredClone(DEFAULT_SCRIPTS[0]);
  script.summaryPages = [
    { id: 'sum-1', title: '第 1 頁', content: '議會特使突襲時，希爾薇婭在書桌下庇護了主角。', enabled: true }
  ];
  script.activeSummaryPageId = 'sum-1';
  script.storySummary = script.summaryPages[0].content;
  script.clues = ['希爾薇婭交給主角的銀色塔鑰'];
  script.characters = [
    { id: 'c1', name: '主角', role: '旅人', status: '觀察中', active: true },
    {
      id: 'c2',
      name: '希爾薇婭',
      role: '神秘女主人',
      appearance: '',
      physique: '',
      outfit: '居家睡袍',
      status: '神色莫測',
      traits: '',
      motivation: '試探主角來歷',
      active: true
    }
  ];
  script.acts = [
    {
      id: 'act-1',
      title: '第一幕',
      scene: '永夜之塔書房',
      messages: [
        {
          id: 'm1',
          role: 'ai',
          content: `${longPrefix}此時希爾薇婭換上了銀線刺繡的暗紅晚禮服，右肩留下一道淺淺傷痕。`
        }
      ],
      snapshots: []
    },
    {
      id: 'act-2',
      title: '第二幕',
      scene: '鐘樓頂層',
      messages: [
        { id: 'm2', role: 'user', content: '我望向窗外夜色，思索下一步行動。' }
      ],
      snapshots: []
    }
  ];
  script.activeActId = 'act-2';
  script.messages = script.acts[1].messages;

  let capturedPrompt = '';
  let confirmPreview = '';
  let renderCount = 0;
  setEngineHooks({
    openConfirm: (_title, msg, onOk) => {
      confirmPreview = msg;
      onOk();
    },
    renderCharactersTab: () => { renderCount++; },
    showToast: () => {}
  });

  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    capturedPrompt = body.messages[0].content;
    return new Response(
      JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              name: '希爾薇婭',
              role: '永夜之塔主宰（主角秘密盟友）',
              appearance: '右肩帶有淺淺傷痕',
              physique: '',
              outfit: '銀線刺繡暗紅晚禮服',
              status: '暫留書房掩護主角行動',
              traits: '冷靜果斷、暗中護短',
              motivation: '保護主角避開議會耳目並共探塔頂秘密',
              active: false
            })
          }
        }]
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    appState.scripts = [script];
    appState.activeScriptId = script.id;
    appState.aiConfig.provider = 'openai';
    appState.aiConfig.baseUrl = 'https://api.openai.com/v1';
    appState.aiConfig.apiKeysByBaseUrl['https://api.openai.com/v1'] = 'sk-test-char-dossier';

    await handleSyncSingleCharacterStatus('c2', null);

    // Verify prompt got summary, clues, cross-act mention from act-1, and details past 220 chars
    assert.match(capturedPrompt, /議會特使突襲時，希爾薇婭在書桌下庇護了主角/);
    assert.match(capturedPrompt, /希爾薇婭交給主角的銀色塔鑰/);
    assert.match(capturedPrompt, /第一幕·GM/);
    assert.match(capturedPrompt, /銀線刺繡的暗紅晚禮服，右肩留下一道淺淺傷痕/);

    // Verify preview & applied dossier fields
    assert.match(confirmPreview, /身分：「神秘女主人」→「永夜之塔主宰（主角秘密盟友）」/);
    assert.match(confirmPreview, /外表：「未設定」→「右肩帶有淺淺傷痕」/);
    assert.match(confirmPreview, /性格：「未設定」→「冷靜果斷、暗中護短」/);

    const updated = script.characters[1];
    assert.equal(updated.role, '永夜之塔主宰（主角秘密盟友）');
    assert.equal(updated.appearance, '右肩帶有淺淺傷痕');
    assert.equal(updated.outfit, '銀線刺繡暗紅晚禮服');
    assert.equal(updated.traits, '冷靜果斷、暗中護短');
    assert.equal(updated.motivation, '保護主角避開議會耳目並共探塔頂秘密');
    assert.equal(updated.active, false);
    assert.equal(renderCount, 1);
  } finally {
    globalThis.fetch = origFetch;
    appState.aiConfig = prevConfig;
    appState.scripts = prevScripts;
    appState.activeScriptId = prevActiveId;
  }
});

test('applyCharacterStatusUpdates matches protagonist aliases (我 / 主角 / 主角（林夜）) and syncs outfit & location', () => {
  const script = {
    characters: [
      { id: 'c0', name: '林夜', role: '偵探', outfit: '灰色風衣', location: '走廊盡頭', status: '警覺', active: true },
      { id: 'c1', name: '蘇晚', role: '記者', outfit: '白襯衫', location: '吧檯右側', status: '平靜', active: true }
    ]
  };
  const changed1 = applyCharacterStatusUpdates(script, [
    { name: '我', outfit: '沾血的深藍大衣', location: '吧檯左側（距蘇晚兩步）' }
  ]);
  assert.equal(changed1.length, 1);
  assert.equal(script.characters[0].outfit, '沾血的深藍大衣');
  assert.equal(script.characters[0].outfitUpdated, true);
  assert.equal(script.characters[0].location, '吧檯左側（距蘇晚兩步）');
  assert.equal(script.characters[0].locationUpdated, true);

  const changed2 = applyCharacterStatusUpdates(script, [
    { name: '主角（林夜）', outfit: '換上乾爽黑毛衣', location: '窗邊卡座' }
  ]);
  assert.equal(changed2.length, 1);
  assert.equal(script.characters[0].outfit, '換上乾爽黑毛衣');
  assert.equal(script.characters[0].location, '窗邊卡座');
});

test('applyCharacterStateSync updates location safely and respects statusLocked', () => {
  const script = {
    characters: [
      { id: 'c0', name: '林夜', outfit: '風衣', location: '門口', status: '冷靜', active: true },
      { id: 'c1', name: '蘇晚', outfit: '大衣', location: '窗邊', status: '戒備', active: true, statusLocked: true }
    ]
  };
  const changes = applyCharacterStateSync(script, [
    { name: '主角', location: '二樓書房書桌前', status: '專注' },
    { name: '蘇晚', location: '不該被改動', status: '不該被改動' }
  ], { respectLock: true });
  assert.equal(changes.length, 1);
  assert.equal(script.characters[0].location, '二樓書房書桌前');
  assert.equal(script.characters[0].locationUpdated, true);
  assert.equal(script.characters[1].location, '窗邊');
  assert.equal(script.characters[1].status, '戒備');
});
