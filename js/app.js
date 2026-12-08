// Main UI controller: rendering, theme/UI preferences, modals, event bindings, and bootstrap
import {
  DEFAULT_SCRIPTS,
  DEFAULT_UI_PREFS,
  SURFACE_PRESETS,
  appState,
  runtime,
  normalizeBaseUrlKey,
  defaultModelForBaseUrl,
  defaultModelForProvider,
  getActiveScript,
  getActiveAct,
  getValidStoryMessages,
  getLatestAiMessage,
  ensureScriptActs,
  syncActiveActFromScript,
  switchAct,
  createNewAct,
  renameAct,
  deleteAct,
  nextDefaultActTitle,
  uid,
  sanitizeHexColor,
  escapeHtml,
  renderFormattedStory,
  hexToRgba,
  formatTokenBadge
} from './state.js';
import {
  setStorageHooks,
  loadState,
  saveState,
  sanitizeImportedScript,
  updateStorageUsageMeter,
  getCloudSyncToken,
  setCloudSyncToken,
  clearCloudSyncToken
} from './storage.js';
import {
  pushToGist,
  pullFromGist,
  formatSyncTimestamp
} from './cloud-sync.js';
import {
  buildSystemPrompt,
  buildContextualFallbacks
} from './prompt-builder.js';
import {
  setTimelineHooks,
  createSnapshot,
  rewindToMessage,
  undoLastTurn,
  deleteMessage,
  restoreSnapshot,
  renameSnapshotRecord,
  compareSnapshotWithCurrent
} from './timeline.js';
import {
  setExportHooks,
  exportScriptAsMarkdown,
  copyTextToClipboard
} from './export.js';
import {
  setEngineHooks,
  abortActiveGeneration,
  handleSendMessage,
  regenerateMessage,
  handleRefreshSuggestions,
  handleAutoSummarize,
  handleSyncCharacterStatus,
  handleSyncSingleCharacterStatus,
  syncCharactersForNewAct
} from './story-engine.js';
import { AVATAR_PRESET_CATEGORIES, reorderCharacters } from './character-manager.js';

function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  const colors = {
    info: 'bg-slate-800 dark:bg-slate-700 text-white border-slate-700',
    success: 'bg-emerald-600 text-white border-emerald-500',
    warn: 'bg-amber-600 text-white border-amber-500',
    error: 'bg-rose-600 text-white border-rose-500'
  };
  toast.className = `toast-item pointer-events-auto px-3.5 py-2 rounded-xl text-xs font-medium shadow-lg border ${colors[type] || colors.info} fade-in`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.25s';
    setTimeout(() => toast.remove(), 260);
  }, type === 'error' ? 5000 : 2400);
}

function openConfirm(title, message, onConfirm) {
  document.getElementById('confirmTitle').textContent = title;
  document.getElementById('confirmMessage').textContent = message;
  runtime.confirmCallback = onConfirm;
  const modal = document.getElementById('modalConfirm');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closeConfirm() {
  const modal = document.getElementById('modalConfirm');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
  runtime.confirmCallback = null;
}



function openQuickClueModal(initialText = '') {
  const input = document.getElementById('inputQuickClueText');
  if (!input) return;
  input.value = String(initialText || '').trim().slice(0, 300);
  openModal('modalQuickClue');
  setTimeout(() => {
    input.focus();
    input.select();
  }, 30);
}



function updateAppFavicon(accentHex) {
  const link = document.getElementById('appFavicon');
  if (!link) return;
  const color = sanitizeHexColor(accentHex, '#6366f1');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="${color}"/><g transform="translate(14 14) scale(1.5)" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z"/><path d="M16 8 2 22"/><path d="M17.5 15H9"/></g></svg>`;
  link.setAttribute('href', `data:image/svg+xml,${encodeURIComponent(svg)}`);
}

function applyUiPrefs() {
  const prefs = appState.uiPrefs || DEFAULT_UI_PREFS;
  const preset = SURFACE_PRESETS[prefs.surfacePreset] || SURFACE_PRESETS.midnight;
  appState.theme = preset.isDark ? 'dark' : 'light';

  const html = document.documentElement;
  if (preset.isDark) html.classList.add('dark');
  else html.classList.remove('dark');

  const rootStyle = html.style;
  const canvasColor = prefs.customColorsEnabled ? sanitizeHexColor(prefs.customCanvasBg, preset.canvas) : preset.canvas;
  const surfaceColor = prefs.customColorsEnabled ? sanitizeHexColor(prefs.customSurfaceBg, preset.surface) : preset.surface;
  const cardColor = prefs.customColorsEnabled ? sanitizeHexColor(prefs.customSurfaceBg, preset.card) : preset.card;
  const storyTextColor = prefs.customColorsEnabled ? sanitizeHexColor(prefs.customStoryText, preset.text) : preset.text;
  const dialogueColor = prefs.customColorsEnabled ? sanitizeHexColor(prefs.customDialogueColor, preset.dialogue) : preset.dialogue;
  const accent = sanitizeHexColor(prefs.accentColor, '#6366f1');

  rootStyle.setProperty('--ui-canvas', canvasColor);
  rootStyle.setProperty('--ui-surface', surfaceColor);
  rootStyle.setProperty('--ui-card', cardColor);
  rootStyle.setProperty('--ui-card-head', preset.cardHead);
  rootStyle.setProperty('--ui-input', preset.input);
  rootStyle.setProperty('--ui-border', preset.border);
  rootStyle.setProperty('--ui-text', storyTextColor);
  rootStyle.setProperty('--ui-text-muted', preset.muted);
  rootStyle.setProperty('--ui-accent', accent);
  updateAppFavicon(accent);
  rootStyle.setProperty('--ui-accent-soft', hexToRgba(accent, preset.isDark ? 0.18 : 0.12));
  rootStyle.setProperty('--ui-accent-border', hexToRgba(accent, 0.45));
  rootStyle.setProperty('--ui-dialogue', dialogueColor);

  const widthMap = { narrow: '640px', standard: '768px', wide: '960px', full: '100%' };
  rootStyle.setProperty('--story-max-width', widthMap[prefs.readingWidth] || '768px');
  rootStyle.setProperty(
    '--story-font-family',
    prefs.fontFamily === 'serif'
      ? '"Noto Serif TC", Georgia, serif'
      : '"Inter", "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif'
  );
  rootStyle.setProperty('--story-line-height', String(prefs.lineHeight || 1.85));
  rootStyle.setProperty('--story-font-size', `${appState.fontSize}px`);
  rootStyle.setProperty('--sidebar-width', `${Math.min(480, Math.max(260, prefs.sidebarWidth || 340))}px`);

  const fontSizeLabel = document.getElementById('fontSizeLabel');
  if (fontSizeLabel) fontSizeLabel.textContent = `${appState.fontSize}px`;

  // Workspace side (left / right) + Sidebar collapse + Mobile drawer direction
  const workspace = document.getElementById('mainWorkspace');
  const sidebar = document.getElementById('leftSidebar');
  const resizer = document.getElementById('sidebarResizer');
  const isRight = prefs.sidebarSide === 'right';
  if (workspace) {
    workspace.classList.toggle('lg:flex-row-reverse', isRight);
  }
  if (sidebar) {
    const isDrawerOpen = !sidebar.classList.contains('-translate-x-full') && !sidebar.classList.contains('translate-x-full');
    sidebar.classList.toggle('left-0', !isRight);
    sidebar.classList.toggle('right-0', isRight);
    sidebar.classList.toggle('border-r', !isRight);
    sidebar.classList.toggle('border-l', isRight);
    sidebar.classList.remove('-translate-x-full', 'translate-x-full');
    if (!isDrawerOpen) {
      sidebar.classList.add(isRight ? 'translate-x-full' : '-translate-x-full');
    }
    sidebar.classList.toggle('desktop-collapsed', Boolean(prefs.sidebarCollapsed));
  }
  if (resizer) {
    resizer.classList.toggle('right-0', !isRight);
    resizer.classList.toggle('left-0', isRight);
  }

  const desktopIcon = document.getElementById('desktopSidebarIcon');
  if (desktopIcon) {
    const iconName = isRight
      ? (prefs.sidebarCollapsed ? 'panel-right-open' : 'panel-right-close')
      : (prefs.sidebarCollapsed ? 'panel-left-open' : 'panel-left-close');
    desktopIcon.setAttribute('data-lucide', iconName);
  }

  // Scene bar, suggestions strip, composer bar visibility
  const sceneBar = document.getElementById('sceneContextBar');
  const sceneRestore = document.getElementById('sceneRestoreBar');
  if (sceneBar && sceneRestore) {
    sceneBar.classList.toggle('hidden', !prefs.showSceneBar);
    sceneRestore.classList.toggle('hidden', Boolean(prefs.showSceneBar));
  }

  const sugWrap = document.getElementById('suggestionsWrap');
  const btnTogSug = document.getElementById('btnToggleSuggestions');
  if (sugWrap) {
    sugWrap.classList.toggle('hidden', !prefs.showSuggestions || Boolean(prefs.composerCollapsed));
  }
  if (btnTogSug) {
    btnTogSug.classList.toggle('text-amber-400', Boolean(prefs.showSuggestions));
    btnTogSug.classList.toggle('text-slate-400', !prefs.showSuggestions);
  }

  const composerWrap = document.getElementById('composerWrap');
  const collapsedBar = document.getElementById('collapsedComposerBar');
  if (composerWrap && collapsedBar) {
    composerWrap.classList.toggle('hidden', Boolean(prefs.composerCollapsed));
    collapsedBar.classList.toggle('hidden', !prefs.composerCollapsed);
  }

  renderUiSettingsControls();
  if (typeof lucide !== 'undefined') lucide.createIcons();
}

function applyThemeAndFont() {
  applyUiPrefs();
}

function renderUiSettingsControls() {
  const prefs = appState.uiPrefs || DEFAULT_UI_PREFS;
  document.querySelectorAll('.surface-preset-btn').forEach(btn => {
    const active = btn.dataset.surfacePreset === prefs.surfacePreset;
    btn.className = `surface-preset-btn p-2 rounded-xl border text-left transition ${
      active ? 'pill-accent ring-1 ring-indigo-500/40' : 'ui-input hover:opacity-90'
    }`;
  });
  document.querySelectorAll('.accent-swatch').forEach(btn => {
    const active = btn.dataset.accentSwatch.toLowerCase() === (prefs.accentColor || '').toLowerCase();
    btn.classList.toggle('ring-2', active);
    btn.classList.toggle('ring-white', active);
    btn.classList.toggle('scale-110', active);
  });
  const accentInput = document.getElementById('inputAccentColor');
  if (accentInput) accentInput.value = prefs.accentColor || '#6366f1';

  const togCustom = document.getElementById('toggleCustomColors');
  const customGrid = document.getElementById('customColorGrid');
  if (togCustom && customGrid) {
    togCustom.checked = Boolean(prefs.customColorsEnabled);
    customGrid.classList.toggle('hidden', !prefs.customColorsEnabled);
  }
  const preset = SURFACE_PRESETS[prefs.surfacePreset] || SURFACE_PRESETS.midnight;
  const setColorVal = (id, val, fallback) => {
    const el = document.getElementById(id);
    if (el) el.value = /^#[0-9a-fA-F]{6}$/.test(val || '') ? val : fallback;
  };
  setColorVal('inputCustomCanvasBg', prefs.customCanvasBg, preset.canvas);
  setColorVal('inputCustomSurfaceBg', prefs.customSurfaceBg, preset.surface);
  setColorVal('inputCustomStoryText', prefs.customStoryText, preset.text);
  setColorVal('inputCustomDialogueColor', prefs.customDialogueColor, preset.dialogue);

  document.querySelectorAll('.font-family-btn').forEach(btn => {
    const active = btn.dataset.fontFamily === prefs.fontFamily;
    btn.className = `font-family-btn px-3 py-1.5 rounded-lg border text-xs ${btn.dataset.fontFamily === 'serif' ? 'font-serif' : ''} font-medium transition ${
      active ? 'btn-accent border-transparent' : 'ui-input'
    }`;
  });
  const lhInput = document.getElementById('inputLineHeight');
  const lhLabel = document.getElementById('lineHeightLabel');
  if (lhInput && lhLabel) {
    lhInput.value = String(prefs.lineHeight || 1.85);
    lhLabel.textContent = Number(prefs.lineHeight || 1.85).toFixed(2).replace(/0$/, '');
  }
  document.querySelectorAll('.reading-width-btn').forEach(btn => {
    const active = btn.dataset.readingWidth === prefs.readingWidth;
    btn.className = `reading-width-btn px-2 py-1.5 rounded-lg border text-xs font-medium transition ${
      active ? 'btn-accent border-transparent' : 'ui-input'
    }`;
  });
  document.querySelectorAll('.sidebar-side-btn').forEach(btn => {
    const active = btn.dataset.sidebarSide === prefs.sidebarSide;
    btn.className = `sidebar-side-btn px-3 py-1.5 rounded-lg border text-xs font-medium transition ${
      active ? 'btn-accent border-transparent' : 'ui-input'
    }`;
  });
  const swInput = document.getElementById('inputSidebarWidth');
  const swLabel = document.getElementById('sidebarWidthLabel');
  if (swInput && swLabel) {
    swInput.value = String(prefs.sidebarWidth || 340);
    swLabel.textContent = String(prefs.sidebarWidth || 340);
  }
  const setCheck = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.checked = Boolean(v);
  };
  setCheck('toggleSidebarVisible', !prefs.sidebarCollapsed);
  setCheck('toggleSceneBarVisible', prefs.showSceneBar);
  setCheck('toggleSuggestionsVisible', prefs.showSuggestions);
  setCheck('toggleComposerCollapsed', prefs.composerCollapsed);
}



function renderAiStatusPill() {
  const dot = document.getElementById('aiStatusDot');
  const label = document.getElementById('aiStatusLabel');
  const p = appState.aiConfig.provider;
  const hasKey = Boolean(appState.aiConfig.apiKey);
  if (p === 'mock') {
    dot.className = 'w-2 h-2 rounded-full bg-emerald-500';
    label.textContent = 'AI 模擬模式';
  } else if (p === 'gemini') {
    dot.className = hasKey ? 'w-2 h-2 rounded-full bg-indigo-500' : 'w-2 h-2 rounded-full bg-amber-500';
    label.textContent = `Gemini (${appState.aiConfig.model || 'gemini-3.5-flash-lite'})`;
  } else if (p === 'claude') {
    dot.className = hasKey ? 'w-2 h-2 rounded-full bg-orange-500' : 'w-2 h-2 rounded-full bg-amber-500';
    label.textContent = `Claude (${appState.aiConfig.model || 'claude-sonnet-5-5'})`;
  } else if (p === 'xai') {
    dot.className = hasKey ? 'w-2 h-2 rounded-full bg-sky-500' : 'w-2 h-2 rounded-full bg-amber-500';
    label.textContent = `xAI (${appState.aiConfig.model || 'grok-4.3'})`;
  } else {
    dot.className = hasKey ? 'w-2 h-2 rounded-full bg-violet-500' : 'w-2 h-2 rounded-full bg-amber-500';
    label.textContent = `GPT/API (${appState.aiConfig.model || 'gpt-4.1-mini'})`;
  }
}

function renderScriptSelector() {
  const sel = document.getElementById('scriptSelector');
  sel.innerHTML = appState.scripts.map(s =>
    `<option value="${escapeHtml(s.id)}" ${s.id === appState.activeScriptId ? 'selected' : ''}>${escapeHtml(s.title)}</option>`
  ).join('');
}

function renderActsBar() {
  const s = getActiveScript();
  const bar = document.getElementById('actsTabBar');
  if (!s || !bar) return;
  ensureScriptActs(s);
  const acts = s.acts || [];
  const canDelete = acts.length > 1;
  const pillsHtml = acts.map(act => {
    const isActive = act.id === s.activeActId;
    const msgCount = (act.messages || []).filter(m => m && !m.isError).length;
    return `
      <div class="act-pill-wrap ${isActive ? 'is-active' : ''}">
        <button type="button" role="tab" aria-selected="${isActive ? 'true' : 'false'}" data-switch-act="${escapeHtml(act.id)}" class="act-pill-btn" title="${escapeHtml(act.title)}${act.scene ? ' · ' + escapeHtml(act.scene) : ''}（${msgCount} 則紀錄，雙擊重新命名）">
          ${isActive ? '<i data-lucide="map-pin" class="act-pin-icon w-3.5 h-3.5 text-amber-500 shrink-0"></i>' : ''}
          <span>${escapeHtml(act.title)}</span>
        </button>
        ${isActive ? `
          <button type="button" data-rename-act="${escapeHtml(act.id)}" class="act-edit-btn" title="重新命名此幕" aria-label="重新命名此幕">
            <i data-lucide="pencil" class="w-3 h-3"></i>
          </button>
          ${canDelete ? `
            <button type="button" data-delete-act="${escapeHtml(act.id)}" class="act-del-btn" title="刪除此幕" aria-label="刪除此幕">
              <i data-lucide="x" class="w-3 h-3"></i>
            </button>
          ` : ''}
        ` : ''}
      </div>
    `;
  }).join('');
  bar.innerHTML = `${pillsHtml}<button id="btnOpenNewAct" type="button" class="act-add-btn" title="開啟新一幕（切斷舊上下文，大幅減少 Token）"><i data-lucide="plus" class="w-3 h-3"></i><span>新一幕</span></button>`;
}

