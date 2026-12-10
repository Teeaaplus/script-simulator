// Avatar preset picker + character modal. Owns the active avatar
// category state.
import { $ } from './dom.js';
import { openModal } from './feedback.js';
import { escapeHtml, getActiveScript } from '../state.js';
import { AVATAR_PRESET_CATEGORIES } from '../character-manager.js';

let avatarCategory = 'all';

export function setActiveAvatarCategory(cat) { avatarCategory = cat || 'all'; }

export const getAvatarPool = () => (
  avatarCategory === 'all'
    ? AVATAR_PRESET_CATEGORIES.flatMap(c => c.items)
    : (AVATAR_PRESET_CATEGORIES.find(c => c.id === avatarCategory)?.items || [])
);

export function setAvatarPickerOpen(open) {
  const panel = $('avatarPickerPanel');
  const toggleBtn = $('btnToggleAvatarPicker');
  if (!panel) return;
  panel.classList.toggle('hidden', !open);
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    toggleBtn.classList.toggle('is-open', Boolean(open));
  }
  if (open) renderAvatarPresetPicker();
}

export function renderAvatarPresetPicker() {
  const tabsEl = $('avatarCategoryTabs');
  const gridEl = $('avatarPresetGrid');
  if (!tabsEl || !gridEl) return;
  const currentAvatar = ($('editCharAvatar')?.value || '').trim();
  const cats = [{ id: 'all', label: '全部' }, ...AVATAR_PRESET_CATEGORIES.map(({ id, label }) => ({ id, label }))];
  tabsEl.innerHTML = cats.map(c =>
    `<button type="button" data-avatar-cat="${escapeHtml(c.id)}" class="avatar-cat-btn ${avatarCategory === c.id ? 'is-active' : ''}">${escapeHtml(c.label)}</button>`
  ).join('');
  gridEl.innerHTML = getAvatarPool().map(emoji =>
    `<button type="button" data-avatar-pick="${escapeHtml(emoji)}" class="avatar-preset-btn ${currentAvatar === emoji ? 'is-selected' : ''}" title="${escapeHtml(emoji)}">${escapeHtml(emoji)}</button>`
  ).join('');
}

export function openCharacterModal(charId = null) {
  const char = charId ? getActiveScript().characters.find(c => c.id === charId) : null;
  $('charModalTitle').textContent = char ? '編輯人物檔案' : '新增人物';
  $('editCharId').value = char?.id || '';
  $('editCharAvatar').value = char ? (char.avatar || '👤') : '🎭';
  $('editCharName').value = char?.name || '';
  $('editCharRole').value = char?.role || '';
  $('editCharAppearance').value = char?.appearance || '';
  $('editCharPhysique').value = char?.physique || '';
  $('editCharOutfit').value = char?.outfit || '';
  const locEl = $('editCharLocation');
  if (locEl) locEl.value = char?.location || '';
  const relationshipEl = $('editCharRelationship');
  if (relationshipEl) relationshipEl.value = char?.relationship || '';
  $('editCharStatus').value = char?.status || '';
  $('editCharTraits').value = char?.traits || '';
  $('editCharMotivation').value = char?.motivation || '';
  $('editCharActive').checked = char ? char.active : true;
  const lockedEl = $('editCharStatusLocked');
  if (lockedEl) lockedEl.checked = Boolean(char?.statusLocked);
  $('btnDeleteCharInModal').classList.toggle('hidden', !char);
  setAvatarPickerOpen(false);
  renderAvatarPresetPicker();
  openModal('modalCharacter');
}
