import test from 'node:test';
import assert from 'node:assert/strict';
import {
  reorderCharacters,
  parseCharacterSyncJson,
  applyCharacterStateSync,
  applyCharacterStatusUpdates,
  insertNewCharactersBelowProtagonist
} from '../js/character-manager.js';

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
  assert.equal(script.characters[1].active, false);
  assert.equal(script.characters[1].status, '審視眾人');
  assert.equal(script.characters[1].outfit, '黑紗禮服');
  assert.equal(script.characters[2].active, true);
  assert.equal(script.characters[2].status, '推門入內');

  // applyCharacterStateSync also matches parenthetical names and respects respectLock
  const synced = applyCharacterStateSync(script, [
    { name: '法蘭西絲卡', active: true, status: '鎖定狀態不可改' }
  ], { respectLock: true });
  assert.equal(synced.length, 1);
  assert.equal(script.characters[1].active, true);
  assert.equal(script.characters[1].status, '審視眾人');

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
