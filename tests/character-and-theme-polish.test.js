import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sortCharactersByPriority,
  toggleCharacterActive,
  toggleCharacterPinned,
  applyCharacterStateSync,
  insertNewCharactersBelowProtagonist
} from '../js/character-manager.js';

function makeScript() {
  return {
    id: 's1',
    characters: [
      { id: 'c0', name: '主角', active: true },
      { id: 'c1', name: '甲', active: false },
      { id: 'c2', name: '乙', active: false },
      { id: 'c3', name: '丙', active: true }
    ]
  };
}

test('sortCharactersByPriority keeps protagonist at index 0, pinned next, active above offstage', () => {
  const s = makeScript();
  const changed = sortCharactersByPriority(s);
  assert.equal(changed, true);
  assert.deepEqual(s.characters.map(c => c.id), ['c0', 'c3', 'c1', 'c2']);
});

test('toggleCharacterActive auto-moves newly active character above offstage characters', () => {
  const s = makeScript();
  sortCharactersByPriority(s); // c0, c3(on), c1(off), c2(off)
  toggleCharacterActive(s, 'c2');
  assert.equal(s.characters.find(c => c.id === 'c2').active, true);
  assert.deepEqual(s.characters.map(c => c.id), ['c0', 'c3', 'c2', 'c1']);
});

test('toggleCharacterPinned keeps pinned character right under protagonist even when offstage', () => {
  const s = makeScript();
  sortCharactersByPriority(s); // c0, c3(on), c1(off), c2(off)
  const pinned = toggleCharacterPinned(s, 'c1');
  assert.equal(pinned.pinned, true);
  assert.deepEqual(s.characters.map(c => c.id), ['c0', 'c1', 'c3', 'c2']);

  // Protagonist cannot be pinned (always index 0)
  assert.equal(toggleCharacterPinned(s, 'c0'), null);

  // Unpinning c1 (offstage) sends it back below active c3
  toggleCharacterPinned(s, 'c1');
  assert.equal(Boolean(s.characters.find(c => c.id === 'c1').pinned), false);
  assert.deepEqual(s.characters.map(c => c.id), ['c0', 'c3', 'c1', 'c2']);
});

test('insertNewCharactersBelowProtagonist inserts after pinned characters', () => {
  const s = makeScript();
  toggleCharacterPinned(s, 'c1'); // c0, c1(pinned), c3(on), c2(off)
  insertNewCharactersBelowProtagonist(s, [{ name: '新角', active: true }]);
  assert.deepEqual(s.characters.map(c => c.name), ['主角', '甲', '新角', '丙', '乙']);
});

test('applyCharacterStateSync auto-sorts when active state changes', () => {
  const s = makeScript();
  sortCharactersByPriority(s); // c0, c3(on), c1(off), c2(off)
  applyCharacterStateSync(s, [{ name: '乙', active: true }]);
  assert.deepEqual(s.characters.map(c => c.id), ['c0', 'c3', 'c2', 'c1']);
});