function renderPlotTab() {
  const s = getActiveScript();
  ensureScriptActs(s);
  document.getElementById('inputScriptTitle').value = s.title;
  document.getElementById('inputGenre').value = s.genre;
  document.getElementById('inputCurrentScene').value = s.currentScene;
  document.getElementById('inputWorldview').value = s.worldview;
  document.getElementById('inputStyleRules').value = s.styleRules;
  const sumEl = document.getElementById('inputStorySummary');
  if (sumEl) sumEl.value = s.storySummary || '';

  document.getElementById('stageGenreBadge').textContent = s.genre || '未分類';
  renderActsBar();
  const autoClueEl = document.getElementById('toggleAutoClues');
  if (autoClueEl) autoClueEl.checked = appState.aiConfig.autoUpdateClues !== false;

  const clueList = document.getElementById('clueList');
  if (s.clues.length === 0) {
    clueList.innerHTML = `<div class="text-[11px] text-slate-400 italic py-1">尚未加入線索或劇情變數</div>`;
  } else {
    clueList.innerHTML = s.clues.map((clue, idx) => `
      <div class="flex items-center gap-1.5 group">
        <input type="text" data-clue-idx="${idx}" value="${escapeHtml(clue)}" class="clue-input flex-1 bg-slate-50 dark:bg-[#1a1f2e] border border-slate-200 dark:border-slate-700/80 rounded-lg px-2.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/60" />
        <button data-del-clue="${idx}" class="p-1 rounded text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition" title="移除">
          <i data-lucide="x" class="w-3.5 h-3.5"></i>
        </button>
      </div>
    `).join('');
  }
  lucide.createIcons();
}

function renderCharactersTab() {
  const s = getActiveScript();
  document.getElementById('charCountBadge').textContent = String(s.characters.length);
  const autoToggle = document.getElementById('toggleAutoCharStatus');
  if (autoToggle) autoToggle.checked = appState.aiConfig.autoUpdateCharacterStatus !== false;

  // Active pills in top scene banner
  const activePills = document.getElementById('activeCharPills');
  const activeChars = s.characters.filter(c => c.active);
  if (activeChars.length === 0) {
    activePills.innerHTML = `<span class="text-[11px] text-slate-400">無在場角色</span>`;
  } else {
    activePills.innerHTML = activeChars.map(c => `
      <button data-mention-char="${escapeHtml(c.name)}" class="flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-500/20 border border-slate-200 dark:border-slate-700 text-[11px] font-medium transition shrink-0" title="點擊插入角色名稱至輸入框">
        <span>${escapeHtml(c.avatar || '👤')}</span>
        <span>${escapeHtml(c.name)}</span>
      </button>
    `).join('');
  }

  const list = document.getElementById('characterList');
  if (s.characters.length === 0) {
    list.innerHTML = `<div class="text-center py-8 text-xs text-slate-400">尚無人物，點擊上方「新增人物」開始建立。</div>`;
  } else {
    list.innerHTML = s.characters.map((c, idx) => {
      const cardClasses = [
        'char-card',
        idx === 0 ? 'is-protag' : '',
        c.isNew ? 'is-new' : '',
        !c.active ? 'is-offstage' : ''
      ].filter(Boolean).join(' ');

      const hasDetails = Boolean(c.appearance || c.physique || c.traits || c.motivation);
      const statusBadge = c.statusUpdated && !c.statusLocked
        ? '<span class="char-status-updated-pill" title="此輪劇情推演已更新狀態">● 已更新</span>'
        : '';
      const outfitBadge = c.outfitUpdated && !c.statusLocked
        ? '<span class="char-status-updated-pill" title="此輪劇情推演已更新服裝">● 已更新</span>'
        : '';

      const liveRows = [];
      if (c.status || c.statusLocked) {
        liveRows.push(`
          <div class="char-meta-row">
            <div class="char-meta-text min-w-0"><span class="char-meta-label">狀態</span>${c.status ? escapeHtml(c.status) : '<span class="opacity-60">（未設定）</span>'}</div>
            ${statusBadge}
          </div>
        `);
      }
      if (c.outfit) {
        liveRows.push(`
          <div class="char-meta-row">
            <div class="char-meta-text min-w-0"><span class="char-meta-label">服裝</span>${escapeHtml(c.outfit)}</div>
            ${outfitBadge}
          </div>
        `);
      }

      const detailItems = [];
      if (c.appearance) detailItems.push(`<div class="char-detail-item"><span class="char-detail-label">外表：</span>${escapeHtml(c.appearance)}</div>`);
      if (c.physique) detailItems.push(`<div class="char-detail-item"><span class="char-detail-label">身材：</span>${escapeHtml(c.physique)}</div>`);
      if (c.traits) detailItems.push(`<div class="char-detail-item"><span class="char-detail-label">性格：</span>${escapeHtml(c.traits)}</div>`);
      if (c.motivation) detailItems.push(`<div class="char-detail-item"><span class="char-detail-label">動機：</span>${escapeHtml(c.motivation)}</div>`);

      return `
        <div class="${cardClasses}" draggable="true" data-char-idx="${idx}">
          <div class="char-card-head">
            <div class="flex items-center gap-1.5 min-w-0">
              <button type="button" class="char-drag-handle" data-char-handle="${idx}" title="拖曳調整順序（第 1 位為主角）" aria-label="拖曳調整順序">
                <i data-lucide="grip-vertical" class="w-3.5 h-3.5"></i>
              </button>
              <div class="char-avatar-box">${escapeHtml(c.avatar || '👤')}</div>
              <div class="min-w-0">
                <div class="font-semibold text-sm flex items-center gap-1.5 flex-wrap">
                  <span class="truncate">${escapeHtml(c.name)}</span>
                  ${idx === 0 ? '<span class="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 shrink-0">主角</span>' : ''}
                  ${c.isNew ? '<span class="text-[10px] px-1.5 py-0.5 rounded bg-indigo-600 text-white shrink-0">✨ 新登場</span>' : ''}
                  ${c.statusLocked ? '<span class="char-status-locked-pill" title="已鎖定狀態與服裝，不會被 AI 自動覆蓋">🔒 鎖定</span>' : ''}
                </div>
                <div class="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">${escapeHtml(c.role || '未定身分')}</div>
              </div>
            </div>
            <div class="flex items-center gap-0.5 shrink-0">
              <button type="button" data-sync-one-char="${escapeHtml(c.id)}" class="char-sync-one-btn" title="依近期劇情單獨整理「${escapeHtml(c.name)}」的在場、狀態與服裝" aria-label="整理${escapeHtml(c.name)}狀態">
                <i data-lucide="sparkles" class="w-3 h-3"></i>
                <span>整理</span>
              </button>
              <button data-toggle-char="${escapeHtml(c.id)}" class="px-2 py-0.5 rounded-md text-[10px] font-medium border transition ${c.active ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30' : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 border-slate-300 dark:border-slate-700'}" title="切換在場/離場狀態">
                ${c.active ? '在場' : '離場'}
              </button>
              <button data-edit-char="${escapeHtml(c.id)}" class="p-1 rounded-md text-slate-400 hover:text-indigo-500 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition" title="編輯人物">
                <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
              </button>
            </div>
          </div>
          ${liveRows.length > 0 ? `<div class="char-live-stack">${liveRows.join('')}</div>` : ''}
          ${hasDetails ? `
            <details class="char-dossier-fold">
              <summary class="char-dossier-summary">
                <span>外型、身材與性格詳情</span>
                <i data-lucide="chevron-right" class="char-dossier-chevron w-3.5 h-3.5"></i>
              </summary>
              <div class="char-dossier-body">${detailItems.join('')}</div>
            </details>
          ` : ''}
        </div>
      `;
    }).join('');
  }
  lucide.createIcons();
}

let editingSnapshotId = null;
let comparingSnapshotId = null;

function renderSnapshots() {
  const s = getActiveScript();
  const list = document.getElementById('snapshotList');
  if (!s.snapshots || s.snapshots.length === 0) {
    list.innerHTML = `<div class="text-center py-8 text-xs text-slate-400">尚無存檔點。可點擊上方「建立存檔點」，或於任意對話使用「回朔至此」自動建立備份。</div>`;
    return;
  }
  list.innerHTML = s.snapshots.map(snap => {
    const isRenaming = editingSnapshotId === snap.id;
    const isComparing = comparingSnapshotId === snap.id;
    const diff = isComparing ? compareSnapshotWithCurrent(s, snap.id) : null;
    return `
      <div class="p-3 rounded-xl bg-slate-50 dark:bg-[#1a1f2e] border ${isComparing ? 'border-indigo-400 dark:border-indigo-500/60' : 'border-slate-200 dark:border-slate-700/80'} space-y-2">
        <div class="flex items-start justify-between gap-1.5">
          <div class="min-w-0 flex-1">
            ${isRenaming ? `
              <div class="flex items-center gap-1">
                <input id="renameSnapInput" type="text" maxlength="60" value="${escapeHtml(snap.label)}" class="flex-1 min-w-0 bg-white dark:bg-[#131722] border border-indigo-400 rounded-md px-2 py-0.5 text-xs focus:outline-none" />
                <button data-save-rename-snap="${escapeHtml(snap.id)}" class="px-2 py-0.5 rounded bg-indigo-600 text-white text-[11px]">存</button>
                <button data-cancel-rename-snap="true" class="px-1.5 py-0.5 rounded text-slate-400 text-[11px]">取消</button>
              </div>
            ` : `
              <div class="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">${escapeHtml(snap.label)}</div>
            `}
            <div class="text-[11px] text-slate-400 mt-0.5">${escapeHtml(snap.createdAt)} · ${snap.messageCount} 則紀錄</div>
          </div>
          <div class="flex items-center gap-0.5 shrink-0">
            <button data-rename-snap="${escapeHtml(snap.id)}" class="p-1 rounded text-slate-400 hover:text-indigo-500" title="重新命名分支">
              <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
            </button>
            <button data-compare-snap="${escapeHtml(snap.id)}" class="p-1 rounded ${isComparing ? 'text-indigo-500 bg-indigo-500/10' : 'text-slate-400 hover:text-indigo-500'}" title="與目前進度對比分支差異">
              <i data-lucide="git-compare" class="w-3.5 h-3.5"></i>
            </button>
            <button data-del-snap="${escapeHtml(snap.id)}" class="p-1 rounded text-slate-400 hover:text-rose-500" title="刪除存檔">
              <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
            </button>
          </div>
        </div>
        ${diff ? `
          <div class="p-2 rounded-lg bg-white/80 dark:bg-[#131722] border border-slate-200/80 dark:border-slate-800 text-[11px] space-y-1.5">
            <div class="flex items-center justify-between text-slate-500 dark:text-slate-400">
              <span>共同前段：<strong class="text-slate-700 dark:text-slate-200">#1–#${diff.sharedCount}</strong></span>
              <span>分支點後：現況 +${diff.currentAhead} / 此支 +${diff.snapshotAhead}</span>
            </div>
            <div class="text-slate-600 dark:text-slate-300"><span class="text-indigo-500 font-medium">此分支最新：</span>${escapeHtml(diff.snapshotLatestPreview)}…</div>
            <div class="text-slate-500 dark:text-slate-400"><span class="text-amber-500 font-medium">目前線最新：</span>${escapeHtml(diff.currentLatestPreview)}…</div>
          </div>
        ` : ''}
        <button data-restore-snap="${escapeHtml(snap.id)}" class="w-full py-1.5 rounded-lg bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 text-xs font-medium transition flex items-center justify-center gap-1">
          <i data-lucide="rotate-ccw" class="w-3 h-3"></i> 切換回此分支
        </button>
      </div>
    `;
  }).join('');
  lucide.createIcons();
}

