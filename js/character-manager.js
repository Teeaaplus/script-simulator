// Character management: preset avatars, auto-insertion below protagonist, status updates, and CRUD helpers
import { uid } from './state.js';

export const AVATAR_PRESET_CATEGORIES = [
  {
    id: 'people',
    label: '人物職業',
    items: ['👤', '🕵️', '🧥', '🎩', '👮', '🧑‍⚕️', '🧑‍🔬', '🧑‍💼', '🧑‍🎨', '🧑‍🍳', '💂', '🥷', '🤵', '👰', '🧓', '👧']
  },
  {
    id: 'fantasy',
    label: '奇幻古風',
    items: ['🗡️', '🏮', '🧙', '🧝', '🧛', '🧟', '👑', '🛡️', '🏹', '📜', '🪭', '🍶', '🦊', '🐉', '🕯️', '🔮']
  },
  {
    id: 'scifi',
    label: '科幻現代',
    items: ['👩‍🚀', '🤖', '💠', '🛰️', '🧬', '⚡', '🕶️', '🎧', '🔫', '💻', '🧪', '📡', '🛸', '🦾', '⚙️', '🔋']
  },
  {
    id: 'symbol',
    label: '象徵氛圍',
    items: ['🎭', '🦉', '🐦‍⬛', '🐈‍⬛', '🐺', '🐍', '🕷️', '🦋', '🌹', '🩸', '🗝️', '⏱️', '💀', '👁️', '🌙', '✨']
  }
];

function parseOptionalActive(val) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const v = val.trim().toLowerCase();
    if (v === 'true' || v === '在場') return true;
    if (v === 'false' || v === '離場') return false;
  }
  return undefined;
}

export function stripParentheticalName(raw) {
  return String(raw || '')
    .replace(/\s*[（(][^）)]*[）)]\s*/g, '')
    .trim()
    .toLowerCase();
}

export function findMatchingCharacter(characters, rawName) {
  if (!Array.isArray(characters) || characters.length === 0) return null;
  const exactKey = String(rawName || '').trim().toLowerCase();
  if (!exactKey) return null;
  for (const c of characters) {
    if (String(c?.name || '').trim().toLowerCase() === exactKey) return c;
  }
  const baseKey = stripParentheticalName(rawName);
  if (!baseKey) return null;
  const baseMatches = characters.filter(c => stripParentheticalName(c?.name) === baseKey);
  return baseMatches.length === 1 ? baseMatches[0] : null;
}

export function applyCharacterStatusUpdates(script, updates) {
  if (!script || !Array.isArray(script.characters)) return [];
  script.characters.forEach(c => {
    delete c.statusUpdated;
    delete c.outfitUpdated;
  });
  if (!Array.isArray(updates) || updates.length === 0) return [];

  const seenIds = new Set();
  const updated = [];
  for (const u of updates) {
    const target = findMatchingCharacter(script.characters, u?.name);
    if (!target || seenIds.has(target.id)) {
      continue;
    }
    const nextStatus = target.statusLocked ? '' : String(u?.status || '').trim().slice(0, 120);
    const nextOutfit = target.statusLocked ? '' : String(u?.outfit || '').trim().slice(0, 300);
    const statusChanged = Boolean(nextStatus && target.status !== nextStatus);
    const outfitChanged = Boolean(nextOutfit && target.outfit !== nextOutfit);
    const prevActive = target.active !== false;
    const parsedActive = parseOptionalActive(u?.active);
    const activeChanged = typeof parsedActive === 'boolean' && parsedActive !== prevActive;
    if (!statusChanged && !outfitChanged && !activeChanged) {
      continue;
    }
    seenIds.add(target.id);
    const prevStatus = target.status || '';
    const prevOutfit = target.outfit || '';
    if (statusChanged) {
      target.status = nextStatus;
      target.statusUpdated = true;
    }
    if (outfitChanged) {
      target.outfit = nextOutfit;
      target.outfitUpdated = true;
    }
    if (activeChanged) {
      target.active = parsedActive;
    }
    updated.push({
      id: target.id,
      name: target.name,
      prevStatus,
      status: target.status || '',
      prevOutfit,
      outfit: target.outfit || '',
      prevActive,
      active: target.active !== false,
      activeChanged
    });
  }
  return updated;
}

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
    if (!key || existingNames.has(key) || findMatchingCharacter(script.characters, nc.name)) continue;
    existingNames.add(key);
    const charObj = {
      id: uid('c'),
      avatar: nc.avatar || '🎭',
      name: nc.name.trim(),
      role: nc.role || '新登場角色',
      appearance: nc.appearance || '',
      physique: nc.physique || '',
      outfit: nc.outfit || '',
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
    appearance: (payload.appearance || '').trim(),
    physique: (payload.physique || '').trim(),
    outfit: (payload.outfit || '').trim(),
    status: (payload.status || '').trim(),
    traits: (payload.traits || '').trim(),
    motivation: (payload.motivation || '').trim(),
    active: payload.active !== false,
    statusLocked: Boolean(payload.statusLocked)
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

export function reorderCharacters(script, fromIndex, toIndex) {
  if (!script || !Array.isArray(script.characters)) return false;
  if (!Number.isInteger(fromIndex) || !Number.isInteger(toIndex)) return false;
  const len = script.characters.length;
  if (fromIndex < 0 || fromIndex >= len || toIndex < 0 || toIndex >= len || fromIndex === toIndex) {
    return false;
  }
  const [moved] = script.characters.splice(fromIndex, 1);
  script.characters.splice(toIndex, 0, moved);
  return true;
}

export function parseCharacterSyncJson(rawText) {
  let cleaned = String(rawText || '').trim();
  cleaned = cleaned.replace(/<thinking>[\s\S]*?<\/thinking>/gi, '').trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const arrStart = cleaned.indexOf('[');
  const arrEnd = cleaned.lastIndexOf(']');
  const objStart = cleaned.indexOf('{');
  const objEnd = cleaned.lastIndexOf('}');
  if (arrStart !== -1 && arrEnd > arrStart && (objStart === -1 || arrStart < objStart)) {
    cleaned = cleaned.slice(arrStart, arrEnd + 1);
  } else if (objStart !== -1 && objEnd > objStart) {
    cleaned = cleaned.slice(objStart, objEnd + 1);
  }
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (e) {
    throw new Error('AI 回傳的人物狀態格式無法解析，請再試一次');
  }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return [parsed];
  }
  if (!Array.isArray(parsed)) {
    throw new Error('AI 回傳的人物狀態格式必須為 JSON 陣列或物件');
  }
  return parsed;
}

