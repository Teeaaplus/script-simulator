// Character management: preset avatars, auto-insertion below protagonist, status updates, and CRUD helpers
import { uid } from './state.js';
import { parseOptionalActive } from './prompt-builder.js';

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

export function stripParentheticalName(raw) {
  return String(raw || '').replace(/\s*[（(][^）)]*[）)]\s*/g, '').trim().toLowerCase();
}

const PROTAGONIST_ALIASES = new Set([
  '我', '主角', '玩家', '你', '妳', '本人', '自己',
  'protagonist', 'player', 'me', 'i'
]);

function extractParentheticalInner(raw) {
  const m = String(raw || '').match(/[（(]([^）)]+)[）)]/);
  return m ? m[1].trim().toLowerCase() : '';
}

export function findMatchingCharacter(characters, rawName) {
  if (!Array.isArray(characters) || characters.length === 0) return null;
  const exactKey = String(rawName || '').trim().toLowerCase();
  if (!exactKey) return null;
  const exact = characters.find(c => String(c?.name || '').trim().toLowerCase() === exactKey);
  if (exact) return exact;

  const baseKey = stripParentheticalName(rawName);
  if (baseKey) {
    const baseMatches = characters.filter(c => stripParentheticalName(c?.name) === baseKey);
    if (baseMatches.length === 1) return baseMatches[0];
  }

  const rawInner = extractParentheticalInner(rawName);
  const aliasCandidates = [exactKey, baseKey, rawInner].filter(Boolean);
  for (const cand of aliasCandidates) {
    const innerMatches = characters.filter(c => {
      const namesToCheck = [c?.name, ...(Array.isArray(c?.aliases) ? c.aliases : [])];
      return namesToCheck.some(n => {
        const cExact = String(n || '').trim().toLowerCase();
        const cBase = stripParentheticalName(n);
        const cInner = extractParentheticalInner(n);
        return cExact === cand || cBase === cand || (cInner && cInner === cand);
      });
    });
    if (innerMatches.length === 1) return innerMatches[0];
  }

  if (PROTAGONIST_ALIASES.has(exactKey) || (baseKey && PROTAGONIST_ALIASES.has(baseKey))) {
    return characters[0] || null;
  }

  return null;
}