function renderMessages() {
  const s = getActiveScript();
  const container = document.getElementById('messagesContainer');
  const showThinking = appState.aiConfig.showThinking;

  if (s.messages.length === 0 && !runtime.isGenerating) {
    container.innerHTML = `
      <div class="text-center py-16 space-y-3">
        <div class="w-12 h-12 mx-auto rounded-2xl bg-indigo-500/10 text-indigo-500 flex items-center justify-center">
          <i data-lucide="feather" class="w-6 h-6"></i>
        </div>
        <h3 class="font-semibold text-base text-slate-800 dark:text-slate-200">劇本已就緒</h3>
        <p class="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
          請在下方輸入開場行動、導演指令，或點擊「自動推進」讓 AI 根據左側設定撰寫第一幕。
        </p>
      </div>
    `;
  } else {
    container.innerHTML = s.messages.map((m, index) => {
      const isEditing = runtime.editingMessageId === m.id;
      const isLast = index === s.messages.length - 1;

      if (m.role === 'ai') {
        return `
          <article class="ui-card group rounded-2xl border ${m.isError ? 'border-rose-500/40' : ''} shadow-sm overflow-hidden fade-in">
            <!-- Header -->
            <div class="ui-card-head px-3.5 sm:px-4 py-2 border-b flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
              <div class="flex items-center gap-1.5 min-w-0">
                <span class="w-5 h-5 rounded-md bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <i data-lucide="sparkles" class="w-3 h-3"></i>
                </span>
                <span class="font-semibold text-slate-700 dark:text-slate-200 shrink-0">劇本推演</span>
                <span class="text-[11px] text-slate-400 font-mono truncate">#${index + 1} · ${escapeHtml(m.timestamp || '')}${m.usedModel ? ` · ${escapeHtml(m.usedModel)}` : ''}${m.usage ? ` · ${escapeHtml(formatTokenBadge(m.usage))}` : ''}</span>
              </div>
              <div class="flex items-center gap-0.5 sm:gap-1 shrink-0">
                <button data-edit-msg="${escapeHtml(m.id)}" class="px-1.5 sm:px-2 py-1 rounded-md text-[11px] text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 flex items-center gap-1" title="修改此段輸出">
                  <i data-lucide="pencil" class="w-3 h-3"></i><span class="hidden sm:inline">修改</span>
                </button>
                ${!isLast ? `
                  <button data-rewind-msg="${escapeHtml(m.id)}" class="px-1.5 sm:px-2 py-1 rounded-md text-[11px] text-amber-600 dark:text-amber-400 hover:bg-amber-500/15 flex items-center gap-1" title="回朔至此處（自動備份後續分支）">
                    <i data-lucide="history" class="w-3 h-3"></i><span>回朔</span>
                  </button>
                ` : ''}
                <button data-regen-msg="${escapeHtml(m.id)}" class="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-200/60 dark:hover:bg-slate-800" title="重新生成此段">
                  <i data-lucide="refresh-cw" class="w-3 h-3"></i>
                </button>
                <button data-copy-msg="${escapeHtml(m.id)}" class="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800" title="複製文字">
                  <i data-lucide="copy" class="w-3 h-3"></i>
                </button>
                <button data-clue-from-msg="${escapeHtml(m.id)}" class="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-emerald-500/10" title="收錄線索（若已反白文字將直接收錄）">
                  <i data-lucide="bookmark-plus" class="w-3 h-3"></i>
                </button>
              </div>
            </div>

            <!-- Collapsible AI Thinking Block -->
            ${showThinking && m.thinking && !isEditing ? `
              <details class="border-b border-slate-100 dark:border-slate-800/80 bg-indigo-50/40 dark:bg-indigo-950/20">
                <summary class="px-4 py-2 text-xs font-medium text-indigo-700 dark:text-indigo-300/90 cursor-pointer select-none flex items-center gap-1.5 hover:bg-indigo-500/5">
                  <i data-lucide="brain" class="w-3.5 h-3.5"></i>
                  <span>AI 思考與推演過程</span>
                  <span class="text-[10px] opacity-65 ml-1">（點擊展開 / 收合）</span>
                </summary>
                <div class="px-4 pb-3 pt-1 thinking-content text-slate-600 dark:text-slate-400 whitespace-pre-wrap border-t border-indigo-200/30 dark:border-indigo-500/15">${escapeHtml(m.thinking)}</div>
              </details>
            ` : ''}

            <!-- Body or Inline Editor -->
            <div class="p-4 sm:p-5">
              ${isEditing ? `
                <div class="space-y-2.5">
                  <label class="block text-[11px] font-medium text-slate-500">修改正文內容：</label>
                  <textarea id="editMsgContent" rows="6" class="w-full bg-slate-50 dark:bg-[#0f131d] border border-indigo-400 dark:border-indigo-500/60 rounded-xl p-3 text-sm leading-relaxed focus:outline-none">${escapeHtml(m.content)}</textarea>
                  <div class="flex justify-end gap-2">
                    <button data-cancel-edit="true" class="px-3 py-1.5 rounded-lg text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">取消</button>
                    <button data-save-edit="${escapeHtml(m.id)}" class="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white">儲存修改</button>
                  </div>
                </div>
              ` : `
                <div class="story-content">${renderFormattedStory(m.content)}</div>
                ${m.isError && m.errorDetail ? `
                  <details class="error-debug-details">
                    <summary class="error-debug-summary">
                      <i data-lucide="code-2" class="w-3.5 h-3.5"></i>
                      <span>查看詳細除錯資訊（點擊展開）</span>
                    </summary>
                    <pre class="error-debug-pre">${escapeHtml(m.errorDetail)}</pre>
                  </details>
                ` : ''}
              `}
            </div>
          </article>
        `;
      } else {
        const isDirector = m.role === 'director';
        return `
          <article class="group flex justify-end fade-in">
            <div class="w-full max-w-[92%] sm:max-w-[85%] rounded-2xl border ${isDirector ? 'bg-amber-50/80 dark:bg-amber-950/25 border-amber-200 dark:border-amber-500/30' : 'bg-indigo-600/10 dark:bg-indigo-500/15 border-indigo-200 dark:border-indigo-500/30'} p-3.5 sm:p-4">
              <div class="flex items-center justify-between gap-2 mb-1.5 text-[11px]">
                <div class="flex items-center gap-1.5 font-semibold ${isDirector ? 'text-amber-700 dark:text-amber-300' : 'text-indigo-700 dark:text-indigo-300'}">
                  <i data-lucide="${isDirector ? 'clapperboard' : 'user'}" class="w-3.5 h-3.5"></i>
                  <span>${isDirector ? '導演指令 (OOC)' : '玩家行動 / 對話'}</span>
                  <span class="font-mono font-normal opacity-60">#${index + 1} · ${escapeHtml(m.timestamp || '')}</span>
                </div>
                <div class="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                  <button data-edit-msg="${escapeHtml(m.id)}" class="px-1.5 py-0.5 rounded text-slate-500 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10" title="修改">
                    <i data-lucide="pencil" class="w-3 h-3"></i>
                  </button>
                  ${!isLast ? `
                    <button data-rewind-msg="${escapeHtml(m.id)}" class="px-1.5 py-0.5 rounded text-amber-600 dark:text-amber-400 hover:bg-amber-500/15 flex items-center gap-0.5" title="回朔至此">
                      <i data-lucide="history" class="w-3 h-3"></i><span>回朔</span>
                    </button>
                  ` : ''}
                  <button data-del-msg="${escapeHtml(m.id)}" class="px-1.5 py-0.5 rounded text-slate-400 hover:text-rose-500" title="刪除此則">
                    <i data-lucide="trash-2" class="w-3 h-3"></i>
                  </button>
                </div>
              </div>
              ${isEditing ? `
                <div class="space-y-2">
                  <textarea id="editMsgContent" rows="3" class="w-full bg-white dark:bg-[#0f131d] border border-indigo-400 rounded-xl p-2.5 text-sm focus:outline-none">${escapeHtml(m.content)}</textarea>
                  <div class="flex justify-end gap-2">
                    <button data-cancel-edit="true" class="px-2.5 py-1 rounded-lg text-xs text-slate-500 hover:bg-black/5">取消</button>
                    <button data-save-edit="${escapeHtml(m.id)}" class="px-3 py-1 rounded-lg text-xs font-medium bg-indigo-600 text-white">儲存</button>
                  </div>
                </div>
              ` : `
                <div class="story-content text-slate-800 dark:text-slate-100 whitespace-pre-wrap">${escapeHtml(m.content)}</div>
              `}
            </div>
          </article>
        `;
      }
    }).join('');
  }

  // Live Streaming Card
  if (runtime.isGenerating && runtime.streamingDraft) {
    const showThink = appState.aiConfig.showThinking && Boolean(runtime.streamingDraft.thinking);
    container.innerHTML += `
      <article id="streamingCard" class="ui-card rounded-2xl border shadow-sm overflow-hidden fade-in" style="border-color: var(--ui-accent-border)">
        <div class="ui-card-head px-3.5 sm:px-4 py-2 border-b flex items-center justify-between gap-2 text-xs">
          <div class="flex items-center gap-2 min-w-0">
            <div class="flex items-center gap-1 shrink-0">
              <span class="w-1.5 h-1.5 rounded-full bg-indigo-500 pulse-dot"></span>
              <span class="w-1.5 h-1.5 rounded-full bg-indigo-500 pulse-dot"></span>
              <span class="w-1.5 h-1.5 rounded-full bg-indigo-500 pulse-dot"></span>
            </div>
            <span class="font-semibold text-indigo-700 dark:text-indigo-300 shrink-0">串流推演中</span>
            <span id="streamingModelTag" class="text-[11px] text-slate-400 font-mono truncate">${runtime.streamingDraft.model ? `· ${escapeHtml(runtime.streamingDraft.model)}` : ''}</span>
          </div>
        </div>
        <details id="streamingThinkWrap" open class="${showThink ? '' : 'hidden'} border-b border-slate-100 dark:border-slate-800/80 bg-indigo-50/40 dark:bg-indigo-950/20">
          <summary class="px-4 py-2 text-xs font-medium text-indigo-700 dark:text-indigo-300/90 cursor-pointer select-none flex items-center gap-1.5">
            <i data-lucide="brain" class="w-3.5 h-3.5"></i>
            <span>AI 即時思考中...</span>
          </summary>
          <div id="streamingThinkBody" class="px-4 pb-3 pt-1 thinking-content text-slate-600 dark:text-slate-400 whitespace-pre-wrap border-t border-indigo-200/30 dark:border-indigo-500/15">${escapeHtml(runtime.streamingDraft.thinking)}</div>
        </details>
        <div class="p-4 sm:p-5">
          <div id="streamingStatusText" class="${runtime.streamingDraft.statusText ? '' : 'hidden'} text-xs text-slate-500 dark:text-slate-400 mb-1">${escapeHtml(runtime.streamingDraft.statusText || '')}</div>
          <div id="streamingBody" class="story-content">${runtime.streamingDraft.content ? renderFormattedStory(runtime.streamingDraft.content) + '<span class="inline-block w-1.5 h-4 ml-0.5 align-middle bg-indigo-500 animate-pulse rounded-sm"></span>' : ''}</div>
        </div>
      </article>
    `;
  }

  renderSuggestions();
  lucide.createIcons();
  requestAnimationFrame(updateScrollEdgeButton);
}

function renderSuggestions() {
  const s = getActiveScript();
  const sugContainer = document.getElementById('suggestionsContainer');
  if (!sugContainer) return;
  if (runtime.isGenerating) {
    sugContainer.setAttribute('aria-busy', 'false');
    sugContainer.innerHTML = '';
    return;
  }
  const activeAct = getActiveAct(s);
  const lastAi = getLatestAiMessage(s);
  const fb = buildContextualFallbacks(s);
  const isDirector = appState.inputMode === 'director';
  const key = isDirector ? 'directorIdeas' : 'suggestions';
  const items = (lastAi && Array.isArray(lastAi[key]) && lastAi[key].length > 0)
    ? lastAi[key]
    : ((activeAct && Array.isArray(activeAct[key]) && activeAct[key].length > 0)
        ? activeAct[key]
        : fb[key]);
  const isRefreshing = runtime.refreshingSuggestionsMode === appState.inputMode;
  sugContainer.setAttribute('aria-busy', isRefreshing ? 'true' : 'false');

  if (items.length > 0) {
    sugContainer.innerHTML = items.map(sug => `
      <button data-use-suggestion="${escapeHtml(sug)}" ${isRefreshing ? 'disabled' : ''} class="shrink-0 text-left text-xs px-3 py-1.5 rounded-full transition truncate max-w-[82vw] sm:max-w-full border ${
        isRefreshing ? 'opacity-50 pointer-events-none ' : ''
      }${
        isDirector
          ? 'bg-amber-50/80 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-900/40 border-amber-200 dark:border-amber-500/40 text-amber-800 dark:text-amber-200'
          : 'bg-white dark:bg-[#161b28] hover:bg-indigo-50 dark:hover:bg-indigo-500/20 border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-300 hover:border-indigo-300 dark:hover:border-indigo-500/50'
      }">
        ${isDirector ? '🎬' : '✦'} ${escapeHtml(sug)}
      </button>
    `).join('');
  } else {
    sugContainer.innerHTML = '';
  }
}

function renderInputModeButtons() {
  document.querySelectorAll('.input-mode-group[data-mode-group]').forEach(group => {
    const groupMode = group.dataset.modeGroup;
    group.classList.toggle('is-active-action', groupMode === 'action' && appState.inputMode === 'action');
    group.classList.toggle('is-active-director', groupMode === 'director' && appState.inputMode === 'director');
  });
  document.querySelectorAll('.input-mode-btn[data-mode]').forEach(btn => {
    btn.setAttribute('aria-pressed', btn.dataset.mode === appState.inputMode ? 'true' : 'false');
  });
  document.querySelectorAll('.input-mode-refresh-btn[data-refresh-suggestions]').forEach(btn => {
    const btnMode = btn.dataset.refreshSuggestions;
    const isThisRefreshing = runtime.refreshingSuggestionsMode === btnMode;
    btn.classList.toggle('is-refreshing', isThisRefreshing);
    btn.disabled = Boolean(runtime.isGenerating || runtime.refreshingSuggestionsMode);
    btn.setAttribute('aria-busy', isThisRefreshing ? 'true' : 'false');
    const label = isThisRefreshing
      ? '正在刷新選項...'
      : (btnMode === 'director' ? '刷新導演指令選項' : '刷新行動 / 對話選項');
    btn.setAttribute('title', label);
    btn.setAttribute('aria-label', label);
  });

  const s = getActiveScript();
  const activeAct = getActiveAct(s);
  const lastAi = getLatestAiMessage(s);
  const fb = buildContextualFallbacks(s);
  const directorSample = lastAi?.directorIdeas?.[0] || activeAct?.directorIdeas?.[0] || fb.directorIdeas[0];
  const textarea = document.getElementById('userInput');
  textarea.placeholder = appState.inputMode === 'director'
    ? `輸入導演靈感（例如：${directorSample.slice(0, 22)}...）`
    : '輸入行動或對話...';
  renderSuggestions();
}

function renderSidebarTabs() {
  document.querySelectorAll('.sidebar-tab').forEach(btn => {
    const active = btn.dataset.tab === appState.activeTab;
    btn.className = `sidebar-tab flex-1 flex items-center justify-center gap-1 py-2 px-1 text-xs font-medium rounded-t-lg border-b-2 transition whitespace-nowrap ${
      active
        ? 'border-indigo-500 text-indigo-600 dark:text-indigo-400 bg-indigo-50/40 dark:bg-indigo-500/10'
        : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
    }`;
  });
  document.getElementById('tabPlot').classList.toggle('hidden', appState.activeTab !== 'plot');
  document.getElementById('tabCharacters').classList.toggle('hidden', appState.activeTab !== 'characters');
  document.getElementById('tabSnapshots').classList.toggle('hidden', appState.activeTab !== 'snapshots');
}

function updateScrollEdgeButton() {
  const stream = document.getElementById('storyStream');
  const btn = document.getElementById('btnScrollEdge');
  if (!stream || !btn) return;
  const scrollable = stream.scrollHeight - stream.clientHeight > 60;
  if (!scrollable) {
    btn.classList.add('opacity-0', 'pointer-events-none');
    return;
  }
  btn.classList.remove('opacity-0', 'pointer-events-none');
  const atBottom = stream.scrollHeight - stream.scrollTop - stream.clientHeight <= 80;
  const dir = atBottom ? 'up' : 'down';
  btn.dataset.direction = dir;
  const label = atBottom ? '回到劇本頂端' : '直達最新劇情';
  btn.setAttribute('title', label);
  btn.setAttribute('aria-label', label);
}

function scrollToBottom() {
  const stream = document.getElementById('storyStream');
  requestAnimationFrame(() => {
    stream.scrollTop = stream.scrollHeight;
    updateScrollEdgeButton();
  });
}

function renderAll() {
  applyThemeAndFont();
  renderAiStatusPill();
  renderScriptSelector();
  renderSidebarTabs();
  renderPlotTab();
  renderCharactersTab();
  renderSnapshots();
  renderMessages();
  renderInputModeButtons();
}

// =========================================================
// 7. MODALS LOGIC (Character, AI Settings, Script Manager)


function openModal(id) {
  const m = document.getElementById(id);
  if (m) {
    m.classList.remove('hidden');
    m.classList.add('flex');
  }
}

let isCreatingNewAct = false;

function closeModal(id) {
  if (id === 'modalNewAct' && isCreatingNewAct) return;
  const m = document.getElementById(id);
  if (m) {
    m.classList.add('hidden');
    m.classList.remove('flex');
  }
  if (id === 'modalAiSettings') {
    closeModelGuidePopover();
  }
}

let modelGuidePinned = false;
let modelGuideHideTimer = null;

