// Character management: auto-insertion below protagonist and CRUD helpers
import { uid } from './state.js';

export function insertNewCharactersBelowProtagonist(script, newCharacters) {
  if (!Array.isArray(newCharacters) || newCharacters.length === 0) return [];
  const existingNames = new Set(script.characters.map(c => c.name.trim().toLowerCase()));
  const added = [];
  // Clear previous "new" highlight badges
  script.characters.forEach(c => { delete c.isNew; });

  // Insert at index 1 (right below protagonist at index 0), or index 0 if empty
  let insertIndex = script.characters.length > 0 ? 1 : 0;
  for (const nc of newCharacters) {
    const key = nc.name.trim().toLowerCase();
    if (!key || existingNames.has(key)) continue;
    existingNames.add(key);
    const charObj = {
      id: uid('c'),
      avatar: nc.avatar || '🎭',
      name: nc.name.trim(),
      role: nc.role || '新登場角色',
      status: nc.status || '剛登場',
      traits: nc.traits || '',
      motivation: nc.motivation || '',
      active: nc.active !== false,
      isNew: true
    };
    script.characters.splice(insertIndex, 0, charObj);
    insertIndex += 1;
    added.push(charObj);
  }
  return added;
}



export function toggleCharacterActive(script, charId) {
  const c = script.characters.find(x => x.id === charId);
  if (!c) return null;
  c.active = !c.active;
  return c;
}

export function upsertCharacter(script, payload) {
  const id = payload.id || '';
  const record = {
    id: id || uid('c'),
    avatar: (payload.avatar || '').trim() || '👤',
    name: (payload.name || '').trim(),
    role: (payload.role || '').trim(),
    status: (payload.status || '').trim(),
    traits: (payload.traits || '').trim(),
    motivation: (payload.motivation || '').trim(),
    active: payload.active !== false
  };
  if (id) {
    const idx = script.characters.findIndex(c => c.id === id);
    if (idx !== -1) {
      script.characters[idx] = record;
      return { record, isNew: false };
    }
  }
  script.characters.push(record);
  return { record, isNew: true };
}

export function deleteCharacter(script, charId) {
  const before = script.characters.length;
  script.characters = script.characters.filter(c => c.id !== charId);
  return script.characters.length < before;
}