export function previewCharacterStateSync(script, updates, { respectLock = false, includeMotivation = true, includeProfile = false } = {}) {
  if (!script || !Array.isArray(script.characters) || !Array.isArray(updates) || updates.length === 0) {
    return [];
  }

  const pickProfileDiff = (u, target, key, maxLen) => {
    const prev = target[key] || '';
    const raw = includeProfile && typeof u[key] === 'string' ? u[key].trim().slice(0, maxLen) : '';
    const next = raw || prev;
    return { prev, next, changed: Boolean(raw && next !== prev) };
  };

  const seenIds = new Set();
  const changes = [];
  for (const u of updates) {
    if (!u || typeof u !== 'object') continue;
    const target = findMatchingCharacter(script.characters, u.name);
    if (!target || seenIds.has(target.id)) continue;

    const locked = respectLock && target.statusLocked;
    const prevStatus = target.status || '';
    const rawStatus = locked ? '' : (typeof u.status === 'string' ? u.status.trim().slice(0, 120) : '');
    const nextStatus = rawStatus || prevStatus;
    const statusChanged = Boolean(rawStatus && nextStatus !== prevStatus);

    const prevOutfit = target.outfit || '';
    const rawOutfit = locked ? '' : (typeof u.outfit === 'string' ? u.outfit.trim().slice(0, 300) : '');
    const nextOutfit = rawOutfit || prevOutfit;
    const outfitChanged = Boolean(rawOutfit && nextOutfit !== prevOutfit);

    const prevLocation = target.location || '';
    const rawLocation = locked ? '' : (typeof u.location === 'string' ? u.location.trim().slice(0, 150) : '');
    const nextLocation = rawLocation || prevLocation;
    const locationChanged = Boolean(rawLocation && nextLocation !== prevLocation);

    const prevRelationship = target.relationship || '';
    const rawRelationship = locked ? '' : (typeof u.relationship === 'string' ? u.relationship.trim().slice(0, 150) : '');
    const nextRelationship = rawRelationship || prevRelationship;
    const relationshipChanged = Boolean(rawRelationship && nextRelationship !== prevRelationship);

    const prevActive = target.active !== false;
    const parsedActive = parseOptionalActive(u.active);
    const nextActive = typeof parsedActive === 'boolean' ? parsedActive : prevActive;
    const activeChanged = typeof parsedActive === 'boolean' && nextActive !== prevActive;

    const roleDiff = pickProfileDiff(u, target, 'role', 120);
    const appDiff = pickProfileDiff(u, target, 'appearance', 400);
    const phyDiff = pickProfileDiff(u, target, 'physique', 200);
    const traitsDiff = pickProfileDiff(u, target, 'traits', 400);

    const prevMotivation = target.motivation || '';
    const directMot = includeProfile && includeMotivation && typeof u.motivation === 'string'
      ? u.motivation.trim().slice(0, 800)
      : '';
    const note = !directMot && includeMotivation && typeof u.motivationNote === 'string'
      ? u.motivationNote.trim().slice(0, 300)
      : '';
    let nextMotivation = prevMotivation;
    if (directMot) {
      nextMotivation = directMot;
    } else if (note && !prevMotivation.includes(note)) {
      nextMotivation = (prevMotivation.trim() ? `${prevMotivation.trim()}（轉折：${note}）` : note).slice(0, 800);
    }
    const motivationChanged = nextMotivation !== prevMotivation;

    if (
      !statusChanged && !outfitChanged && !locationChanged && !relationshipChanged && !activeChanged && !motivationChanged &&
      !roleDiff.changed && !appDiff.changed && !phyDiff.changed && !traitsDiff.changed
    ) {
      continue;
    }
    seenIds.add(target.id);
    changes.push({
      id: target.id,
      name: target.name,
      prevStatus, nextStatus, statusChanged,
      prevOutfit, nextOutfit, outfitChanged,
      prevLocation, nextLocation, locationChanged,
      prevRelationship, nextRelationship, relationshipChanged,
      prevActive, nextActive, activeChanged,
      prevRole: roleDiff.prev, nextRole: roleDiff.next, roleChanged: roleDiff.changed,
      prevAppearance: appDiff.prev, nextAppearance: appDiff.next, appearanceChanged: appDiff.changed,
      prevPhysique: phyDiff.prev, nextPhysique: phyDiff.next, physiqueChanged: phyDiff.changed,
      prevTraits: traitsDiff.prev, nextTraits: traitsDiff.next, traitsChanged: traitsDiff.changed,
      prevMotivation, nextMotivation, motivationNote: note, motivationChanged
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
    if (ch.locationChanged) {
      target.location = ch.nextLocation;
      target.locationUpdated = true;
    }
    if (ch.relationshipChanged) {
      target.relationship = ch.nextRelationship;
      target.relationshipUpdated = true;
    }
    if (ch.activeChanged) target.active = ch.nextActive;
    if (ch.roleChanged) target.role = ch.nextRole;
    if (ch.appearanceChanged) target.appearance = ch.nextAppearance;
    if (ch.physiqueChanged) target.physique = ch.nextPhysique;
    if (ch.traitsChanged) target.traits = ch.nextTraits;
    if (ch.motivationChanged) target.motivation = ch.nextMotivation;
  }
  if (changes.some(ch => ch.activeChanged)) {
    sortCharactersByPriority(script);
  }
  return changes;
}

export function clearCharacterTransientHighlights(script) {
  if (!script || !Array.isArray(script.characters)) return false;
  let hadAny = false;
  script.characters.forEach(c => {
    if (!c) return;
    if (c.isNew || c.statusUpdated || c.outfitUpdated || c.locationUpdated || c.relationshipUpdated) {
      hadAny = true;
    }
    delete c.isNew;
    delete c.statusUpdated;
    delete c.outfitUpdated;
    delete c.locationUpdated;
    delete c.relationshipUpdated;
  });
  return hadAny;
}

export function applyCharacterStatusUpdates(script, updates) {
  if (!script || !Array.isArray(script.characters)) return [];
  script.characters.forEach(c => {
    delete c.statusUpdated;
    delete c.outfitUpdated;
    delete c.locationUpdated;
    delete c.relationshipUpdated;
  });
  return applyCharacterStateSync(script, updates, { respectLock: true, includeMotivation: false }).map(ch => ({
    id: ch.id,
    name: ch.name,
    prevStatus: ch.prevStatus,
    status: ch.nextStatus,
    prevOutfit: ch.prevOutfit,
    outfit: ch.nextOutfit,
    prevLocation: ch.prevLocation,
    location: ch.nextLocation,
    prevRelationship: ch.prevRelationship,
    relationship: ch.nextRelationship,
    prevActive: ch.prevActive,
    active: ch.nextActive,
    activeChanged: ch.activeChanged
  }));
}

export function insertNewCharactersBelowProtagonist(script, newCharacters) {
  if (!Array.isArray(newCharacters) || newCharacters.length === 0) return [];
  const existingNames = new Set(script.characters.map(c => c.name.trim().toLowerCase()));
  const added = [];
  script.characters.forEach(c => { delete c.isNew; });

  let insertIndex = script.characters.length > 0 ? 1 : 0;
  while (insertIndex < script.characters.length && script.characters[insertIndex]?.pinned) {
    insertIndex += 1;
  }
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
      location: nc.location || '',
      relationship: nc.relationship || '',
      status: nc.status || '剛登場',
      traits: nc.traits || '',
      motivation: nc.motivation || '',
      active: nc.active !== false,
      isNew: true
    };
    script.characters.splice(insertIndex++, 0, charObj);
    added.push(charObj);
  }
  return added;
}