function positionModelGuidePopover() {
  const btn = document.getElementById('btnModelGuideTip');
  const pop = document.getElementById('modelGuidePopover');
  if (!btn || !pop || pop.classList.contains('hidden')) return;
  const btnRect = btn.getBoundingClientRect();
  const popRect = pop.getBoundingClientRect();
  const margin = 12;
  const gap = 8;

  let left = btnRect.left;
  const maxLeft = Math.max(margin, window.innerWidth - popRect.width - margin);
  left = Math.min(Math.max(margin, left), maxLeft);

  let top = btnRect.bottom + gap;
  if (top + popRect.height > window.innerHeight - margin && btnRect.top - popRect.height - gap >= margin) {
    top = btnRect.top - popRect.height - gap;
  }
  const maxTop = Math.max(margin, window.innerHeight - popRect.height - margin);
  top = Math.min(Math.max(margin, top), maxTop);

  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

const MODEL_GUIDES = {
  gemini: {
    title: 'Gemini 免費扮演・模型 CP 值指南',
    items: [
      {
        tone: 'emerald',
        heading: '1. 首選主力：gemini-3.5-flash-lite',
        model: 'gemini-3.5-flash-lite',
        desc: '免費每日額度（RPD）大、速度極快且不易 503，繁中角色扮演與劇本標籤最穩，日常推劇首選。'
      },
      {
        tone: 'indigo',
        heading: '2. 關鍵劇情補強：gemini-3.6-flash',
        model: 'gemini-3.6-flash',
        desc: '文筆細膩度、長線伏筆與情緒張力更佳，適合大場面或高潮轉折時切換（免費次數較少）。'
      },
      {
        tone: 'slate',
        heading: '3. 超大量備用：Gemma 系列（gemma-3-27b-it / gemma-4）',
        model: '',
        desc: '免費每日額度最高，但繁中扮演與標籤服從度較弱，且部分型號不支援 system_instruction（可能回 400），不建議當主力。'
      }
    ],
    tip: '不同模型的免費 RPD 額度分開計算，建議主力用 flash-lite 並開啟下方「自動降級」。',
    linkText: '前往 AI Studio 查即時額度 →',
    linkUrl: 'https://aistudio.google.com/'
  },
  openai: {
    title: 'OpenAI GPT・選型攻略',
    items: [
      {
        tone: 'emerald',
        heading: '1. 性價比主力：gpt-4.1-mini',
        model: 'gpt-4.1-mini',
        url: 'https://api.openai.com/v1',
        desc: '繁中語感自然、長對話與 <thinking> / <suggestions> 標籤服從度極穩，日常扮演 CP 值最高。'
      },
      {
        tone: 'indigo',
        heading: '2. 旗艦細膩敘事：gpt-4.1',
        model: 'gpt-4.1',
        url: 'https://api.openai.com/v1',
        desc: '複雜群像戲、多線伏筆推進與角色個性一致性最強，適合重視文筆深度與邏輯的長劇本。'
      },
      {
        tone: 'slate',
        heading: '3. 輕快極省備選：gpt-4.1-nano',
        model: 'gpt-4.1-nano',
        url: 'https://api.openai.com/v1',
        desc: '延遲低、單價極低，適合快速測試劇本分支或短回合高頻互動。'
      }
    ],
    tip: '點上方「套用」會切換至 OpenAI 官方端點並切到 OpenAI 專屬金鑰，不會把別家 Key 帶過來。',
    linkText: '前往 OpenAI Platform →',
    linkUrl: 'https://platform.openai.com/'
  },
  deepseek: {
    title: 'DeepSeek・選型攻略',
    items: [
      {
        tone: 'sky',
        heading: '1. 主力敘事：deepseek-flash',
        model: 'deepseek-flash',
        url: 'https://api.deepseek.com/v1',
        desc: '高速高吞吐且保留極佳中文小說文筆，價格極低，擅長古風武俠、都市情感與懸疑渲染。'
      },
      {
        tone: 'indigo',
        heading: '2. 深度推理：deepseek-reasoner',
        model: 'deepseek-reasoner',
        url: 'https://api.deepseek.com/v1',
        desc: '支援思考鏈 reasoning_content，適合高難度本格推理與嚴謹伏筆佈局（首字稍慢）。'
      }
    ],
    tip: '使用 DeepSeek 請貼上 DeepSeek Platform 申請的專屬 API Key（依 Base URL 獨立儲存）。',
    linkText: '前往 DeepSeek Platform →',
    linkUrl: 'https://platform.deepseek.com/'
  },
  openrouter: {
    title: 'OpenRouter・選型攻略',
    items: [
      {
        tone: 'violet',
        heading: '1. 扮演王牌：anthropic/claude-sonnet-5.5',
        model: 'anthropic/claude-sonnet-5.5',
        url: 'https://openrouter.ai/api/v1',
        desc: '透過 OpenRouter 統一帳單呼叫 Claude Sonnet 5.5，角色心理張力與文筆表現極佳。'
      },
      {
        tone: 'sky',
        heading: '2. 高 CP 敘事：deepseek/deepseek-v4.1-flash',
        model: 'deepseek/deepseek-v4.1-flash',
        url: 'https://openrouter.ai/api/v1',
        desc: '高速度與高性價比的中文小說敘事模型，長對話表現流暢。'
      },
      {
        tone: 'emerald',
        heading: '3. 開源旗艦：openai/gpt-oss-120b',
        model: 'openai/gpt-oss-120b',
        url: 'https://openrouter.ai/api/v1',
        desc: 'OpenAI 開源權重旗艦推理模型，格式穩定且價格親民。'
      }
    ],
    tip: 'OpenRouter 金鑰與其他相容站點完全分開儲存，可自由填入站上任意 model slug。',
    linkText: '前往 OpenRouter 模型列表 →',
    linkUrl: 'https://openrouter.ai/models'
  },
  groq: {
    title: 'Groq・免費極速選型攻略',
    items: [
      {
        tone: 'amber',
        heading: '1. 免費主力：openai/gpt-oss-120b',
        model: 'openai/gpt-oss-120b',
        url: 'https://api.groq.com/openai/v1',
        desc: 'Groq 免費提供高速推論（~500 tokens/s），適合高頻率互動扮演與複雜指令遵循。'
      },
      {
        tone: 'slate',
        heading: '2. 極速輕量：openai/gpt-oss-20b',
        model: 'openai/gpt-oss-20b',
        url: 'https://api.groq.com/openai/v1',
        desc: '極致低延遲（~1,000 tokens/s）與高免費配額，適合短回合或快速分支試玩。'
      }
    ],
    tip: '請貼上 gsk_ 開頭的 Groq 專屬 API Key（換網址或點套用不會沿用 OpenAI Key）。',
    linkText: '前往 Groq Console →',
    linkUrl: 'https://console.groq.com/'
  },
  claude: {
    title: 'Anthropic Claude・選型攻略',
    items: [
      {
        tone: 'orange',
        heading: '1. 角色扮演首選：claude-sonnet-5-5',
        model: 'claude-sonnet-5-5',
        desc: '新一代扮演主力，細膩心理描寫、人物張力、對話節奏與潛台詞表現最強且回應更快。'
      },
      {
        tone: 'emerald',
        heading: '2. 輕快省費：claude-haiku-5-5',
        model: 'claude-haiku-5-5',
        desc: '回應最快、成本最低，適合日常推進劇情或頻繁互動的支線場景。'
      },
      {
        tone: 'indigo',
        heading: '3. 頂級長線推理：claude-opus-5-5',
        model: 'claude-opus-5-5',
        desc: '複雜群像戲、多重伏筆回收與高潮大場面最強，但費用最高。'
      }
    ],
    tip: 'Claude 5.5 已停用自訂 temperature 參數（系統已自動省略並停用滑桿），並已自動附帶瀏覽器直連 CORS 標頭。',
    linkText: '前往 Anthropic Console →',
    linkUrl: 'https://console.anthropic.com/'
  },
  xai: {
    title: 'xAI Grok・選型攻略',
    items: [
      {
        tone: 'sky',
        heading: '1. 日常與長線首選：grok-4.3',
        model: 'grok-4.3',
        desc: '百萬上下文、反應快、語氣生動且指令遵循穩定，適合各類型文字劇本扮演。'
      },
      {
        tone: 'violet',
        heading: '2. 旗艦深度推理：grok-4.7',
        model: 'grok-4.7',
        desc: '最強世界觀推演與複雜多方博弈能力，適合硬核懸疑、科幻或策略劇本。'
      }
    ],
    tip: '已內建 xAI 原生端點 https://api.x.ai/v1，只需貼上 xai- 開頭的 API Key 即可串流推演。',
    linkText: '前往 xAI Console →',
    linkUrl: 'https://console.x.ai/'
  }
};

const GUIDE_CARD_STYLES = {
  emerald: {
    box: 'bg-emerald-50/70 dark:bg-emerald-500/10 border-emerald-200/80 dark:border-emerald-500/30',
    title: 'text-emerald-700 dark:text-emerald-300',
    btn: 'bg-emerald-600 hover:bg-emerald-500 text-white'
  },
  indigo: {
    box: 'bg-indigo-50/70 dark:bg-indigo-500/10 border-indigo-200/80 dark:border-indigo-500/30',
    title: 'text-indigo-700 dark:text-indigo-300',
    btn: 'bg-indigo-600 hover:bg-indigo-500 text-white'
  },
  sky: {
    box: 'bg-sky-50/70 dark:bg-sky-500/10 border-sky-200/80 dark:border-sky-500/30',
    title: 'text-sky-700 dark:text-sky-300',
    btn: 'bg-sky-600 hover:bg-sky-500 text-white'
  },
  amber: {
    box: 'bg-amber-50/70 dark:bg-amber-500/10 border-amber-200/80 dark:border-amber-500/30',
    title: 'text-amber-700 dark:text-amber-300',
    btn: 'bg-amber-600 hover:bg-amber-500 text-white'
  },
  orange: {
    box: 'bg-orange-50/70 dark:bg-orange-500/10 border-orange-200/80 dark:border-orange-500/30',
    title: 'text-orange-700 dark:text-orange-300',
    btn: 'bg-orange-600 hover:bg-orange-500 text-white'
  },
  violet: {
    box: 'bg-violet-50/70 dark:bg-violet-500/10 border-violet-200/80 dark:border-violet-500/30',
    title: 'text-violet-700 dark:text-violet-300',
    btn: 'bg-violet-600 hover:bg-violet-500 text-white'
  },
  slate: {
    box: 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700/80',
    title: 'text-slate-700 dark:text-slate-200',
    btn: 'bg-slate-600 hover:bg-slate-500 text-white'
  }
};

function resolveGuideKey(provider) {
  if (provider === 'openai') {
    const url = (document.getElementById('inputApiBaseUrl')?.value || '').toLowerCase();
    if (url.includes('deepseek.com')) return 'deepseek';
    if (url.includes('openrouter.ai')) return 'openrouter';
    if (url.includes('groq.com')) return 'groq';
    return 'openai';
  }
  return MODEL_GUIDES[provider] ? provider : 'gemini';
}

function renderModelGuideContent(provider) {
  const guide = MODEL_GUIDES[resolveGuideKey(provider)] || MODEL_GUIDES.gemini;
  const titleEl = document.getElementById('modelGuideTitle');
  const bodyEl = document.getElementById('modelGuideBody');
  const footerEl = document.getElementById('modelGuideFooter');
  if (!titleEl || !bodyEl || !footerEl) return;

  titleEl.textContent = guide.title;
  bodyEl.innerHTML = guide.items.map(item => {
    const st = GUIDE_CARD_STYLES[item.tone] || GUIDE_CARD_STYLES.slate;
    const applyBtn = item.model
      ? `<button type="button" data-pick-model="${escapeHtml(item.model)}"${item.url ? ` data-pick-url="${escapeHtml(item.url)}"` : ''} class="shrink-0 px-2 py-0.5 rounded-md text-[11px] font-medium ${st.btn} transition">套用</button>`
      : '';
    return `
      <div class="p-2.5 rounded-xl border ${st.box}">
        <div class="flex items-center justify-between gap-2 mb-1">
          <span class="font-semibold ${st.title}">${escapeHtml(item.heading)}</span>
          ${applyBtn}
        </div>
        <p class="text-[11px] text-slate-600 dark:text-slate-300">${escapeHtml(item.desc)}</p>
      </div>
    `;
  }).join('');

  footerEl.innerHTML = `
    <p>${escapeHtml(guide.tip)}</p>
    <a href="${escapeHtml(guide.linkUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline font-medium w-fit">
      <span>${escapeHtml(guide.linkText)}</span>
    </a>
  `;
}

function openModelGuidePopover(pin = false) {
  const btn = document.getElementById('btnModelGuideTip');
  const pop = document.getElementById('modelGuidePopover');
  if (!btn || !pop) return;
  if (modelGuideHideTimer) {
    clearTimeout(modelGuideHideTimer);
    modelGuideHideTimer = null;
  }
  if (pin) modelGuidePinned = true;
  renderModelGuideContent(tempSelectedProvider);
  pop.classList.remove('hidden');
  btn.setAttribute('aria-expanded', 'true');
  positionModelGuidePopover();
}

function closeModelGuidePopover() {
  const btn = document.getElementById('btnModelGuideTip');
  const pop = document.getElementById('modelGuidePopover');
  if (modelGuideHideTimer) {
    clearTimeout(modelGuideHideTimer);
    modelGuideHideTimer = null;
  }
  modelGuidePinned = false;
  if (pop) pop.classList.add('hidden');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

function scheduleCloseModelGuidePopover() {
  if (modelGuideHideTimer) clearTimeout(modelGuideHideTimer);
  modelGuideHideTimer = setTimeout(() => {
    if (!modelGuidePinned) closeModelGuidePopover();
  }, 180);
}

let activeAvatarCategory = 'all';

function setAvatarPickerOpen(open) {
  const panel = document.getElementById('avatarPickerPanel');
  const toggleBtn = document.getElementById('btnToggleAvatarPicker');
  if (!panel) return;
  panel.classList.toggle('hidden', !open);
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    toggleBtn.classList.toggle('is-open', Boolean(open));
  }
  if (open) {
    renderAvatarPresetPicker();
  }
}

function renderAvatarPresetPicker() {
  const tabsEl = document.getElementById('avatarCategoryTabs');
  const gridEl = document.getElementById('avatarPresetGrid');
  const inputEl = document.getElementById('editCharAvatar');
  if (!tabsEl || !gridEl) return;

  const currentAvatar = (inputEl ? inputEl.value : '').trim();
  const cats = [{ id: 'all', label: '全部' }, ...AVATAR_PRESET_CATEGORIES.map(c => ({ id: c.id, label: c.label }))];
  tabsEl.innerHTML = cats.map(c => `
    <button type="button" data-avatar-cat="${escapeHtml(c.id)}" class="avatar-cat-btn ${activeAvatarCategory === c.id ? 'is-active' : ''}">${escapeHtml(c.label)}</button>
  `).join('');

  const items = activeAvatarCategory === 'all'
    ? AVATAR_PRESET_CATEGORIES.flatMap(c => c.items)
    : (AVATAR_PRESET_CATEGORIES.find(c => c.id === activeAvatarCategory)?.items || []);
  gridEl.innerHTML = items.map(emoji => `
    <button type="button" data-avatar-pick="${escapeHtml(emoji)}" class="avatar-preset-btn ${currentAvatar === emoji ? 'is-selected' : ''}" title="${escapeHtml(emoji)}">${escapeHtml(emoji)}</button>
  `).join('');
}

function openCharacterModal(charId = null) {
  const s = getActiveScript();
  const char = charId ? s.characters.find(c => c.id === charId) : null;
  document.getElementById('charModalTitle').textContent = char ? '編輯人物檔案' : '新增人物';
  document.getElementById('editCharId').value = char ? char.id : '';
  document.getElementById('editCharAvatar').value = char ? (char.avatar || '👤') : '🎭';
  document.getElementById('editCharName').value = char ? char.name : '';
  document.getElementById('editCharRole').value = char ? (char.role || '') : '';
  document.getElementById('editCharAppearance').value = char ? (char.appearance || '') : '';
  document.getElementById('editCharPhysique').value = char ? (char.physique || '') : '';
  document.getElementById('editCharOutfit').value = char ? (char.outfit || '') : '';
  document.getElementById('editCharStatus').value = char ? (char.status || '') : '';
  document.getElementById('editCharTraits').value = char ? (char.traits || '') : '';
  document.getElementById('editCharMotivation').value = char ? (char.motivation || '') : '';
  document.getElementById('editCharActive').checked = char ? char.active : true;
  const lockedEl = document.getElementById('editCharStatusLocked');
  if (lockedEl) lockedEl.checked = Boolean(char?.statusLocked);
  document.getElementById('btnDeleteCharInModal').classList.toggle('hidden', !char);
  setAvatarPickerOpen(false);
  renderAvatarPresetPicker();
  openModal('modalCharacter');
}

let tempSelectedProvider = 'mock';
let tempApiKeys = { gemini: '', openai: '', claude: '', xai: '' };
let tempApiKeysByBaseUrl = {};
let tempOpenaiBaseUrl = 'https://api.openai.com/v1';
let tempModelsByProvider = {
  gemini: 'gemini-3.5-flash-lite',
  openai: 'gpt-4.1-mini',
  claude: 'claude-sonnet-5-5',
  xai: 'grok-4.3'
};
let tempModelsByBaseUrl = {};

function keyLabelForProvider(provider) {
  if (provider === 'gemini') return 'Gemini API Key（支援 AIza / AQ.，各引擎金鑰獨立儲存）';
  if (provider === 'claude') return 'Anthropic Claude API Key（sk-ant-...，各引擎金鑰獨立儲存）';
  if (provider === 'xai') return 'xAI Grok API Key（xai-...，各引擎金鑰獨立儲存）';
  if (provider === 'openai') return 'API Key（依 Base URL 獨立儲存，切換站點不會混用）';
  return 'API Key（預設僅保留於目前分頁，各引擎金鑰獨立儲存）';
}

function keyPlaceholderForProvider(provider) {
  if (provider === 'gemini') return '貼上 Gemini API Key（AIza... 或 AQ....）';
  if (provider === 'claude') return '貼上 Anthropic API Key（sk-ant-...）';
  if (provider === 'xai') return '貼上 xAI API Key（xai-...）';
  if (provider === 'openai') return '貼上目前 Base URL 對應的 API Key（sk-... / gsk_...）';
  return '貼上 API Key...';
}

function switchOpenaiBaseUrlInModal(newUrl, forcedModel = null, savePrev = true) {
  const keyInput = document.getElementById('inputApiKey');
  const modelInput = document.getElementById('inputApiModel');
  if (savePrev && tempSelectedProvider === 'openai' && tempOpenaiBaseUrl) {
    tempApiKeysByBaseUrl[tempOpenaiBaseUrl] = keyInput.value.trim();
    const prevModel = modelInput.value.trim();
    if (prevModel) tempModelsByBaseUrl[tempOpenaiBaseUrl] = prevModel;
  }
  tempOpenaiBaseUrl = normalizeBaseUrlKey(newUrl);
  keyInput.value = tempApiKeysByBaseUrl[tempOpenaiBaseUrl] || '';
  const nextModel = forcedModel || tempModelsByBaseUrl[tempOpenaiBaseUrl] || defaultModelForBaseUrl(tempOpenaiBaseUrl);
  modelInput.value = nextModel;
  modelInput.placeholder = defaultModelForBaseUrl(tempOpenaiBaseUrl);
  if (forcedModel) {
    tempModelsByBaseUrl[tempOpenaiBaseUrl] = forcedModel;
  }
}

function openAiSettingsModal() {
  const cfg = appState.aiConfig;
  tempApiKeys = {
    gemini: '',
    openai: '',
    claude: '',
    xai: '',
    ...(cfg.apiKeys && typeof cfg.apiKeys === 'object' ? cfg.apiKeys : {})
  };
  tempApiKeysByBaseUrl = {
    ...(cfg.apiKeysByBaseUrl && typeof cfg.apiKeysByBaseUrl === 'object' ? cfg.apiKeysByBaseUrl : {})
  };
  tempOpenaiBaseUrl = normalizeBaseUrlKey(cfg.baseUrl);
  if (cfg.provider === 'openai' && cfg.apiKey && !tempApiKeysByBaseUrl[tempOpenaiBaseUrl]) {
    tempApiKeysByBaseUrl[tempOpenaiBaseUrl] = cfg.apiKey;
  } else if (cfg.provider !== 'mock' && cfg.provider !== 'openai' && cfg.apiKey && !tempApiKeys[cfg.provider]) {
    tempApiKeys[cfg.provider] = cfg.apiKey;
  }
  tempModelsByProvider = {
    gemini: 'gemini-3.5-flash-lite',
    openai: 'gpt-4.1-mini',
    claude: 'claude-sonnet-5-5',
    xai: 'grok-4.3',
    ...(cfg.modelsByProvider && typeof cfg.modelsByProvider === 'object' ? cfg.modelsByProvider : {})
  };
  tempModelsByBaseUrl = {
    ...(cfg.modelsByBaseUrl && typeof cfg.modelsByBaseUrl === 'object' ? cfg.modelsByBaseUrl : {})
  };
  if (cfg.provider === 'openai' && cfg.model) {
    tempModelsByBaseUrl[tempOpenaiBaseUrl] = cfg.model;
  } else if (cfg.provider !== 'mock' && cfg.model) {
    tempModelsByProvider[cfg.provider] = cfg.model;
  }
  document.getElementById('inputApiBaseUrl').value = cfg.baseUrl || 'https://api.openai.com/v1';
  document.getElementById('togglePersistApiKey').checked = Boolean(cfg.persistApiKey);
  document.getElementById('inputTemperature').value = cfg.temperature ?? 0.8;
  document.getElementById('tempValLabel').textContent = String(cfg.temperature ?? 0.8);
  document.getElementById('inputThinkingLevel').value = cfg.thinkingLevel || 'low';
  document.getElementById('inputMemoryWindow').value = String(cfg.memoryWindow || 20);
  document.getElementById('inputReplyLength').value = cfg.replyLength || 'standard';
  document.getElementById('toggleShowThinking').checked = cfg.showThinking !== false;
  document.getElementById('toggleAutoCharStatusInAi').checked = cfg.autoUpdateCharacterStatus !== false;
  document.getElementById('toggleAutoCluesInAi').checked = cfg.autoUpdateClues !== false;
  document.getElementById('toggleAutoFallback').checked = cfg.autoFallback !== false;
  document.getElementById('promptPreviewBox').classList.add('hidden');
  tempSelectedProvider = cfg.provider || 'mock';
  selectProviderInModal(tempSelectedProvider, { skipSavePrev: true });
  openModal('modalAiSettings');
}

function selectProviderInModal(provider, opts = {}) {
  const keyInput = document.getElementById('inputApiKey');
  const modelInput = document.getElementById('inputApiModel');
  if (!opts.skipSavePrev && tempSelectedProvider !== 'mock') {
    const curKey = keyInput.value.trim();
    const curModel = modelInput.value.trim();
    if (tempSelectedProvider === 'openai') {
      tempApiKeysByBaseUrl[tempOpenaiBaseUrl] = curKey;
      if (curModel) tempModelsByBaseUrl[tempOpenaiBaseUrl] = curModel;
    } else {
      tempApiKeys[tempSelectedProvider] = curKey;
      if (curModel) tempModelsByProvider[tempSelectedProvider] = curModel;
    }
  }

  tempSelectedProvider = provider;
  document.querySelectorAll('.provider-btn').forEach(btn => {
    const active = btn.dataset.provider === provider;
    btn.className = `provider-btn px-2.5 py-2 rounded-xl border text-xs font-medium text-center transition ${btn.dataset.provider === 'xai' ? 'col-span-2 sm:col-span-1 ' : ''}${
      active
        ? 'bg-indigo-600 text-white border-indigo-500 shadow-sm'
        : 'bg-slate-50 dark:bg-[#1f2638] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
    }`;
  });
  document.getElementById('apiConfigFields').classList.toggle('hidden', provider === 'mock');
  document.getElementById('baseUrlFieldWrap').classList.toggle('hidden', provider !== 'openai');

  const toggleFlexWrap = (id, show) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle('hidden', !show);
    el.classList.toggle('flex', show);
  };
  toggleFlexWrap('openaiPresetsWrap', provider === 'openai');
  toggleFlexWrap('geminiQuickModels', provider === 'gemini');
  toggleFlexWrap('openaiQuickModels', provider === 'openai');
  toggleFlexWrap('claudeQuickModels', provider === 'claude');
  toggleFlexWrap('xaiQuickModels', provider === 'xai');

  const thinkWrap = document.getElementById('thinkingLevelFieldWrap');
  if (thinkWrap) thinkWrap.classList.toggle('hidden', provider !== 'gemini');
  const fallbackWrap = document.getElementById('autoFallbackFieldWrap');
  if (fallbackWrap) fallbackWrap.classList.toggle('hidden', provider !== 'gemini');
  const tuningGrid = document.getElementById('aiTuningGrid');
  if (tuningGrid) {
    tuningGrid.classList.toggle('sm:grid-cols-3', provider === 'gemini');
    tuningGrid.classList.toggle('sm:grid-cols-2', provider !== 'gemini');
  }
  const keyLabelEl = document.getElementById('labelApiKeyTitle');
  if (keyLabelEl) keyLabelEl.textContent = keyLabelForProvider(provider);

  const tempInput = document.getElementById('inputTemperature');
  const tempLabel = document.getElementById('tempValLabel');
  if (tempInput && tempLabel) {
    const isClaude = provider === 'claude';
    tempInput.disabled = isClaude;
    tempInput.classList.toggle('opacity-50', isClaude);
    tempInput.classList.toggle('cursor-not-allowed', isClaude);
    tempLabel.textContent = isClaude ? '官方預設' : String(tempInput.value);
  }

  keyInput.placeholder = keyPlaceholderForProvider(provider);
  if (provider === 'mock') {
    keyInput.value = '';
  } else if (provider === 'openai') {
    tempOpenaiBaseUrl = normalizeBaseUrlKey(document.getElementById('inputApiBaseUrl').value);
    keyInput.value = tempApiKeysByBaseUrl[tempOpenaiBaseUrl] || '';
    modelInput.placeholder = defaultModelForBaseUrl(tempOpenaiBaseUrl);
    modelInput.value = tempModelsByBaseUrl[tempOpenaiBaseUrl] || defaultModelForBaseUrl(tempOpenaiBaseUrl);
  } else {
    keyInput.value = tempApiKeys[provider] || '';
    modelInput.placeholder = defaultModelForProvider(provider);
    modelInput.value = tempModelsByProvider[provider] || defaultModelForProvider(provider);
  }

  const guidePop = document.getElementById('modelGuidePopover');
  if (guidePop && !guidePop.classList.contains('hidden')) {
    renderModelGuideContent(provider);
    positionModelGuidePopover();
  }
}