export function previewCharacterStateSync(script, updates, { respectLock = false } = {}) {
  if (!script || !Array.isArray(script.characters) || !Array.isArray(updates) || updates.length === 0) {
    return [];
  }

  const seenIds = new Set();
  const changes = [];
  for (const u of updates) {
    if (!u || typeof u !== 'object') continue;
    const target = findMatchingCharacter(script.characters, u.name);
    if (!target || seenIds.has(target.id)) continue;
    seenIds.add(target.id);

    const prevStatus = target.status || '';
    const rawStatus = (respectLock && target.statusLocked)
      ? ''
      : (typeof u.status === 'string' ? u.status.trim().slice(0, 120) : '');
    const nextStatus = rawStatus || prevStatus;
    const statusChanged = Boolean(rawStatus && nextStatus !== prevStatus);

    const prevOutfit = target.outfit || '';
    const rawOutfit = (respectLock && target.statusLocked)
      ? ''
      : (typeof u.outfit === 'string' ? u.outfit.trim().slice(0, 300) : '');
    const nextOutfit = rawOutfit || prevOutfit;
    const outfitChanged = Boolean(rawOutfit && nextOutfit !== prevOutfit);

    const prevActive = target.active !== false;
    const parsedActive = parseOptionalActive(u.active);
    const nextActive = typeof parsedActive === 'boolean' ? parsedActive : prevActive;
    const activeChanged = typeof parsedActive === 'boolean' && nextActive !== prevActive;

    const prevMotivation = target.motivation || '';
    const note = typeof u.motivationNote === 'string' ? u.motivationNote.trim().slice(0, 300) : '';
    let nextMotivation = prevMotivation;
    if (note && !prevMotivation.includes(note)) {
      nextMotivation = (prevMotivation.trim() ? `${prevMotivation.trim()}（轉折：${note}）` : note).slice(0, 800);
    }
    const motivationChanged = nextMotivation !== prevMotivation;

    if (!statusChanged && !outfitChanged && !activeChanged && !motivationChanged) continue;
    changes.push({
      id: target.id,
      name: target.name,
      prevStatus,
      nextStatus,
      statusChanged,
      prevOutfit,
      nextOutfit,
      outfitChanged,
      prevActive,
      nextActive,
      activeChanged,
      prevMotivation,
      nextMotivation,
      motivationNote: note,
      motivationChanged
    });
  }
  return changes;
}

export function applyCharacterStateSync(script, updates, options = {}) {
  const changes = previewCharacterStateSync(script, updates, options);
  if (changes.length === 0) return [];
  const byId = new Map(script.characters.map(c => [c.id, c]));
  for (const ch of changes) {
    const target = byId.get(ch.id);
    if (!target) continue;
    if (ch.statusChanged) {
      target.status = ch.nextStatus;
      target.statusUpdated = true;
    }
    if (ch.outfitChanged) {
      target.outfit = ch.nextOutfit;
      target.outfitUpdated = true;
    }
    if (ch.activeChanged) {
      target.active = ch.nextActive;
    }
    if (ch.motivationChanged) {
      target.motivation = ch.nextMotivation;
    }
  }
  return changes;
}