export function sortCharactersByPriority(script) {
  if (!script || !Array.isArray(script.characters) || script.characters.length <= 2) return false;
  const protagonist = script.characters[0];
  const rest = script.characters.slice(1);
  const pinned = [];
  const active = [];
  const offstage = [];
  for (const c of rest) {
    if (c && c.pinned) pinned.push(c);
    else if (c && c.active !== false) active.push(c);
    else offstage.push(c);
  }
  const next = [protagonist, ...pinned, ...active, ...offstage];
  let changed = false;
  for (let i = 0; i < next.length; i++) {
    if (next[i] !== script.characters[i]) {
      changed = true;
      break;
    }
  }
  if (changed) script.characters = next;
  return changed;
}

export function toggleCharacterPinned(script, charId) {
  if (!script || !Array.isArray(script.characters)) return null;
  const idx = script.characters.findIndex(x => x.id === charId);
  if (idx <= 0) return null;
  const c = script.characters[idx];
  if (c.pinned) delete c.pinned;
  else c.pinned = true;
  sortCharactersByPriority(script);
  return c;
}

export function toggleCharacterActive(script, charId) {
  const c = script.characters.find(x => x.id === charId);
  if (!c) return null;
  c.active = !c.active;
  if (!c.active) {
    delete c.isNew;
    delete c.statusUpdated;
    delete c.outfitUpdated;
    delete c.locationUpdated;
    delete c.relationshipUpdated;
  }
  sortCharactersByPriority(script);
  return c;
}

export function upsertCharacter(script, payload) {
  const id = payload.id || '';
  const existingIdx = id ? script.characters.findIndex(c => c.id === id) : -1;
  const existing = existingIdx !== -1 ? script.characters[existingIdx] : null;
  const record = {
    id: id || uid('c'),
    avatar: (payload.avatar || '').trim() || '👤',
    name: (payload.name || '').trim(),
    role: (payload.role || '').trim(),
    appearance: (payload.appearance || '').trim(),
    physique: (payload.physique || '').trim(),
    outfit: (payload.outfit || '').trim(),
    location: (payload.location || '').trim(),
    relationship: (payload.relationship || '').trim(),
    status: (payload.status || '').trim(),
    traits: (payload.traits || '').trim(),
    motivation: (payload.motivation || '').trim(),
    active: payload.active !== false,
    statusLocked: Boolean(payload.statusLocked)
  };
  if (payload.pinned !== undefined ? Boolean(payload.pinned) : Boolean(existing?.pinned)) {
    record.pinned = true;
  }
  if (existingIdx !== -1) {
    const activeChanged = (existing.active !== false) !== (record.active !== false);
    script.characters[existingIdx] = record;
    if (activeChanged) sortCharactersByPriority(script);
    return { record, isNew: false };
  }
  script.characters.push(record);
  sortCharactersByPriority(script);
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
  let cleaned = String(rawText || '')
    .trim()
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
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
  } catch {
    throw new Error('AI 回傳的人物狀態格式無法解析，請再試一次');
  }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return [parsed];
  if (!Array.isArray(parsed)) throw new Error('AI 回傳的人物狀態格式必須為 JSON 陣列或物件');
  return parsed;
}
