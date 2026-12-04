import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSnapshotRecord,
  applyRewindToIndex,
  applyUndoLastTurn,
  applyRestoreSnapshot
} from '../js/timeline.js';
import { insertNewCharactersBelowProtagonist } from '../js/character-manager.js';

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