function renderCloudSyncSection() {
  const tokenEl = document.getElementById('inputCloudToken');
  const persistEl = document.getElementById('togglePersistCloudToken');
  const gistIdEl = document.getElementById('inputCloudGistId');
  const syncTextEl = document.getElementById('cloudLastSyncText');
  if (tokenEl) tokenEl.value = getCloudSyncToken();
  if (persistEl) persistEl.checked = Boolean(appState.cloudSync?.persistToken);
  if (gistIdEl) gistIdEl.value = appState.cloudSync?.gistId || '';
  if (syncTextEl) {
    syncTextEl.textContent = `上次同步時間：${formatSyncTimestamp(appState.cloudSync?.lastSyncedAt)}`;
  }
}

function renderScriptManagerList() {
  updateStorageUsageMeter();
  renderCloudSyncSection();
  const container = document.getElementById('scriptManagerList');
  container.innerHTML = appState.scripts.map(s => {
    const isActive = s.id === appState.activeScriptId;
    const actsCount = Array.isArray(s.acts) && s.acts.length > 0 ? s.acts.length : 1;
    const totalMsgs = Array.isArray(s.acts) && s.acts.length > 0
      ? s.acts.reduce((sum, a) => sum + (Array.isArray(a.messages) ? a.messages.length : 0), 0)
      : (s.messages?.length || 0);
    return `
      <div class="p-3 rounded-xl border flex items-center justify-between gap-2 ${isActive ? 'bg-indigo-50/70 dark:bg-indigo-500/15 border-indigo-300 dark:border-indigo-500/40' : 'bg-slate-50 dark:bg-[#1f2638] border-slate-200 dark:border-slate-700/70'}">
        <div class="min-w-0">
          <div class="text-sm font-semibold truncate flex items-center gap-1.5">
            <span>${escapeHtml(s.title)}</span>
            ${isActive ? '<span class="text-[10px] px-1.5 py-0.5 rounded bg-indigo-600 text-white">使用中</span>' : ''}
          </div>
          <div class="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            ${escapeHtml(s.genre || '未分類')} · ${s.characters.length} 人物 · ${actsCount > 1 ? `${actsCount} 幕 · ` : ''}${totalMsgs} 則紀錄
          </div>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          ${!isActive ? `<button data-switch-script="${escapeHtml(s.id)}" class="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium">切換</button>` : ''}
          ${appState.scripts.length > 1 ? `
            <button data-delete-script="${escapeHtml(s.id)}" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10" title="刪除劇本">
              <i data-lucide="trash-2" class="w-4 h-4"></i>
            </button>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');
  lucide.createIcons();
}

// =========================================================
// 8. EVENT BINDINGS
// =========================================================
function bindEvents() {
  // Mobile sidebar drawer (supports left or right side)
  const sidebar = document.getElementById('leftSidebar');
  const backdrop = document.getElementById('sidebarBackdrop');
  const isDrawerClosed = () => sidebar.classList.contains('-translate-x-full') || sidebar.classList.contains('translate-x-full');
  const toggleDrawer = (open) => {
    const closedClass = appState.uiPrefs.sidebarSide === 'right' ? 'translate-x-full' : '-translate-x-full';
    sidebar.classList.remove('-translate-x-full', 'translate-x-full');
    if (!open) sidebar.classList.add(closedClass);
    backdrop.classList.toggle('hidden', !open);
  };
  document.getElementById('btnMobileSidebar').addEventListener('click', () => {
    toggleDrawer(isDrawerClosed());
  });
  document.getElementById('btnCloseMobileSidebar').addEventListener('click', () => toggleDrawer(false));
  backdrop.addEventListener('click', () => toggleDrawer(false));

  // Desktop sidebar collapse & Ctrl+B shortcut
  const toggleDesktopSidebar = () => {
    appState.uiPrefs.sidebarCollapsed = !appState.uiPrefs.sidebarCollapsed;
    applyUiPrefs();
    saveState();
  };
  document.getElementById('btnDesktopSidebar').addEventListener('click', toggleDesktopSidebar);
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      toggleDesktopSidebar();
    }
  });

  // Desktop sidebar drag resizer
  const resizerEl = document.getElementById('sidebarResizer');
  if (resizerEl) {
    resizerEl.addEventListener('mousedown', (startEv) => {
      if (window.innerWidth < 1024 || appState.uiPrefs.sidebarCollapsed) return;
      startEv.preventDefault();
      resizerEl.classList.add('is-dragging');
      const startX = startEv.clientX;
      const startWidth = appState.uiPrefs.sidebarWidth || 340;
      const isRight = appState.uiPrefs.sidebarSide === 'right';
      const onMove = (ev) => {
        const delta = isRight ? (startX - ev.clientX) : (ev.clientX - startX);
        appState.uiPrefs.sidebarWidth = Math.min(480, Math.max(260, Math.round(startWidth + delta)));
        document.documentElement.style.setProperty('--sidebar-width', `${appState.uiPrefs.sidebarWidth}px`);
        const swLabel = document.getElementById('sidebarWidthLabel');
        const swInput = document.getElementById('inputSidebarWidth');
        if (swLabel) swLabel.textContent = String(appState.uiPrefs.sidebarWidth);
        if (swInput) swInput.value = String(appState.uiPrefs.sidebarWidth);
      };
      const onUp = () => {
        resizerEl.classList.remove('is-dragging');
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        saveState();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }

  // Script selector
  document.getElementById('scriptSelector').addEventListener('change', (e) => {
    abortActiveGeneration();
    appState.activeScriptId = e.target.value;
    runtime.editingMessageId = null;
    editingSnapshotId = null;
    comparingSnapshotId = null;
    saveState();
    renderAll();
    showToast(`已切換劇本：${getActiveScript().title}`, 'info');
  });

  // Font size
  document.getElementById('btnFontDec').addEventListener('click', () => {
    appState.fontSize = Math.max(12, appState.fontSize - 1);
    applyThemeAndFont();
    saveState();
  });
  document.getElementById('btnFontInc').addEventListener('click', () => {
    appState.fontSize = Math.min(24, appState.fontSize + 1);
    applyThemeAndFont();
    saveState();
  });

  // Theme quick toggle (switches between light & dark presets while preserving custom choices)
  document.getElementById('btnThemeToggle').addEventListener('click', () => {
    const cur = SURFACE_PRESETS[appState.uiPrefs.surfacePreset] || SURFACE_PRESETS.midnight;
    appState.uiPrefs.surfacePreset = cur.isDark ? 'slate-light' : 'midnight';
    applyUiPrefs();
    saveState();
  });

  // Quick Scene Bar, Suggestions & Focus Composer toggles
  document.getElementById('btnCollapseSceneBar').addEventListener('click', () => {
    appState.uiPrefs.showSceneBar = false;
    applyUiPrefs();
    saveState();
  });
  document.getElementById('btnRestoreSceneBar').addEventListener('click', () => {
    appState.uiPrefs.showSceneBar = true;
    applyUiPrefs();
    saveState();
  });
  document.getElementById('btnToggleSuggestions').addEventListener('click', () => {
    appState.uiPrefs.showSuggestions = !appState.uiPrefs.showSuggestions;
    applyUiPrefs();
    saveState();
  });
  document.getElementById('btnToggleComposer').addEventListener('click', () => {
    appState.uiPrefs.composerCollapsed = true;
    applyUiPrefs();
    saveState();
  });
  document.getElementById('btnRestoreComposer').addEventListener('click', () => {
    appState.uiPrefs.composerCollapsed = false;
    applyUiPrefs();
    saveState();
  });

  // UI Customization Modal
  document.getElementById('btnUiSettings').addEventListener('click', () => {
    renderUiSettingsControls();
    openModal('modalUiSettings');
  });
  document.querySelectorAll('.surface-preset-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      appState.uiPrefs.surfacePreset = btn.dataset.surfacePreset;
      applyUiPrefs();
      saveState();
    });
  });
  document.querySelectorAll('.accent-swatch').forEach(btn => {
    btn.addEventListener('click', () => {
      appState.uiPrefs.accentColor = btn.dataset.accentSwatch;
      applyUiPrefs();
      saveState();
    });
  });
  document.getElementById('inputAccentColor').addEventListener('input', (e) => {
    appState.uiPrefs.accentColor = e.target.value;
    applyUiPrefs();
    saveState();
  });
  document.getElementById('toggleCustomColors').addEventListener('change', (e) => {
    appState.uiPrefs.customColorsEnabled = e.target.checked;
    const p = SURFACE_PRESETS[appState.uiPrefs.surfacePreset] || SURFACE_PRESETS.midnight;
    if (e.target.checked) {
      if (!appState.uiPrefs.customCanvasBg) appState.uiPrefs.customCanvasBg = p.canvas;
      if (!appState.uiPrefs.customSurfaceBg) appState.uiPrefs.customSurfaceBg = p.surface;
      if (!appState.uiPrefs.customStoryText) appState.uiPrefs.customStoryText = p.text;
      if (!appState.uiPrefs.customDialogueColor) appState.uiPrefs.customDialogueColor = p.dialogue;
    }
    applyUiPrefs();
    saveState();
  });
  const bindColorOverride = (id, key) => {
    document.getElementById(id).addEventListener('input', (e) => {
      appState.uiPrefs.customColorsEnabled = true;
      appState.uiPrefs[key] = e.target.value;
      applyUiPrefs();
      saveState();
    });
  };
  bindColorOverride('inputCustomCanvasBg', 'customCanvasBg');
  bindColorOverride('inputCustomSurfaceBg', 'customSurfaceBg');
  bindColorOverride('inputCustomStoryText', 'customStoryText');
  bindColorOverride('inputCustomDialogueColor', 'customDialogueColor');

  document.querySelectorAll('.font-family-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      appState.uiPrefs.fontFamily = btn.dataset.fontFamily;
      applyUiPrefs();
      saveState();
    });
  });
  document.getElementById('inputLineHeight').addEventListener('input', (e) => {
    appState.uiPrefs.lineHeight = Number(e.target.value) || 1.85;
    applyUiPrefs();
    saveState();
  });
  document.querySelectorAll('.reading-width-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      appState.uiPrefs.readingWidth = btn.dataset.readingWidth;
      applyUiPrefs();
      saveState();
    });
  });
  document.querySelectorAll('.sidebar-side-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      appState.uiPrefs.sidebarSide = btn.dataset.sidebarSide;
      applyUiPrefs();
      saveState();
    });
  });
  document.getElementById('inputSidebarWidth').addEventListener('input', (e) => {
    appState.uiPrefs.sidebarWidth = Number(e.target.value) || 340;
    applyUiPrefs();
    saveState();
  });
  document.getElementById('toggleSidebarVisible').addEventListener('change', (e) => {
    appState.uiPrefs.sidebarCollapsed = !e.target.checked;
    applyUiPrefs();
    saveState();
  });
  document.getElementById('toggleSceneBarVisible').addEventListener('change', (e) => {
    appState.uiPrefs.showSceneBar = e.target.checked;
    applyUiPrefs();
    saveState();
  });
  document.getElementById('toggleSuggestionsVisible').addEventListener('change', (e) => {
    appState.uiPrefs.showSuggestions = e.target.checked;
    applyUiPrefs();
    saveState();
  });
  document.getElementById('toggleComposerCollapsed').addEventListener('change', (e) => {
    appState.uiPrefs.composerCollapsed = e.target.checked;
    applyUiPrefs();
    saveState();
  });
  document.getElementById('btnResetUiPrefs').addEventListener('click', () => {
    appState.uiPrefs = { ...DEFAULT_UI_PREFS };
    appState.fontSize = 16;
    applyUiPrefs();
    saveState();
    showToast('已還原全部外觀配色與版面設定', 'info');
  });

  // Sidebar tabs
  document.querySelectorAll('.sidebar-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      appState.activeTab = btn.dataset.tab;
      renderSidebarTabs();
    });
  });

  // Live Plot Setting inputs (instant update)
  const bindPlotField = (id, key, extraRender) => {
    document.getElementById(id).addEventListener('input', (e) => {
      const s = getActiveScript();
      s[key] = e.target.value;
      saveState(true);
      if (extraRender) extraRender(s);
    });
  };
  bindPlotField('inputScriptTitle', 'title', () => renderScriptSelector());
  bindPlotField('inputGenre', 'genre', (s) => {
    document.getElementById('stageGenreBadge').textContent = s.genre || '未分類';
  });
  bindPlotField('inputCurrentScene', 'currentScene', (s) => {
    syncActiveActFromScript(s);
    renderActsBar();
    lucide.createIcons();
  });
  bindPlotField('inputWorldview', 'worldview');
  bindPlotField('inputStyleRules', 'styleRules');
  bindPlotField('inputStorySummary', 'storySummary');
  document.getElementById('btnAutoSummarize').addEventListener('click', handleAutoSummarize);

  // Clues add/edit/delete & auto-update toggle
  document.getElementById('toggleAutoClues')?.addEventListener('change', (e) => {
    appState.aiConfig.autoUpdateClues = e.target.checked;
    saveState(true);
    showToast(e.target.checked ? '已開啟：關鍵線索／變數將隨劇情自動更新' : '已關閉：關鍵線索／變數維持手動管理', 'info');
  });
  document.getElementById('btnAddClue').addEventListener('click', () => {
    const s = getActiveScript();
    s.clues.push('新線索或狀態備忘');
    saveState(true);
    renderPlotTab();
  });
  document.getElementById('clueList').addEventListener('input', (e) => {
    if (e.target.classList.contains('clue-input')) {
      const idx = Number(e.target.dataset.clueIdx);
      getActiveScript().clues[idx] = e.target.value;
      saveState(true);
    }
  });
  document.getElementById('clueList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-del-clue]');
    if (btn) {
      const idx = Number(btn.dataset.delClue);
      getActiveScript().clues.splice(idx, 1);
      saveState(true);
      renderPlotTab();
    }
  });

  // Multi-Act Chapter Switching, New Act, Rename Act & Delete Act
  const openRenameActModal = (actId) => {
    const s = getActiveScript();
    ensureScriptActs(s);
    const act = (s.acts || []).find(a => a.id === actId);
    if (!act) return;
    document.getElementById('inputRenameActId').value = act.id;
    const inp = document.getElementById('inputRenameActTitle');
    inp.value = act.title;
    document.getElementById('btnDeleteActInModal')?.classList.toggle('hidden', (s.acts || []).length <= 1);
    openModal('modalRenameAct');
    setTimeout(() => { inp.focus(); inp.select(); }, 30);
  };

  const promptDeleteAct = (actId) => {
    const s = getActiveScript();
    ensureScriptActs(s);
    if ((s.acts || []).length <= 1) {
      showToast('至少需保留一幕，無法刪除最後一幕', 'warn');
      return;
    }
    const act = (s.acts || []).find(a => a.id === actId);
    if (!act) return;
    const msgCount = (act.messages || []).filter(m => m && !m.isError).length;
    openConfirm(
      '刪除此幕？',
      `確定要刪除「${act.title}」${msgCount > 0 ? `（含 ${msgCount} 則對話紀錄與存檔點）` : '（目前無對話紀錄）'}嗎？此操作無法復原。`,
      () => {
        abortActiveGeneration();
        const res = deleteAct(s, actId);
        if (!res) return;
        runtime.editingMessageId = null;
        editingSnapshotId = null;
        comparingSnapshotId = null;
        closeModal('modalRenameAct');
        saveState(true);
        renderAll();
        scrollToBottom();
        showToast(`已刪除「${res.deletedAct.title}」，目前位於「${res.activeAct.title}」`, 'info');
      }
    );
  };

  const commitRenameAct = () => {
    const actId = document.getElementById('inputRenameActId').value;
    const nextTitle = document.getElementById('inputRenameActTitle').value;
    const s = getActiveScript();
    const renamed = renameAct(s, actId, nextTitle);
    if (!renamed) {
      showToast('請輸入幕次名稱', 'warn');
      return;
    }
    saveState(true);
    renderActsBar();
    lucide.createIcons();
    closeModal('modalRenameAct');
    showToast(`已重新命名為「${renamed.title}」`, 'success');
  };

  document.getElementById('actsTabBar')?.addEventListener('click', (e) => {
    const newBtn = e.target.closest('#btnOpenNewAct');
    if (newBtn) {
      const s = getActiveScript();
      ensureScriptActs(s);
      document.getElementById('inputNewActTitle').value = nextDefaultActTitle(s);
      document.getElementById('inputNewActScene').value = s.currentScene || '';
      document.getElementById('toggleSummarizeBeforeNewAct').checked = true;
      document.getElementById('newActProgressBox')?.classList.add('hidden');
      openModal('modalNewAct');
      setTimeout(() => {
        const inp = document.getElementById('inputNewActTitle');
        inp.focus();
        inp.select();
      }, 30);
      return;
    }
    const renameBtn = e.target.closest('[data-rename-act]');
    if (renameBtn) {
      openRenameActModal(renameBtn.dataset.renameAct);
      return;
    }
    const delBtn = e.target.closest('[data-delete-act]');
    if (delBtn) {
      promptDeleteAct(delBtn.dataset.deleteAct);
      return;
    }
    const swBtn = e.target.closest('[data-switch-act]');
    if (swBtn) {
      const s = getActiveScript();
      ensureScriptActs(s);
      const targetId = swBtn.dataset.switchAct;
      if (targetId === s.activeActId) return;
      abortActiveGeneration();
      const switched = switchAct(s, targetId);
      if (switched) {
        runtime.editingMessageId = null;
        editingSnapshotId = null;
        comparingSnapshotId = null;
        saveState();
        renderAll();
        scrollToBottom();
        showToast(`已切換至「${switched.title}」`, 'info');
      }
    }
  });

  document.getElementById('actsTabBar')?.addEventListener('dblclick', (e) => {
    const swBtn = e.target.closest('[data-switch-act]');
    if (swBtn) openRenameActModal(swBtn.dataset.switchAct);
  });

  document.getElementById('btnSaveRenameAct')?.addEventListener('click', commitRenameAct);
  document.getElementById('btnDeleteActInModal')?.addEventListener('click', () => {
    promptDeleteAct(document.getElementById('inputRenameActId').value);
  });
  document.getElementById('inputRenameActTitle')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      commitRenameAct();
    }
  });

  const setNewActModalBusy = (busy) => {
    isCreatingNewAct = busy;
    ['inputNewActTitle', 'inputNewActScene', 'toggleSummarizeBeforeNewAct', 'btnConfirmNewAct'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.disabled = busy;
    });
    document.querySelectorAll('[data-close-modal="modalNewAct"]').forEach(el => {
      el.disabled = busy;
      el.classList.toggle('opacity-50', busy);
      el.classList.toggle('pointer-events-none', busy);
    });
  };

  const commitCreateNewAct = async () => {
    if (isCreatingNewAct) return;
    const btn = document.getElementById('btnConfirmNewAct');
    const title = document.getElementById('inputNewActTitle').value;
    const scene = document.getElementById('inputNewActScene').value;
    const shouldSummarize = Boolean(document.getElementById('toggleSummarizeBeforeNewAct')?.checked);
    const s = getActiveScript();
    ensureScriptActs(s);
    abortActiveGeneration();

    const validMsgs = getValidStoryMessages(s);
    if (shouldSummarize && validMsgs.length >= 2) {
      const curAct = (s.acts || []).find(a => a.id === s.activeActId) || s.acts[0];
      const progBox = document.getElementById('newActProgressBox');
      const progTitle = document.getElementById('newActProgressTitle');
      const progTimer = document.getElementById('newActProgressTimer');
      const progHint = document.getElementById('newActProgressHint');
      const prevBtnHtml = btn.innerHTML;

      setNewActModalBusy(true);
      btn.innerHTML = '<span class="ui-spinner"></span><span>AI 濃縮記憶中...</span>';
      if (progTitle) progTitle.textContent = `正在濃縮「${curAct?.title || '上一幕'}」（取最近 ${Math.min(40, validMsgs.length)} 則對話）...`;
      if (progTimer) progTimer.textContent = '0s';
      if (progHint) progHint.textContent = '正在分析對話脈絡與關鍵事件，請稍候...';
      if (progBox) progBox.classList.remove('hidden');

      let elapsed = 0;
      const timerId = setInterval(() => {
        elapsed += 1;
        if (progTimer) progTimer.textContent = `${elapsed}s`;
        if (progHint) {
          if (elapsed >= 8) {
            progHint.textContent = '對話內容較豐富，AI 正在細部整理伏筆與核心真相，請再稍候片刻...';
          } else if (elapsed >= 4) {
            progHint.textContent = '正在提煉「永久核心事實」與「近期章節進展」兩層記憶...';
          }
        }
      }, 1000);

      let ok = false;
      try {
        ok = await handleAutoSummarize();
        if (ok) {
          btn.innerHTML = '<span class="ui-spinner"></span><span>同步在場人物中...</span>';
          if (progTitle) progTitle.textContent = '正在同步最新在場人物與角色狀態...';
          if (progHint) progHint.textContent = '正在根據上一幕尾聲動向與新幕場景更新右上角在場清單...';
          await syncCharactersForNewAct({ nextScene: scene });
        }
      } finally {
        clearInterval(timerId);
        setNewActModalBusy(false);
        btn.innerHTML = prevBtnHtml;
      }
      if (!ok) {
        if (progBox) progBox.classList.add('hidden');
        return;
      }
      if (progBox) progBox.classList.add('hidden');
    }

    const created = createNewAct(s, { title, scene });
    if (!created) return;
    runtime.editingMessageId = null;
    editingSnapshotId = null;
    comparingSnapshotId = null;
    saveState(true);
    renderAll();
    closeModal('modalNewAct');
    showToast(`已開啟「${created.title}」並建立獨立新上下文`, 'success');
  };

  document.getElementById('btnConfirmNewAct')?.addEventListener('click', commitCreateNewAct);
  ['inputNewActTitle', 'inputNewActScene'].forEach(id => {
    document.getElementById(id)?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        commitCreateNewAct();
      }
    });
  });

  // Characters actions (Sync Status, Single Char Sync, Add, Drag & Drop + Mobile Touch Drag)
  document.getElementById('btnSyncCharStatus')?.addEventListener('click', handleSyncCharacterStatus);
  document.getElementById('btnAddCharacter').addEventListener('click', () => openCharacterModal(null));
  const charListEl = document.getElementById('characterList');
  charListEl.addEventListener('click', (e) => {
    const syncOneBtn = e.target.closest('[data-sync-one-char]');
    if (syncOneBtn) {
      if (!syncOneBtn.disabled) {
        handleSyncSingleCharacterStatus(syncOneBtn.dataset.syncOneChar, syncOneBtn);
      }
      return;
    }
    const toggleBtn = e.target.closest('[data-toggle-char]');
    if (toggleBtn) {
      const c = getActiveScript().characters.find(x => x.id === toggleBtn.dataset.toggleChar);
      if (c) {
        c.active = !c.active;
        saveState(true);
        renderCharactersTab();
      }
      return;
    }
    const editBtn = e.target.closest('[data-edit-char]');
    if (editBtn) openCharacterModal(editBtn.dataset.editChar);
  });

  // Desktop HTML5 Drag & Drop Reorder
  let dragFromCharIdx = null;
  const clearCharDragIndicators = () => {
    charListEl.querySelectorAll('.char-card').forEach(el => {
      el.classList.remove('is-dragging', 'drag-over-top', 'drag-over-bottom');
    });
  };

  charListEl.addEventListener('dragstart', (e) => {
    if (e.target.closest('button, input, textarea, select, details')) {
      if (!e.target.closest('.char-drag-handle')) {
        e.preventDefault();
        return;
      }
    }
    const card = e.target.closest('.char-card[data-char-idx]');
    if (!card) return;
    dragFromCharIdx = Number(card.dataset.charIdx);
    card.classList.add('is-dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(dragFromCharIdx));
    }
  });

  charListEl.addEventListener('dragover', (e) => {
    if (dragFromCharIdx === null) return;
    const card = e.target.closest('.char-card[data-char-idx]');
    if (!card) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const rect = card.getBoundingClientRect();
    const isTop = e.clientY < rect.top + rect.height / 2;
    charListEl.querySelectorAll('.char-card').forEach(el => el.classList.remove('drag-over-top', 'drag-over-bottom'));
    if (Number(card.dataset.charIdx) !== dragFromCharIdx) {
      card.classList.add(isTop ? 'drag-over-top' : 'drag-over-bottom');
    }
  });

  charListEl.addEventListener('dragleave', (e) => {
    const card = e.target.closest('.char-card[data-char-idx]');
    if (card && !card.contains(e.relatedTarget)) {
      card.classList.remove('drag-over-top', 'drag-over-bottom');
    }
  });

  charListEl.addEventListener('drop', (e) => {
    if (dragFromCharIdx === null) return;
    e.preventDefault();
    const card = e.target.closest('.char-card[data-char-idx]');
    const fromIdx = dragFromCharIdx;
    dragFromCharIdx = null;
    if (!card) {
      clearCharDragIndicators();
      return;
    }
    const targetIdx = Number(card.dataset.charIdx);
    const rect = card.getBoundingClientRect();
    const isTop = e.clientY < rect.top + rect.height / 2;
    let toIdx = isTop ? targetIdx : targetIdx + 1;
    if (fromIdx < toIdx) toIdx -= 1;
    clearCharDragIndicators();
    if (reorderCharacters(getActiveScript(), fromIdx, toIdx)) {
      saveState(true);
      renderCharactersTab();
    }
  });

  charListEl.addEventListener('dragend', () => {
    dragFromCharIdx = null;
    clearCharDragIndicators();
  });

  // Mobile Touch Drag Reorder (on .char-drag-handle)
  let touchDragState = null;
  charListEl.addEventListener('touchstart', (e) => {
    const handle = e.target.closest('.char-drag-handle');
    if (!handle || e.touches.length !== 1) return;
    const card = handle.closest('.char-card[data-char-idx]');
    if (!card) return;
    const fromIdx = Number(card.dataset.charIdx);
    touchDragState = { fromIdx, targetIdx: fromIdx, isTop: true };
    card.classList.add('is-dragging');
  }, { passive: true });

  charListEl.addEventListener('touchmove', (e) => {
    if (!touchDragState || e.touches.length !== 1) return;
    e.preventDefault();
    const t = e.touches[0];
    const hit = document.elementFromPoint(t.clientX, t.clientY)?.closest('.char-card[data-char-idx]');
    charListEl.querySelectorAll('.char-card').forEach(el => el.classList.remove('drag-over-top', 'drag-over-bottom'));
    if (hit && charListEl.contains(hit)) {
      const idx = Number(hit.dataset.charIdx);
      const rect = hit.getBoundingClientRect();
      const isTop = t.clientY < rect.top + rect.height / 2;
      touchDragState.targetIdx = idx;
      touchDragState.isTop = isTop;
      if (idx !== touchDragState.fromIdx) {
        hit.classList.add(isTop ? 'drag-over-top' : 'drag-over-bottom');
      }
    }
  }, { passive: false });

  const finishTouchDrag = () => {
    if (!touchDragState) return;
    const { fromIdx, targetIdx, isTop } = touchDragState;
    touchDragState = null;
    clearCharDragIndicators();
    let toIdx = isTop ? targetIdx : targetIdx + 1;
    if (fromIdx < toIdx) toIdx -= 1;
    if (reorderCharacters(getActiveScript(), fromIdx, toIdx)) {
      saveState(true);
      renderCharactersTab();
    }
  };
  charListEl.addEventListener('touchend', finishTouchDrag);
  charListEl.addEventListener('touchcancel', () => {
    touchDragState = null;
    clearCharDragIndicators();
  });

  document.getElementById('toggleAutoCharStatus')?.addEventListener('change', (e) => {
    appState.aiConfig.autoUpdateCharacterStatus = e.target.checked;
    saveState(true);
    renderCharactersTab();
    showToast(e.target.checked ? '已開啟：狀態／情緒將隨劇情自動更新' : '已關閉：保留手動狀態／情緒', 'info');
  });

  document.getElementById('avatarCategoryTabs')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-avatar-cat]');
    if (!btn) return;
    activeAvatarCategory = btn.dataset.avatarCat || 'all';
    renderAvatarPresetPicker();
  });

  document.getElementById('editCharAvatar')?.addEventListener('click', () => {
    const panel = document.getElementById('avatarPickerPanel');
    setAvatarPickerOpen(panel ? panel.classList.contains('hidden') : true);
  });

  document.getElementById('btnToggleAvatarPicker')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const panel = document.getElementById('avatarPickerPanel');
    setAvatarPickerOpen(panel ? panel.classList.contains('hidden') : true);
  });

  document.getElementById('btnCloseAvatarPicker')?.addEventListener('click', () => {
    setAvatarPickerOpen(false);
  });

  document.getElementById('modalCharacter')?.addEventListener('click', (e) => {
    const panel = document.getElementById('avatarPickerPanel');
    if (!panel || panel.classList.contains('hidden')) return;
    if (e.target.closest('#avatarPickerPanel') || e.target.closest('#avatarInputWrap')) return;
    setAvatarPickerOpen(false);
  });

  document.getElementById('avatarPresetGrid')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-avatar-pick]');
    if (!btn) return;
    document.getElementById('editCharAvatar').value = btn.dataset.avatarPick;
    renderAvatarPresetPicker();
    setAvatarPickerOpen(false);
  });

  document.getElementById('btnRandomAvatar')?.addEventListener('click', () => {
    const pool = activeAvatarCategory === 'all'
      ? AVATAR_PRESET_CATEGORIES.flatMap(c => c.items)
      : (AVATAR_PRESET_CATEGORIES.find(c => c.id === activeAvatarCategory)?.items || []);
    if (pool.length === 0) return;
    const current = document.getElementById('editCharAvatar').value.trim();
    const candidates = pool.length > 1 ? pool.filter(x => x !== current) : pool;
    const picked = candidates[Math.floor(Math.random() * candidates.length)];
    document.getElementById('editCharAvatar').value = picked;
    renderAvatarPresetPicker();
  });

  document.getElementById('editCharAvatar')?.addEventListener('input', () => {
    renderAvatarPresetPicker();
  });

  document.getElementById('btnSaveCharacter').addEventListener('click', () => {
    const name = document.getElementById('editCharName').value.trim();
    if (!name) {
      showToast('請填寫人物姓名', 'warn');
      return;
    }
    const s = getActiveScript();
    const id = document.getElementById('editCharId').value;
    const existing = id ? s.characters.find(c => c.id === id) : null;
    const statusVal = document.getElementById('editCharStatus').value.trim();
    const outfitVal = document.getElementById('editCharOutfit').value.trim();
    const payload = {
      id: id || uid('c'),
      avatar: document.getElementById('editCharAvatar').value.trim() || '👤',
      name,
      role: document.getElementById('editCharRole').value.trim(),
      appearance: document.getElementById('editCharAppearance').value.trim(),
      physique: document.getElementById('editCharPhysique').value.trim(),
      outfit: outfitVal,
      status: statusVal,
      traits: document.getElementById('editCharTraits').value.trim(),
      motivation: document.getElementById('editCharMotivation').value.trim(),
      active: document.getElementById('editCharActive').checked,
      statusLocked: Boolean(document.getElementById('editCharStatusLocked')?.checked),
      ...(existing?.isNew ? { isNew: true } : {}),
      ...(existing?.statusUpdated && existing.status === statusVal ? { statusUpdated: true } : {}),
      ...(existing?.outfitUpdated && existing.outfit === outfitVal ? { outfitUpdated: true } : {})
    };
    if (id) {
      const idx = s.characters.findIndex(c => c.id === id);
      if (idx !== -1) s.characters[idx] = payload;
    } else {
      s.characters.push(payload);
    }
    saveState(true);
    renderCharactersTab();
    closeModal('modalCharacter');
    showToast(id ? '人物資料已更新' : '已新增人物', 'success');
  });

  document.getElementById('btnDeleteCharInModal').addEventListener('click', () => {
    const id = document.getElementById('editCharId').value;
    if (!id) return;
    const s = getActiveScript();
    s.characters = s.characters.filter(c => c.id !== id);
    saveState(true);
    renderCharactersTab();
    closeModal('modalCharacter');
    showToast('已刪除該人物', 'info');
  });

  // Floating scroll-to-bottom / scroll-to-top button
  const storyStreamEl = document.getElementById('storyStream');
  const btnScrollEdge = document.getElementById('btnScrollEdge');
  if (storyStreamEl && btnScrollEdge) {
    storyStreamEl.addEventListener('scroll', updateScrollEdgeButton, { passive: true });
    btnScrollEdge.addEventListener('click', () => {
      const goTop = btnScrollEdge.dataset.direction === 'up';
      storyStreamEl.scrollTo({
        top: goTop ? 0 : storyStreamEl.scrollHeight,
        behavior: 'smooth'
      });
    });
    window.addEventListener('resize', updateScrollEdgeButton);
  }

  // Active character pill mention
  document.getElementById('activeCharPills').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-mention-char]');
    if (btn) {
      const input = document.getElementById('userInput');
      input.value = (input.value ? input.value + ' ' : '') + btn.dataset.mentionChar;
      input.focus();
    }
  });

  // Snapshots actions
  document.getElementById('btnCreateSnapshot').addEventListener('click', () => {
    createSnapshot();
    showToast('已建立目前進度的存檔點', 'success');
  });
  document.getElementById('snapshotList').addEventListener('click', (e) => {
    const renameBtn = e.target.closest('[data-rename-snap]');
    if (renameBtn) {
      editingSnapshotId = renameBtn.dataset.renameSnap;
      renderSnapshots();
      const inp = document.getElementById('renameSnapInput');
      if (inp) { inp.focus(); inp.select(); }
      return;
    }
    const cancelRename = e.target.closest('[data-cancel-rename-snap]');
    if (cancelRename) {
      editingSnapshotId = null;
      renderSnapshots();
      return;
    }
    const saveRename = e.target.closest('[data-save-rename-snap]');
    if (saveRename) {
      const inp = document.getElementById('renameSnapInput');
      if (inp && renameSnapshotRecord(getActiveScript(), saveRename.dataset.saveRenameSnap, inp.value)) {
        editingSnapshotId = null;
        saveState();
        renderSnapshots();
        showToast('已更新分支名稱', 'success');
      }
      return;
    }
    const compareBtn = e.target.closest('[data-compare-snap]');
    if (compareBtn) {
      const id = compareBtn.dataset.compareSnap;
      comparingSnapshotId = comparingSnapshotId === id ? null : id;
      renderSnapshots();
      return;
    }
    const restoreBtn = e.target.closest('[data-restore-snap]');
    if (restoreBtn) {
      restoreSnapshot(restoreBtn.dataset.restoreSnap);
      return;
    }
    const delBtn = e.target.closest('[data-del-snap]');
    if (delBtn) {
      const s = getActiveScript();
      s.snapshots = s.snapshots.filter(x => x.id !== delBtn.dataset.delSnap);
      if (comparingSnapshotId === delBtn.dataset.delSnap) comparingSnapshotId = null;
      if (editingSnapshotId === delBtn.dataset.delSnap) editingSnapshotId = null;
      saveState();
      renderSnapshots();
      showToast('已刪除該存檔點', 'info');
    }
  });
  document.getElementById('snapshotList').addEventListener('keydown', (e) => {
    if (e.target && e.target.id === 'renameSnapInput') {
      if (e.key === 'Enter' && !e.isComposing && editingSnapshotId) {
        e.preventDefault();
        if (renameSnapshotRecord(getActiveScript(), editingSnapshotId, e.target.value)) {
          editingSnapshotId = null;
          saveState();
          renderSnapshots();
          showToast('已更新分支名稱', 'success');
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        editingSnapshotId = null;
        renderSnapshots();
      }
    }
  });

  // Message Stream Delegated Actions (Edit, Save Edit, Rewind, Regen, Copy, Delete)
  document.getElementById('messagesContainer').addEventListener('click', (e) => {
    const editBtn = e.target.closest('[data-edit-msg]');
    if (editBtn) {
      runtime.editingMessageId = editBtn.dataset.editMsg;
      renderMessages();
      return;
    }
    const cancelBtn = e.target.closest('[data-cancel-edit]');
    if (cancelBtn) {
      runtime.editingMessageId = null;
      renderMessages();
      return;
    }
    const saveBtn = e.target.closest('[data-save-edit]');
    if (saveBtn) {
      const msg = getActiveScript().messages.find(m => m.id === saveBtn.dataset.saveEdit);
      const ta = document.getElementById('editMsgContent');
      if (msg && ta) {
        msg.content = ta.value;
        runtime.editingMessageId = null;
        saveState();
        renderMessages();
        showToast('已更新劇情內容', 'success');
      }
      return;
    }
    const rewindBtn = e.target.closest('[data-rewind-msg]');
    if (rewindBtn) {
      rewindToMessage(rewindBtn.dataset.rewindMsg);
      return;
    }
    const regenBtn = e.target.closest('[data-regen-msg]');
    if (regenBtn) {
      regenerateMessage(regenBtn.dataset.regenMsg);
      return;
    }
    const copyBtn = e.target.closest('[data-copy-msg]');
    if (copyBtn) {
      const msg = getActiveScript().messages.find(m => m.id === copyBtn.dataset.copyMsg);
      if (msg) {
        const textToCopy = msg.errorDetail ? `${msg.content}\n\n---\n${msg.errorDetail}` : msg.content;
        copyTextToClipboard(textToCopy);
      }
      return;
    }
    const clueBtn = e.target.closest('[data-clue-from-msg]');
    if (clueBtn) {
      const s = getActiveScript();
      const msg = s.messages.find(m => m.id === clueBtn.dataset.clueFromMsg);
      const selected = (window.getSelection ? window.getSelection().toString() : '').trim().replace(/\s+/g, ' ');
      if (selected.length >= 2 && selected.length <= 200) {
        if (!s.clues.includes(selected)) {
          s.clues.push(selected);
          saveState(true);
          renderPlotTab();
        }
        showToast(`已收錄線索：${selected.slice(0, 24)}${selected.length > 24 ? '…' : ''}`, 'success');
      } else if (msg) {
        const excerpt = String(msg.content || '').split(/[。\n！？!?]/)[0].replace(/\s+/g, ' ').trim().slice(0, 60);
        openQuickClueModal(excerpt);
      }
      return;
    }
    const delBtn = e.target.closest('[data-del-msg]');
    if (delBtn) {
      deleteMessage(delBtn.dataset.delMsg);
    }
  });

  // Quick suggestions (respects current action / director mode!)
  document.getElementById('suggestionsContainer').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-use-suggestion]');
    if (btn) {
      handleSendMessage(btn.dataset.useSuggestion, appState.inputMode);
    }
  });

  // Composer controls
  document.querySelectorAll('.input-mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      appState.inputMode = btn.dataset.mode;
      renderInputModeButtons();
    });
  });
  document.querySelectorAll('[data-refresh-suggestions]').forEach(btn => {
    btn.addEventListener('click', () => {
      handleRefreshSuggestions(btn.dataset.refreshSuggestions);
    });
  });

  const userInputEl = document.getElementById('userInput');
  const autoResizeInput = () => {
    userInputEl.style.height = '40px';
    const nextH = Math.min(112, Math.max(40, userInputEl.scrollHeight));
    userInputEl.style.height = `${nextH}px`;
  };
  userInputEl.addEventListener('input', autoResizeInput);
  document.getElementById('btnSend').addEventListener('click', () => {
    if (runtime.isGenerating && runtime.activeAbortController) {
      runtime.activeAbortController.abort();
      return;
    }
    handleSendMessage();
    userInputEl.style.height = '40px';
  });
  userInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      handleSendMessage();
      userInputEl.style.height = '40px';
    }
  });
  document.getElementById('btnUndoTurn').addEventListener('click', undoLastTurn);
  document.getElementById('btnAutoContinue').addEventListener('click', () => {
    handleSendMessage('（請繼續自然推進下一段劇情與角色互動）', 'director');
  });

  // AI Settings modal
  document.getElementById('btnAiSettings').addEventListener('click', openAiSettingsModal);
  document.querySelectorAll('.provider-btn').forEach(btn => {
    btn.addEventListener('click', () => selectProviderInModal(btn.dataset.provider));
  });
  ['geminiQuickModels', 'openaiQuickModels', 'claudeQuickModels', 'xaiQuickModels'].forEach(wrapId => {
    const wrap = document.getElementById(wrapId);
    if (wrap) {
      wrap.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-pick-model]');
        if (btn) {
          document.getElementById('inputApiModel').value = btn.dataset.pickModel;
        }
      });
    }
  });
  document.getElementById('openaiPresetsWrap').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-preset-url]');
    if (btn) {
      document.getElementById('inputApiBaseUrl').value = btn.dataset.presetUrl;
      switchOpenaiBaseUrlInModal(btn.dataset.presetUrl, btn.dataset.presetModel, true);
      const guidePop = document.getElementById('modelGuidePopover');
      if (guidePop && !guidePop.classList.contains('hidden')) {
        renderModelGuideContent(tempSelectedProvider);
        positionModelGuidePopover();
      }
      showToast(`已套用預設：${btn.dataset.presetName || btn.textContent.trim()}`, 'info');
    }
  });
  const baseUrlInputEl = document.getElementById('inputApiBaseUrl');
  baseUrlInputEl.addEventListener('focus', () => {
    if (tempSelectedProvider === 'openai' && tempOpenaiBaseUrl) {
      tempApiKeysByBaseUrl[tempOpenaiBaseUrl] = document.getElementById('inputApiKey').value.trim();
      const curModel = document.getElementById('inputApiModel').value.trim();
      if (curModel) tempModelsByBaseUrl[tempOpenaiBaseUrl] = curModel;
    }
  });
  baseUrlInputEl.addEventListener('input', (e) => {
    if (tempSelectedProvider === 'openai') {
      const nextKey = normalizeBaseUrlKey(e.target.value);
      if (nextKey !== tempOpenaiBaseUrl) {
        switchOpenaiBaseUrlInModal(e.target.value, null, false);
      }
    }
    const guidePop = document.getElementById('modelGuidePopover');
    if (guidePop && !guidePop.classList.contains('hidden')) {
      renderModelGuideContent(tempSelectedProvider);
      positionModelGuidePopover();
    }
  });

  // Model Selection Guide Floating Popover
  const btnModelGuide = document.getElementById('btnModelGuideTip');
  const modelGuidePop = document.getElementById('modelGuidePopover');
  const aiModalScrollBody = document.querySelector('#modalAiSettings .overflow-y-auto');
  btnModelGuide.addEventListener('mouseenter', () => openModelGuidePopover(false));
  btnModelGuide.addEventListener('mouseleave', scheduleCloseModelGuidePopover);
  btnModelGuide.addEventListener('click', () => {
    if (!modelGuidePop.classList.contains('hidden') && modelGuidePinned) {
      closeModelGuidePopover();
    } else {
      openModelGuidePopover(true);
    }
  });
  modelGuidePop.addEventListener('mouseenter', () => {
    if (modelGuideHideTimer) {
      clearTimeout(modelGuideHideTimer);
      modelGuideHideTimer = null;
    }
  });
  modelGuidePop.addEventListener('mouseleave', scheduleCloseModelGuidePopover);
  modelGuidePop.addEventListener('click', (e) => {
    const pickBtn = e.target.closest('[data-pick-model]');
    if (pickBtn) {
      if (pickBtn.dataset.pickUrl && tempSelectedProvider === 'openai') {
        document.getElementById('inputApiBaseUrl').value = pickBtn.dataset.pickUrl;
        switchOpenaiBaseUrlInModal(pickBtn.dataset.pickUrl, pickBtn.dataset.pickModel, true);
      } else {
        document.getElementById('inputApiModel').value = pickBtn.dataset.pickModel;
        if (tempSelectedProvider === 'openai') {
          tempModelsByBaseUrl[tempOpenaiBaseUrl] = pickBtn.dataset.pickModel;
        } else if (tempSelectedProvider !== 'mock') {
          tempModelsByProvider[tempSelectedProvider] = pickBtn.dataset.pickModel;
        }
      }
      closeModelGuidePopover();
      showToast(`已填入推薦模型：${pickBtn.dataset.pickModel}`, 'success');
    }
  });
  document.getElementById('btnCloseModelGuide').addEventListener('click', closeModelGuidePopover);
  document.addEventListener('click', (e) => {
    if (!modelGuidePop.classList.contains('hidden') && !modelGuidePop.contains(e.target) && !btnModelGuide.contains(e.target)) {
      closeModelGuidePopover();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modelGuidePop.classList.contains('hidden')) {
      closeModelGuidePopover();
    }
  });
  window.addEventListener('resize', positionModelGuidePopover);
  if (aiModalScrollBody) {
    aiModalScrollBody.addEventListener('scroll', positionModelGuidePopover);
  }
  document.getElementById('inputTemperature').addEventListener('input', (e) => {
    document.getElementById('tempValLabel').textContent = e.target.value;
  });
  document.getElementById('btnTogglePromptPreview').addEventListener('click', () => {
    const box = document.getElementById('promptPreviewBox');
    box.textContent = buildSystemPrompt(getActiveScript());
    box.classList.toggle('hidden');
  });
  document.getElementById('btnClearApiKey').addEventListener('click', () => {
    document.getElementById('inputApiKey').value = '';
    if (tempSelectedProvider === 'openai') {
      tempApiKeysByBaseUrl[tempOpenaiBaseUrl] = '';
      tempApiKeys.openai = '';
      if (appState.aiConfig.apiKeysByBaseUrl) {
        appState.aiConfig.apiKeysByBaseUrl[tempOpenaiBaseUrl] = '';
      }
      if (appState.aiConfig.apiKeys) appState.aiConfig.apiKeys.openai = '';
    } else if (tempSelectedProvider !== 'mock') {
      tempApiKeys[tempSelectedProvider] = '';
      if (appState.aiConfig.apiKeys) {
        appState.aiConfig.apiKeys[tempSelectedProvider] = '';
      }
    }
    if (appState.aiConfig.provider === tempSelectedProvider) {
      appState.aiConfig.apiKey = '';
    }
    saveState();
    renderAiStatusPill();
    showToast('已清除目前引擎的 API Key', 'info');
  });
  document.getElementById('btnSaveAiSettings').addEventListener('click', () => {
    const baseUrlRaw = document.getElementById('inputApiBaseUrl').value.trim();
    const finalBaseUrl = (baseUrlRaw || 'https://api.openai.com/v1').replace(/\/+$/, '');
    if (tempSelectedProvider === 'openai' && baseUrlRaw && !baseUrlRaw.startsWith('https://')) {
      showToast('API Base URL 必須以 https:// 開頭', 'error');
      return;
    }
    const enteredKey = document.getElementById('inputApiKey').value.trim();
    const enteredModel = document.getElementById('inputApiModel').value.trim();
    const finalBaseKey = normalizeBaseUrlKey(finalBaseUrl);
    if (tempSelectedProvider === 'openai') {
      tempApiKeysByBaseUrl[finalBaseKey] = enteredKey;
      tempModelsByBaseUrl[finalBaseKey] = enteredModel || defaultModelForBaseUrl(finalBaseKey);
      tempApiKeys.openai = enteredKey;
      tempModelsByProvider.openai = tempModelsByBaseUrl[finalBaseKey];
    } else if (tempSelectedProvider !== 'mock') {
      tempApiKeys[tempSelectedProvider] = enteredKey;
      tempModelsByProvider[tempSelectedProvider] = enteredModel || defaultModelForProvider(tempSelectedProvider);
    }
    const activeKey = tempSelectedProvider === 'mock'
      ? ''
      : (tempSelectedProvider === 'openai' ? (tempApiKeysByBaseUrl[finalBaseKey] || '') : (tempApiKeys[tempSelectedProvider] || ''));
    const activeModel = tempSelectedProvider === 'mock'
      ? appState.aiConfig.model
      : (tempSelectedProvider === 'openai'
          ? (tempModelsByBaseUrl[finalBaseKey] || defaultModelForBaseUrl(finalBaseKey))
          : (tempModelsByProvider[tempSelectedProvider] || defaultModelForProvider(tempSelectedProvider)));
    appState.aiConfig = {
      provider: tempSelectedProvider,
      baseUrl: finalBaseUrl,
      apiKey: activeKey,
      apiKeys: { ...tempApiKeys },
      apiKeysByBaseUrl: { ...tempApiKeysByBaseUrl },
      persistApiKey: document.getElementById('togglePersistApiKey').checked,
      model: activeModel,
      modelsByProvider: { ...tempModelsByProvider },
      modelsByBaseUrl: { ...tempModelsByBaseUrl },
      temperature: Number(document.getElementById('inputTemperature').value) || 0.8,
      thinkingLevel: document.getElementById('inputThinkingLevel').value || 'low',
      memoryWindow: Math.min(60, Math.max(6, Number(document.getElementById('inputMemoryWindow').value) || 20)),
      replyLength: document.getElementById('inputReplyLength').value || 'standard',
      showThinking: document.getElementById('toggleShowThinking').checked,
      autoFallback: document.getElementById('toggleAutoFallback').checked,
      autoUpdateCharacterStatus: document.getElementById('toggleAutoCharStatusInAi').checked,
      autoUpdateClues: document.getElementById('toggleAutoCluesInAi').checked
    };
    saveState();
    renderAiStatusPill();
    renderPlotTab();
    renderCharactersTab();
    renderMessages();
    closeModal('modalAiSettings');
    showToast('AI 接入設定已更新', 'success');
  });

  // Script Manager modal
  document.getElementById('btnScriptManager').addEventListener('click', () => {
    renderScriptManagerList();
    openModal('modalScriptManager');
  });
  document.getElementById('btnNewBlankScript').addEventListener('click', () => {
    abortActiveGeneration();
    const newScript = ensureScriptActs({
      id: uid('script'),
      title: `未命名劇本 ${appState.scripts.length + 1}`,
      genre: '自訂題材',
      currentScene: '第一幕・起始場景',
      worldview: '在這裡寫下你的故事背景、核心衝突與世界規則...',
      styleRules: '第三人稱敘事，注重角色心理描寫與對話張力。',
      storySummary: '',
      clues: [],
      characters: [
        {
          id: uid('c'),
          avatar: '🌟',
          name: '主角',
          role: '故事視角',
          status: '剛抵達現場',
          traits: '冷靜、充滿好奇心',
          motivation: '揭開事件背後的真相',
          active: true
        }
      ],
      messages: [],
      snapshots: []
    });
    appState.scripts.unshift(newScript);
    appState.activeScriptId = newScript.id;
    saveState();
    renderAll();
    renderScriptManagerList();
    closeModal('modalScriptManager');
    showToast('已建立新劇本', 'success');
  });

  document.getElementById('btnDuplicateScript').addEventListener('click', () => {
    abortActiveGeneration();
    const active = getActiveScript();
    syncActiveActFromScript(active);
    const copy = ensureScriptActs(JSON.parse(JSON.stringify(active)));
    copy.id = uid('script');
    copy.title = `${copy.title} (副本)`;
    appState.scripts.unshift(copy);
    appState.activeScriptId = copy.id;
    saveState();
    renderAll();
    renderScriptManagerList();
    showToast('已複製目前劇本', 'success');
  });

  document.getElementById('btnExportScript').addEventListener('click', () => {
    const s = getActiveScript();
    syncActiveActFromScript(s);
    const blob = new Blob([JSON.stringify(s, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${s.title.replace(/[\\/:*?"<>|]/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已匯出劇本 JSON 檔案', 'success');
  });

  document.getElementById('btnExportMarkdown').addEventListener('click', () => {
    const includeThinking = Boolean(document.getElementById('toggleExportIncludeThinking')?.checked);
    exportScriptAsMarkdown(getActiveScript(), includeThinking);
    showToast('已匯出可閱讀小說 .md 檔案', 'success');
  });

  document.getElementById('btnBackupAllScripts').addEventListener('click', () => {
    appState.scripts.forEach(s => syncActiveActFromScript(s));
    const payload = {
      type: 'script-simulator-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      scripts: appState.scripts
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const dateTag = new Date().toISOString().slice(0, 10);
    a.download = `script-simulator-backup-${dateTag}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`已打包備份全部 ${appState.scripts.length} 個劇本（不含 API Key）`, 'success');
  });

  document.getElementById('inputImportScript').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      showToast('匯入失敗：檔案大小不可超過 5 MB', 'error');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (parsed && typeof parsed === 'object' && parsed.type === 'script-simulator-backup' && Array.isArray(parsed.scripts)) {
          const sanitizedList = parsed.scripts.slice(0, 50).map(s => sanitizeImportedScript(s));
          if (sanitizedList.length === 0) throw new Error('備份檔中沒有可匯入的劇本');
          abortActiveGeneration();
          appState.scripts.unshift(...sanitizedList);
          appState.activeScriptId = sanitizedList[0].id;
          saveState();
          renderAll();
          renderScriptManagerList();
          closeModal('modalScriptManager');
          showToast(`已還原 ${sanitizedList.length} 個劇本`, 'success');
        } else {
          const sanitized = sanitizeImportedScript(parsed);
          abortActiveGeneration();
          appState.scripts.unshift(sanitized);
          appState.activeScriptId = sanitized.id;
          saveState();
          renderAll();
          renderScriptManagerList();
          closeModal('modalScriptManager');
          showToast(`已匯入劇本：${sanitized.title}`, 'success');
        }
      } catch (err) {
        showToast(`匯入失敗：${err.message}`, 'error');
      }
      e.target.value = '';
    };
    reader.readAsText(file);
  });

  // Cloud Sync (GitHub Secret Gist)
  const syncCloudInputsToState = () => {
    const tokenEl = document.getElementById('inputCloudToken');
    const persistEl = document.getElementById('togglePersistCloudToken');
    const gistIdEl = document.getElementById('inputCloudGistId');
    const token = tokenEl ? tokenEl.value.trim() : '';
    const persist = Boolean(persistEl?.checked);
    const gistId = gistIdEl ? gistIdEl.value.trim().slice(0, 80) : '';
    if (!appState.cloudSync || typeof appState.cloudSync !== 'object') {
      appState.cloudSync = { gistId: '', lastSyncedAt: '', persistToken: false };
    }
    appState.cloudSync.gistId = gistId;
    setCloudSyncToken(token, persist);
    saveState();
    return { token, gistId };
  };

  document.getElementById('inputCloudToken')?.addEventListener('change', syncCloudInputsToState);
  document.getElementById('togglePersistCloudToken')?.addEventListener('change', syncCloudInputsToState);
  document.getElementById('inputCloudGistId')?.addEventListener('change', syncCloudInputsToState);

  document.getElementById('btnClearCloudToken')?.addEventListener('click', () => {
    const tokenEl = document.getElementById('inputCloudToken');
    if (tokenEl) tokenEl.value = '';
    clearCloudSyncToken();
    saveState();
    showToast('已清除 GitHub Token', 'info');
  });

  const setCloudButtonsBusy = (busy) => {
    const pushBtn = document.getElementById('btnCloudPush');
    const pullBtn = document.getElementById('btnCloudPull');
    if (pushBtn) pushBtn.disabled = busy;
    if (pullBtn) pullBtn.disabled = busy;
  };

  document.getElementById('btnCloudPush')?.addEventListener('click', async () => {
    const { token, gistId } = syncCloudInputsToState();
    setCloudButtonsBusy(true);
    try {
      const res = await pushToGist({ token, gistId, state: appState });
      appState.cloudSync.gistId = res.gistId;
      appState.cloudSync.lastSyncedAt = res.updatedAt;
      saveState();
      renderCloudSyncSection();
      showToast(`已上傳 ${res.scriptCount} 部劇本至私人 GitHub Gist`, 'success');
    } catch (err) {
      showToast(err.message || '上傳至雲端失敗', 'error');
    } finally {
      setCloudButtonsBusy(false);
    }
  });

  document.getElementById('btnCloudPull')?.addEventListener('click', async () => {
    const { token, gistId } = syncCloudInputsToState();
    setCloudButtonsBusy(true);
    try {
      const pulled = await pullFromGist({ token, gistId });
      openConfirm(
        '確認從雲端覆蓋本機進度？',
        `雲端備份時間：${formatSyncTimestamp(pulled.updatedAt)}\n包含劇本數量：${pulled.scripts.length} 部\n\n確認後將以雲端備份取代目前本機劇本清單。`,
        () => {
          abortActiveGeneration();
          appState.scripts = pulled.scripts;
          appState.activeScriptId = pulled.activeScriptId;
          appState.cloudSync.gistId = pulled.gistId;
          appState.cloudSync.lastSyncedAt = pulled.updatedAt || new Date().toISOString();
          saveState();
          renderAll();
          renderScriptManagerList();
          showToast(`已從雲端還原 ${pulled.scripts.length} 部劇本`, 'success');
        }
      );
    } catch (err) {
      showToast(err.message || '從雲端拉回失敗', 'error');
    } finally {
      setCloudButtonsBusy(false);
    }
  });

  const commitQuickClue = () => {
    const input = document.getElementById('inputQuickClueText');
    const text = (input ? input.value : '').trim();
    if (!text) {
      showToast('請輸入線索內容', 'warn');
      return;
    }
    const s = getActiveScript();
    if (!s.clues.includes(text)) {
      s.clues.push(text.slice(0, 300));
      saveState(true);
      renderPlotTab();
    }
    closeModal('modalQuickClue');
    showToast('已加入關鍵線索', 'success');
  };
  document.getElementById('btnSaveQuickClue').addEventListener('click', commitQuickClue);
  document.getElementById('inputQuickClueText').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      commitQuickClue();
    }
  });

  document.getElementById('scriptManagerList').addEventListener('click', (e) => {
    const sw = e.target.closest('[data-switch-script]');
    if (sw) {
      abortActiveGeneration();
      appState.activeScriptId = sw.dataset.switchScript;
      runtime.editingMessageId = null;
      editingSnapshotId = null;
      comparingSnapshotId = null;
      saveState();
      renderAll();
      closeModal('modalScriptManager');
      showToast(`已切換至：${getActiveScript().title}`, 'info');
      return;
    }
    const del = e.target.closest('[data-delete-script]');
    if (del) {
      const target = appState.scripts.find(x => x.id === del.dataset.deleteScript);
      if (!target || appState.scripts.length <= 1) return;
      openConfirm('刪除劇本？', `確定要刪除劇本「${target.title}」嗎？此操作無法復原。`, () => {
        appState.scripts = appState.scripts.filter(x => x.id !== target.id);
        if (appState.activeScriptId === target.id) {
          appState.activeScriptId = appState.scripts[0].id;
        }
        saveState();
        renderAll();
        renderScriptManagerList();
        showToast('已刪除劇本', 'info');
      });
    }
  });

  // Generic modal close buttons, backdrop click, and Escape key
  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  const closableModals = ['modalCharacter', 'modalAiSettings', 'modalScriptManager', 'modalUiSettings', 'modalQuickClue', 'modalNewAct', 'modalRenameAct'];
  closableModals.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('click', (e) => {
        if (e.target === el) closeModal(id);
      });
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const confirmEl = document.getElementById('modalConfirm');
    if (confirmEl && !confirmEl.classList.contains('hidden')) {
      closeConfirm();
      return;
    }
    const guidePop = document.getElementById('modelGuidePopover');
    if (guidePop && !guidePop.classList.contains('hidden')) return;
    for (let i = closableModals.length - 1; i >= 0; i--) {
      const id = closableModals[i];
      const el = document.getElementById(id);
      if (el && !el.classList.contains('hidden')) {
        closeModal(id);
        break;
      }
    }
  });

  // Confirm dialog buttons
  document.getElementById('btnConfirmCancel').addEventListener('click', closeConfirm);
  document.getElementById('btnConfirmOk').addEventListener('click', () => {
    const cb = runtime.confirmCallback;
    closeConfirm();
    if (cb) cb();
  });
}

// =========================================================
// 9. BOOTSTRAP
// =========================================================
function syncViewportHeight() {
  const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  if (h && h > 0) {
    document.documentElement.style.setProperty('--app-height', `${Math.round(h)}px`);
  }
}

window.addEventListener('resize', syncViewportHeight);
window.addEventListener('orientationchange', () => setTimeout(syncViewportHeight, 120));
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', syncViewportHeight);
}

window.addEventListener('DOMContentLoaded', () => {
  setStorageHooks({ showToast });
  setExportHooks({ showToast });
  setTimelineHooks({
    showToast,
    openConfirm,
    abortActiveGeneration,
    renderMessages,
    renderSnapshots,
    renderAll
  });
  setEngineHooks({
    showToast,
    openConfirm,
    renderMessages,
    renderPlotTab,
    renderCharactersTab,
    renderInputModeButtons,
    applyThemeAndFont,
    scrollToBottom
  });
  syncViewportHeight();
  loadState();
  bindEvents();
  renderAll();
});
