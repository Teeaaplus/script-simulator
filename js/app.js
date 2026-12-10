// Main UI controller: rendering, theme/UI preferences, modals, event bindings, and bootstrap
import {
  DEFAULT_UI_PREFS,
  SURFACE_PRESETS,
  PROVIDER_DEFAULT_MODELS,
  appState,
  runtime,
  normalizeBaseUrlKey,
  normalizeBaseUrlMap,
  resolveApiKeyForConfig,
  maskApiKeyPreview,
  defaultModelForBaseUrl,
  defaultModelForProvider,
  getActiveScript,
  getValidStoryMessages,
  ensureScriptActs,
  syncActiveActFromScript,
  switchAct,
  createNewAct,
  renameAct,
  deleteAct,
  nextDefaultActTitle,
  ensureScriptSummaryPages,
  getCompiledStorySummary,
  getActiveSummaryPage,
  switchSummaryPage,
  createSummaryPage,
  updateSummaryPageContent,
  renameSummaryPage,
  toggleSummaryPageEnabled,
  deleteSummaryPage,
  estimateTokens,
  uid,
  sanitizeHexColor,
  escapeHtml,
  renderFormattedStory,
  hexToRgba,
  formatTokenBadge,
  sanitizeScriptAiPreset,
  getGlobalAiPreset,
  applyActiveScriptAiPreset,
  formatAiPresetLabel
} from './state.js';
import {
  setStorageHooks,
  loadState,
  saveState,
  getStorageLoadError,
  clearStorageLoadError,
  resetCorruptedStorage,
  sanitizeImportedScript,
  sanitizeRawStorageForExport,
  updateStorageUsageMeter,
  getCloudSyncToken,
  setCloudSyncToken,
  clearCloudSyncToken
} from './storage.js';
import { pushToGist, pullFromGist, formatSyncTimestamp, planCloudMerge, applyCloudMerge } from './cloud-sync.js';
import { buildSystemPrompt } from './prompt-builder.js';
import {
  setTimelineHooks,
  createSnapshot,
  rewindToMessage,
  undoLastTurn,
  deleteMessage,
  restoreSnapshot,
  renameSnapshotRecord,
  compareSnapshotWithCurrent,
  searchMessagesAcrossActs
} from './timeline.js';
import { setExportHooks, exportScriptAsMarkdown, copyTextToClipboard, downloadTextFile } from './export.js';
import {
  setEngineHooks,
  abortActiveGeneration,
  handleSendMessage,
  regenerateMessage,
  saveEditedMessageAndGenerate,
  handleRefreshSuggestions,
  DEFAULT_SUMMARY_MESSAGE_LIMIT,
  getNewActRecommendation,
  estimateNewActSummaryMetrics,
  handleAutoSummarize,
  handleOrganizeClues,
  handleSyncCharacterStatus,
  handleSyncSingleCharacterStatus,
  syncCharactersForNewAct,
  getCurrentSuggestionItems
} from './story-engine.js';
import {
  AVATAR_PRESET_CATEGORIES,
  reorderCharacters,
  toggleCharacterActive,
  deleteCharacter
} from './character-manager.js';
import {
  isGroqBaseUrl,
  discoverGroqModels,
  resetGroqModelCache,
  GROQ_CURATED_FALLBACKS
} from './providers/groq.js';

const $ = (id) => document.getElementById(id);

function refreshIcons() {
  if (typeof lucide !== 'undefined' && typeof lucide.createIcons === 'function') {
    lucide.createIcons();
  }
}

let debouncedSaveTimer = null;
let debouncedSaveShowIndicator = false;
function flushDebouncedSave() {
  if (debouncedSaveTimer) {
    clearTimeout(debouncedSaveTimer);
    debouncedSaveTimer = null;
    saveState(debouncedSaveShowIndicator);
    debouncedSaveShowIndicator = false;
  }
}
function saveStateDebounced(showIndicator = true, delayMs = 300) {
  debouncedSaveShowIndicator = debouncedSaveShowIndicator || showIndicator;
  if (debouncedSaveTimer) clearTimeout(debouncedSaveTimer);
  debouncedSaveTimer = setTimeout(() => {
    debouncedSaveTimer = null;
    const ind = debouncedSaveShowIndicator;
    debouncedSaveShowIndicator = false;
    saveState(ind);
  }, delayMs);
}
const focusAndSelect = (el) => { if (el) setTimeout(() => { el.focus(); el.select(); }, 30); };
const bindEnterCommit = (id, fn) => {
  $(id)?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      fn();
    }
  });
};

let editingSnapshotId = null;
let comparingSnapshotId = null;
let isCreatingNewAct = false;
let modelGuidePinned = false;
let modelGuideHideTimer = null;
let activeAvatarCategory = 'all';

function resetTransientSelection() {
  runtime.editingMessageId = null;
  editingSnapshotId = null;
  comparingSnapshotId = null;
}

function showToast(message, type = 'info') {
  const container = $('toastContainer');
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

function openModal(id) {
  const m = $(id);
  if (m) {
    m.classList.remove('hidden');
    m.classList.add('flex');
  }
}

function closeModal(id) {
  if (id === 'modalNewAct' && isCreatingNewAct) return;
  const m = $(id);
  if (m) {
    m.classList.add('hidden');
    m.classList.remove('flex');
  }
  if (id === 'modalAiSettings') closeModelGuidePopover();
}

function openConfirm(title, message, onConfirm) {
  $('confirmTitle').textContent = title;
  $('confirmMessage').textContent = message;
  runtime.confirmCallback = onConfirm;
  openModal('modalConfirm');
}

function closeConfirm() {
  closeModal('modalConfirm');
  runtime.confirmCallback = null;
}

function openQuickClueModal(initialText = '') {
  const input = $('inputQuickClueText');
  if (!input) return;
  input.value = String(initialText || '').trim().slice(0, 300);
  openModal('modalQuickClue');
  focusAndSelect(input);
}

function updateAppFavicon(accentHex) {
  const link = $('appFavicon');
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
  html.classList.toggle('dark', preset.isDark);

  const pickColor = (customVal, fallback) => prefs.customColorsEnabled ? sanitizeHexColor(customVal, fallback) : fallback;
  const accent = sanitizeHexColor(prefs.accentColor, '#6366f1');
  const widthMap = { narrow: '640px', standard: '768px', wide: '960px', full: '100%' };
  const cssVars = {
    '--ui-canvas': pickColor(prefs.customCanvasBg, preset.canvas),
    '--ui-surface': pickColor(prefs.customSurfaceBg, preset.surface),
    '--ui-card': pickColor(prefs.customSurfaceBg, preset.card),
    '--ui-card-head': preset.cardHead,
    '--ui-input': preset.input,
    '--ui-border': preset.border,
    '--ui-text': pickColor(prefs.customStoryText, preset.text),
    '--ui-text-muted': preset.muted,
    '--ui-accent': accent,
    '--ui-accent-soft': hexToRgba(accent, preset.isDark ? 0.18 : 0.12),
    '--ui-accent-border': hexToRgba(accent, 0.45),
    '--ui-dialogue': pickColor(prefs.customDialogueColor, preset.dialogue),
    '--story-max-width': widthMap[prefs.readingWidth] || '768px',
    '--story-font-family': prefs.fontFamily === 'serif'
      ? '"Noto Serif TC", Georgia, serif'
      : '"Inter", "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif',
    '--story-line-height': String(prefs.lineHeight || 1.85),
    '--story-font-size': `${appState.fontSize}px`,
    '--sidebar-width': `${Math.min(480, Math.max(260, prefs.sidebarWidth || 340))}px`
  };
  for (const [k, v] of Object.entries(cssVars)) html.style.setProperty(k, v);
  updateAppFavicon(accent);

  const fontSizeLabel = $('fontSizeLabel');
  if (fontSizeLabel) fontSizeLabel.textContent = `${appState.fontSize}px`;

  const workspace = $('mainWorkspace');
  const sidebar = $('leftSidebar');
  const resizer = $('sidebarResizer');
  const isRight = prefs.sidebarSide === 'right';
  workspace?.classList.toggle('lg:flex-row-reverse', isRight);
  if (sidebar) {
    const isDrawerOpen = !sidebar.classList.contains('-translate-x-full') && !sidebar.classList.contains('translate-x-full');
    sidebar.classList.toggle('left-0', !isRight);
    sidebar.classList.toggle('right-0', isRight);
    sidebar.classList.toggle('border-r', !isRight);
    sidebar.classList.toggle('border-l', isRight);
    sidebar.classList.remove('-translate-x-full', 'translate-x-full');
    if (!isDrawerOpen) sidebar.classList.add(isRight ? 'translate-x-full' : '-translate-x-full');
    sidebar.classList.toggle('desktop-collapsed', Boolean(prefs.sidebarCollapsed));
  }
  if (resizer) {
    resizer.classList.toggle('right-0', !isRight);
    resizer.classList.toggle('left-0', isRight);
  }

  const desktopIcon = $('desktopSidebarIcon');
  if (desktopIcon) {
    desktopIcon.setAttribute(
      'data-lucide',
      isRight
        ? (prefs.sidebarCollapsed ? 'panel-right-open' : 'panel-right-close')
        : (prefs.sidebarCollapsed ? 'panel-left-open' : 'panel-left-close')
    );
  }

  const sceneBar = $('sceneContextBar');
  const sceneRestore = $('sceneRestoreBar');
  if (sceneBar && sceneRestore) {
    sceneBar.classList.toggle('hidden', !prefs.showSceneBar);
    sceneRestore.classList.toggle('hidden', Boolean(prefs.showSceneBar));
  }

  $('suggestionsWrap')?.classList.toggle('hidden', !prefs.showSuggestions || Boolean(prefs.composerCollapsed));
  const btnTogSug = $('btnToggleSuggestions');
  if (btnTogSug) {
    btnTogSug.classList.toggle('text-amber-400', Boolean(prefs.showSuggestions));
    btnTogSug.classList.toggle('text-slate-400', !prefs.showSuggestions);
  }

  const composerWrap = $('composerWrap');
  const collapsedBar = $('collapsedComposerBar');
  if (composerWrap && collapsedBar) {
    composerWrap.classList.toggle('hidden', Boolean(prefs.composerCollapsed));
    collapsedBar.classList.toggle('hidden', !prefs.composerCollapsed);
  }

  renderUiSettingsControls();
  refreshIcons();
}

const applyThemeAndFont = applyUiPrefs;

function renderUiSettingsControls() {
  const prefs = appState.uiPrefs || DEFAULT_UI_PREFS;
  const syncChoiceGroup = (selector, dataKey, activeVal, baseCls, extraFn = () => '') => {
    document.querySelectorAll(selector).forEach(btn => {
      const active = btn.dataset[dataKey] === activeVal;
      btn.className = `${baseCls} ${extraFn(btn)} ${active ? 'btn-accent border-transparent' : 'ui-input'}`.replace(/\s+/g, ' ').trim();
    });
  };

  document.querySelectorAll('.surface-preset-btn').forEach(btn => {
    const active = btn.dataset.surfacePreset === prefs.surfacePreset;
    btn.className = `surface-preset-btn p-2 rounded-xl border text-left transition ${active ? 'pill-accent ring-1 ring-indigo-500/40' : 'ui-input hover:opacity-90'}`;
  });
  document.querySelectorAll('.accent-swatch').forEach(btn => {
    const active = btn.dataset.accentSwatch.toLowerCase() === (prefs.accentColor || '').toLowerCase();
    btn.classList.toggle('ring-2', active);
    btn.classList.toggle('ring-white', active);
    btn.classList.toggle('scale-110', active);
  });
  const accentInput = $('inputAccentColor');
  if (accentInput) accentInput.value = prefs.accentColor || '#6366f1';

  const togCustom = $('toggleCustomColors');
  const customGrid = $('customColorGrid');
  if (togCustom && customGrid) {
    togCustom.checked = Boolean(prefs.customColorsEnabled);
    customGrid.classList.toggle('hidden', !prefs.customColorsEnabled);
  }
  const preset = SURFACE_PRESETS[prefs.surfacePreset] || SURFACE_PRESETS.midnight;
  const setColorVal = (id, val, fallback) => {
    const el = $(id);
    if (el) el.value = sanitizeHexColor(val, fallback);
  };
  setColorVal('inputCustomCanvasBg', prefs.customCanvasBg, preset.canvas);
  setColorVal('inputCustomSurfaceBg', prefs.customSurfaceBg, preset.surface);
  setColorVal('inputCustomStoryText', prefs.customStoryText, preset.text);
  setColorVal('inputCustomDialogueColor', prefs.customDialogueColor, preset.dialogue);

  syncChoiceGroup('.font-family-btn', 'fontFamily', prefs.fontFamily, 'font-family-btn px-3 py-1.5 rounded-lg border text-xs font-medium transition', b => (b.dataset.fontFamily === 'serif' ? 'font-serif' : ''));
  syncChoiceGroup('.reading-width-btn', 'readingWidth', prefs.readingWidth, 'reading-width-btn px-2 py-1.5 rounded-lg border text-xs font-medium transition');
  syncChoiceGroup('.sidebar-side-btn', 'sidebarSide', prefs.sidebarSide, 'sidebar-side-btn px-3 py-1.5 rounded-lg border text-xs font-medium transition');

  const lhInput = $('inputLineHeight');
  const lhLabel = $('lineHeightLabel');
  if (lhInput && lhLabel) {
    lhInput.value = String(prefs.lineHeight || 1.85);
    lhLabel.textContent = Number(prefs.lineHeight || 1.85).toFixed(2).replace(/0$/, '');
  }
  const swInput = $('inputSidebarWidth');
  const swLabel = $('sidebarWidthLabel');
  if (swInput && swLabel) {
    swInput.value = String(prefs.sidebarWidth || 340);
    swLabel.textContent = String(prefs.sidebarWidth || 340);
  }
  const setCheck = (id, v) => { const el = $(id); if (el) el.checked = Boolean(v); };
  setCheck('toggleSidebarVisible', !prefs.sidebarCollapsed);
  setCheck('toggleSceneBarVisible', prefs.showSceneBar);
  setCheck('toggleSuggestionsVisible', prefs.showSuggestions);
  setCheck('toggleComposerCollapsed', prefs.composerCollapsed);
}

const PROVIDER_META = {
  gemini: {
    dot: 'bg-indigo-500',
    pillPrefix: 'Gemini',
    keyLabel: 'Gemini API Key（支援 AIza / AQ.，各引擎金鑰獨立儲存）',
    keyPlaceholder: '貼上 Gemini API Key（AIza... 或 AQ....）'
  },
  claude: {
    dot: 'bg-orange-500',
    pillPrefix: 'Claude',
    keyLabel: 'Anthropic Claude API Key（sk-ant-...，各引擎金鑰獨立儲存）',
    keyPlaceholder: '貼上 Anthropic API Key（sk-ant-...）'
  },
  xai: {
    dot: 'bg-sky-500',
    pillPrefix: 'xAI',
    keyLabel: 'xAI Grok API Key（xai-...，各引擎金鑰獨立儲存）',
    keyPlaceholder: '貼上 xAI API Key（xai-...）'
  },
  openai: {
    dot: 'bg-violet-500',
    pillPrefix: 'GPT/API',
    keyLabel: 'API Key（依 Base URL 獨立儲存，切換站點不會混用）',
    keyPlaceholder: '貼上目前 Base URL 對應的 API Key（sk-... / gsk_...）'
  }
};

function renderAiStatusPill() {
  const dot = $('aiStatusDot');
  const label = $('aiStatusLabel');
  const btn = $('btnAiSettings');
  const p = appState.aiConfig.provider;
  if (btn) {
    btn.title = '點擊快速切換已設定模型，或開啟完整 AI 設定';
  }
  if (p === 'mock') {
    dot.className = 'w-2 h-2 rounded-full bg-emerald-500';
    label.textContent = 'AI 模擬模式';
    return;
  }
  if (p === 'openai' && isGroqBaseUrl(appState.aiConfig.baseUrl)) {
    dot.className = `w-2 h-2 rounded-full ${appState.aiConfig.apiKey ? 'bg-emerald-500' : 'bg-amber-500'}`;
    label.textContent = `Groq (${appState.aiConfig.model || 'openai/gpt-oss-120b'})`;
    return;
  }
  const meta = PROVIDER_META[p] || PROVIDER_META.openai;
  const u = p === 'openai' ? normalizeBaseUrlKey(appState.aiConfig.baseUrl) : '';
  let prefix = meta.pillPrefix;
  if (p === 'openai') {
    if (u.includes('openrouter.ai')) prefix = 'OpenRouter';
    else if (u.includes('deepseek.com')) prefix = 'DeepSeek';
    else if (u.includes('api.meta.ai')) prefix = 'Meta';
  }
  dot.className = `w-2 h-2 rounded-full ${appState.aiConfig.apiKey ? meta.dot : 'bg-amber-500'}`;
  label.textContent = `${prefix} (${appState.aiConfig.model || defaultModelForProvider(p)})`;
}

function renderScriptSelector() {
  $('scriptSelector').innerHTML = appState.scripts.map(s =>
    `<option value="${escapeHtml(s.id)}" ${s.id === appState.activeScriptId ? 'selected' : ''}>${escapeHtml(s.title)}</option>`
  ).join('');
}

function renderActsBar() {
  const s = getActiveScript();
  const bar = $('actsTabBar');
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
  renderNewActHint();
}

const dismissedNewActHintAt = {};
let lastNewActSummaryLimit = String(DEFAULT_SUMMARY_MESSAGE_LIMIT);

function renderNewActHint() {
  const bar = $('newActHintBar');
  const card = $('newActHintCard');
  const textEl = $('newActHintText');
  if (!bar || !card || !textEl) return;
  const s = getActiveScript();
  if (!s || runtime.isGenerating) {
    bar.classList.add('hidden');
    return;
  }
  const rec = getNewActRecommendation(s, dismissedNewActHintAt);
  if (!rec.shouldRecommend) {
    bar.classList.add('hidden');
    return;
  }
  card.classList.toggle('is-urgent', rec.isUrgent);
  const charsLabel = rec.totalChars >= 10000
    ? `約 ${(rec.totalChars / 10000).toFixed(1)} 萬字`
    : `約 ${rec.totalChars.toLocaleString()} 字`;
  textEl.textContent = rec.isUrgent
    ? `本幕已累積 ${rec.count} 則對話（${charsLabel}），強烈建議開啟新一幕切斷冗長上下文`
    : `本幕已達 ${rec.count} 則對話（${charsLabel}），建議開啟新一幕以維持記憶精準度並節省 Token`;
  bar.classList.remove('hidden');
}

function updateSummaryMemoryStatus(s) {
  const statusEl = $('summaryMemoryStatus');
  if (!statusEl) return;
  const pages = Array.isArray(s.summaryPages) ? s.summaryPages : [];
  const enabledCount = pages.filter(p => p && p.enabled !== false).length;
  const tok = estimateTokens(getCompiledStorySummary(s));
  statusEl.textContent = `已啟用 ${enabledCount}/${pages.length} 頁 · ~${tok} tok`;
}

function renderSummaryPagesSection(s) {
  ensureScriptSummaryPages(s);
  const pages = s.summaryPages || [];
  const activePage = getActiveSummaryPage(s);
  updateSummaryMemoryStatus(s);

  const bar = $('summaryTabsBar');
  if (bar) {
    const tabsHtml = pages.map(p => {
      const isActive = p.id === activePage.id;
      const isArchived = p.enabled === false;
      return `
        <button type="button" data-summary-page-id="${escapeHtml(p.id)}" class="summary-tab-btn ${isActive ? 'is-active' : ''} ${isArchived ? 'is-archived' : ''}" title="${escapeHtml(p.title)}${isArchived ? '（已封存，不送給 AI）' : '（送給 AI）'}">
          <span class="summary-tab-dot"></span>
          <span class="truncate">${escapeHtml(p.title)}</span>
        </button>
      `;
    }).join('');
    bar.innerHTML = `${tabsHtml}<button id="btnAddSummaryPage" type="button" class="summary-add-btn" title="新增空白摘要分頁" aria-label="新增空白摘要分頁"><i data-lucide="plus" class="w-3 h-3"></i></button>`;
  }

  const titleEl = $('inputSummaryPageTitle');
  if (titleEl && document.activeElement !== titleEl) titleEl.value = activePage.title || '';

  const sumEl = $('inputStorySummary');
  if (sumEl) {
    if (document.activeElement !== sumEl) sumEl.value = activePage.content || '';
    sumEl.classList.toggle('opacity-75', activePage.enabled === false);
  }

  const togBtn = $('btnToggleSummaryPageEnabled');
  if (togBtn) {
    const isEnabled = activePage.enabled !== false;
    togBtn.className = `summary-toggle-btn shrink-0 ${isEnabled ? 'is-enabled' : 'is-archived'}`;
    togBtn.innerHTML = isEnabled
      ? '<i data-lucide="eye" class="w-3 h-3"></i><span>送給 AI</span>'
      : '<i data-lucide="eye-off" class="w-3 h-3"></i><span>僅保留</span>';
  }

  $('btnDeleteSummaryPage')?.classList.toggle('hidden', pages.length <= 1);
}

function renderPlotTab() {
  const s = getActiveScript();
  ensureScriptActs(s);
  $('inputScriptTitle').value = s.title;
  $('inputGenre').value = s.genre;
  $('inputCurrentScene').value = s.currentScene;
  const layoutEl = $('inputSceneLayout');
  if (layoutEl) layoutEl.value = s.sceneLayout || '';
  $('inputWorldview').value = s.worldview;
  $('inputStyleRules').value = s.styleRules;
  renderSummaryPagesSection(s);

  renderActsBar();
  const autoClueEl = $('toggleAutoClues');
  if (autoClueEl) autoClueEl.checked = appState.aiConfig.autoUpdateClues !== false;
  const clueBadge = $('clueCountBadge');
  if (clueBadge) {
    clueBadge.textContent = `${s.clues.length} 條`;
    clueBadge.className = s.clues.length >= 10
      ? 'text-[10px] font-mono text-amber-600 dark:text-amber-400 font-semibold'
      : 'text-[10px] font-mono text-slate-400';
  }

  const clueList = $('clueList');
  clueList.innerHTML = s.clues.length === 0
    ? '<div class="text-[11px] text-slate-400 italic py-1">尚未加入線索或劇情變數</div>'
    : s.clues.map((clue, idx) => `
      <div class="flex items-center gap-1.5 group">
        <input type="text" data-clue-idx="${idx}" value="${escapeHtml(clue)}" class="clue-input flex-1 bg-slate-50 dark:bg-[#1a1f2e] border border-slate-200 dark:border-slate-700/80 rounded-lg px-2.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/60" />
        <button data-del-clue="${idx}" class="p-1 rounded text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition" title="移除">
          <i data-lucide="x" class="w-3.5 h-3.5"></i>
        </button>
      </div>
    `).join('');
  refreshIcons();
}

function renderCharactersTab() {
  const s = getActiveScript();
  $('charCountBadge').textContent = String(s.characters.length);
  const autoToggle = $('toggleAutoCharStatus');
  if (autoToggle) autoToggle.checked = appState.aiConfig.autoUpdateCharacterStatus !== false;

  const activeChars = s.characters.filter(c => c.active);
  $('activeCharPills').innerHTML = activeChars.length === 0
    ? '<span class="text-[11px] text-slate-400">無在場角色</span>'
    : activeChars.map(c => `
      <button data-mention-char="${escapeHtml(c.name)}" class="flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-500/20 border border-slate-200 dark:border-slate-700 text-[11px] font-medium transition shrink-0" title="點擊插入角色名稱至輸入框">
        <span>${escapeHtml(c.avatar || '👤')}</span>
        <span>${escapeHtml(c.name)}</span>
      </button>
    `).join('');

  const list = $('characterList');
  list.innerHTML = s.characters.length === 0
    ? '<div class="text-center py-8 text-xs text-slate-400">尚無人物，點擊上方「新增人物」開始建立。</div>'
    : s.characters.map((c, idx) => {
      const cardClasses = ['char-card', idx === 0 && 'is-protag', c.isNew && 'is-new', !c.active && 'is-offstage'].filter(Boolean).join(' ');
      const liveRows = [];
      if (c.location) {
        liveRows.push(`
          <div class="char-meta-row">
            <div class="char-meta-text min-w-0"><span class="char-meta-label">位置</span>${escapeHtml(c.location)}</div>
            ${c.locationUpdated && !c.statusLocked ? '<span class="char-status-updated-pill" title="此輪劇情推演已更新位置">● 已更新</span>' : ''}
          </div>
        `);
      }
      if (idx > 0 && c.relationship) {
        liveRows.push(`
          <div class="char-meta-row">
            <div class="char-meta-text min-w-0"><span class="char-meta-label">關係</span>${escapeHtml(c.relationship)}</div>
            ${c.relationshipUpdated && !c.statusLocked ? '<span class="char-status-updated-pill" title="此輪劇情推演已更新與主角關係">● 已更新</span>' : ''}
          </div>
        `);
      }
      if (c.status || c.statusLocked) {
        liveRows.push(`
          <div class="char-meta-row">
            <div class="char-meta-text min-w-0"><span class="char-meta-label">狀態</span>${c.status ? escapeHtml(c.status) : '<span class="opacity-60">（未設定）</span>'}</div>
            ${c.statusUpdated && !c.statusLocked ? '<span class="char-status-updated-pill" title="此輪劇情推演已更新狀態">● 已更新</span>' : ''}
          </div>
        `);
      }
      if (c.outfit) {
        liveRows.push(`
          <div class="char-meta-row">
            <div class="char-meta-text min-w-0"><span class="char-meta-label">服裝</span>${escapeHtml(c.outfit)}</div>
            ${c.outfitUpdated && !c.statusLocked ? '<span class="char-status-updated-pill" title="此輪劇情推演已更新服裝">● 已更新</span>' : ''}
          </div>
        `);
      }
      const detailItems = [['appearance', '外表'], ['physique', '身材'], ['traits', '性格'], ['motivation', '動機']]
        .filter(([k]) => c[k])
        .map(([k, label]) => `<div class="char-detail-item"><span class="char-detail-label">${label}：</span>${escapeHtml(c[k])}</div>`);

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
              <button type="button" data-sync-one-char="${escapeHtml(c.id)}" class="char-sync-one-btn" title="依全劇劇情與前情提要，深度整理「${escapeHtml(c.name)}」的完整個人檔案（先預覽再套用）" aria-label="整理${escapeHtml(c.name)}個人檔案">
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
          ${detailItems.length > 0 ? `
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
  refreshIcons();
}

function renderSnapshots() {
  const s = getActiveScript();
  const snaps = Array.isArray(s.snapshots) ? s.snapshots : [];
  const badge = $('snapshotCountBadge');
  if (badge) badge.textContent = String(snaps.length);
  const list = $('snapshotList');
  if (!list) return;
  if (snaps.length === 0) {
    list.innerHTML = '<div class="text-center py-5 text-xs text-slate-400">尚無存檔點。可點擊輸入列上方「建立存檔點」，或於重生成／編輯重推／回朔時自動備份。</div>';
    return;
  }
  list.innerHTML = s.snapshots.map(snap => {
    const isRenaming = editingSnapshotId === snap.id;
    const isComparing = comparingSnapshotId === snap.id;
    const isCrossAct = Boolean(snap.actId && s.activeActId && snap.actId !== s.activeActId);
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
            ` : `<div class="text-xs font-medium text-slate-800 dark:text-slate-100 flex items-center gap-1.5 flex-wrap">
                <span class="truncate">${escapeHtml(snap.label)}</span>
                ${snap.actTitle ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-700/80 text-slate-600 dark:text-slate-300 shrink-0">${escapeHtml(snap.actTitle)}</span>` : ''}
                ${isCrossAct ? '<span class="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 shrink-0" title="此存檔屬於其他幕次，還原前將再次確認">跨幕</span>' : ''}
              </div>`}
            <div class="text-[11px] text-slate-400 mt-0.5">${escapeHtml(snap.createdAt)} · ${snap.messageCount} 則紀錄</div>
          </div>
          <div class="flex items-center gap-0.5 shrink-0">
            <button data-rename-snap="${escapeHtml(snap.id)}" class="p-1 rounded text-slate-400 hover:text-indigo-500" title="重新命名分支"><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button>
            <button data-compare-snap="${escapeHtml(snap.id)}" class="p-1 rounded ${isComparing ? 'text-indigo-500 bg-indigo-500/10' : 'text-slate-400 hover:text-indigo-500'}" title="與目前進度對比分支差異"><i data-lucide="git-compare" class="w-3.5 h-3.5"></i></button>
            <button data-del-snap="${escapeHtml(snap.id)}" class="p-1 rounded text-slate-400 hover:text-rose-500" title="刪除存檔"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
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
  refreshIcons();
}

function renderMessages() {
  const s = getActiveScript();
  const container = $('messagesContainer');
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
          <article data-msg-id="${escapeHtml(m.id)}" class="ui-card group rounded-2xl border ${m.isError ? 'border-rose-500/40' : ''} shadow-sm overflow-hidden fade-in">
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
                ${!isLast ? `<button data-rewind-msg="${escapeHtml(m.id)}" class="px-1.5 sm:px-2 py-1 rounded-md text-[11px] text-amber-600 dark:text-amber-400 hover:bg-amber-500/15 flex items-center gap-1" title="回朔至此處（自動備份後續分支）"><i data-lucide="history" class="w-3 h-3"></i><span>回朔</span></button>` : ''}
                <button data-regen-msg="${escapeHtml(m.id)}" class="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-200/60 dark:hover:bg-slate-800" title="重新生成此段"><i data-lucide="refresh-cw" class="w-3 h-3"></i></button>
                <button data-copy-msg="${escapeHtml(m.id)}" class="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800" title="複製文字"><i data-lucide="copy" class="w-3 h-3"></i></button>
                <button data-clue-from-msg="${escapeHtml(m.id)}" class="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-emerald-500/10" title="收錄線索（若已反白文字將直接收錄）"><i data-lucide="bookmark-plus" class="w-3 h-3"></i></button>
              </div>
            </div>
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
            <div class="p-4 sm:p-5">
              ${isEditing ? `
                <div class="space-y-2.5">
                  <label class="block text-[11px] font-medium text-slate-500">修改正文內容：</label>
                  <textarea id="editMsgContent" rows="6" class="w-full bg-slate-50 dark:bg-[#0f131d] border border-indigo-400 dark:border-indigo-500/60 rounded-xl p-3 text-sm leading-relaxed focus:outline-none">${escapeHtml(m.content)}</textarea>
                  <div data-msg-id="${escapeHtml(m.id)}" class="flex justify-end gap-2">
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
      }
      const isDirector = m.role === 'director';
      return `
        <article class="group flex justify-end fade-in">
          <div class="${isEditing ? 'w-full' : 'w-fit'} max-w-[92%] sm:max-w-[85%] rounded-2xl border ${isDirector ? 'bg-amber-50/80 dark:bg-amber-950/25 border-amber-200 dark:border-amber-500/30' : 'bg-indigo-600/10 dark:bg-indigo-500/15 border-indigo-200 dark:border-indigo-500/30'} p-3.5 sm:p-4">
            <div class="flex items-center justify-between gap-4 mb-1.5 text-[11px]">
              <div class="flex items-center gap-1.5 font-semibold ${isDirector ? 'text-amber-700 dark:text-amber-300' : 'text-indigo-700 dark:text-indigo-300'}">
                <i data-lucide="${isDirector ? 'clapperboard' : 'user'}" class="w-3.5 h-3.5"></i>
                <span>${isDirector ? '導演指令 (OOC)' : '玩家行動 / 對話'}</span>
                <span class="font-mono font-normal opacity-60">#${index + 1} · ${escapeHtml(m.timestamp || '')}</span>
              </div>
              <div class="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                <button data-edit-msg="${escapeHtml(m.id)}" class="px-1.5 py-0.5 rounded text-slate-500 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10" title="修改"><i data-lucide="pencil" class="w-3 h-3"></i></button>
                ${!isLast ? `<button data-rewind-msg="${escapeHtml(m.id)}" class="px-1.5 py-0.5 rounded text-amber-600 dark:text-amber-400 hover:bg-amber-500/15 flex items-center gap-0.5" title="回朔至此"><i data-lucide="history" class="w-3 h-3"></i><span>回朔</span></button>` : ''}
                <button data-del-msg="${escapeHtml(m.id)}" class="px-1.5 py-0.5 rounded text-slate-400 hover:text-rose-500" title="刪除此則"><i data-lucide="trash-2" class="w-3 h-3"></i></button>
              </div>
            </div>
            ${isEditing ? `
              <div class="space-y-2">
                <textarea id="editMsgContent" rows="3" class="w-full bg-white dark:bg-[#0f131d] border border-indigo-400 rounded-xl p-2.5 text-sm focus:outline-none">${escapeHtml(m.content)}</textarea>
                <div class="flex flex-wrap justify-end gap-2">
                  <button data-cancel-edit="true" class="px-2.5 py-1 rounded-lg text-xs text-slate-500 hover:bg-black/5 dark:hover:bg-white/5">取消</button>
                  <button data-save-edit="${escapeHtml(m.id)}" class="px-3 py-1 rounded-lg text-xs font-medium bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-100 transition">僅儲存</button>
                  <button data-save-and-run="${escapeHtml(m.id)}" class="px-3 py-1 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition flex items-center gap-1" title="${isLast ? '儲存內容並立即開始推演' : '儲存內容、自動備份原分支，並從這則重新推演'}"><i data-lucide="sparkles" class="w-3 h-3"></i><span>儲存並推演</span></button>
                </div>
              </div>
            ` : `<div class="story-content text-slate-800 dark:text-slate-100 whitespace-pre-wrap">${escapeHtml(m.content)}</div>`}
          </div>
        </article>
      `;
    }).join('');
  }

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
  renderNewActHint();
  refreshIcons();
  requestAnimationFrame(updateScrollEdgeButton);
}

function renderSuggestions() {
  const sugContainer = $('suggestionsContainer');
  if (!sugContainer) return;
  if (runtime.isGenerating) {
    sugContainer.setAttribute('aria-busy', 'false');
    sugContainer.innerHTML = '';
    return;
  }
  const isDirector = appState.inputMode === 'director';
  const items = getCurrentSuggestionItems(getActiveScript(), appState.inputMode);
  const isRefreshing = runtime.refreshingSuggestionsMode === appState.inputMode;
  sugContainer.setAttribute('aria-busy', isRefreshing ? 'true' : 'false');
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
}

function renderInputModeButtons() {
  document.querySelectorAll('.input-mode-group[data-mode-group]').forEach(group => {
    const gm = group.dataset.modeGroup;
    group.classList.toggle('is-active-action', gm === 'action' && appState.inputMode === 'action');
    group.classList.toggle('is-active-director', gm === 'director' && appState.inputMode === 'director');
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

  const directorSample = getCurrentSuggestionItems(getActiveScript(), 'director')[0] || '';
  $('userInput').placeholder = appState.inputMode === 'director'
    ? `輸入導演靈感（例如：${directorSample.slice(0, 22)}...）`
    : '輸入行動或對話...';
  renderSuggestions();
}

function renderSidebarTabs() {
  if (appState.activeTab !== 'plot' && appState.activeTab !== 'characters') {
    appState.activeTab = 'plot';
  }
  document.querySelectorAll('.sidebar-tab').forEach(btn => {
    const active = btn.dataset.tab === appState.activeTab;
    btn.className = `sidebar-tab flex-1 flex items-center justify-center gap-1 py-2 px-1 text-xs font-medium rounded-t-lg border-b-2 transition whitespace-nowrap ${
      active
        ? 'border-indigo-500 text-indigo-600 dark:text-indigo-400 bg-indigo-50/40 dark:bg-indigo-500/10'
        : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
    }`;
  });
  $('tabPlot').classList.toggle('hidden', appState.activeTab !== 'plot');
  $('tabCharacters').classList.toggle('hidden', appState.activeTab !== 'characters');
}

function updateScrollEdgeButton() {
  const stream = $('storyStream');
  const btn = $('btnScrollEdge');
  if (!stream || !btn) return;
  if (stream.scrollHeight - stream.clientHeight <= 60) {
    btn.classList.add('opacity-0', 'pointer-events-none');
    return;
  }
  btn.classList.remove('opacity-0', 'pointer-events-none');
  const atBottom = stream.scrollHeight - stream.scrollTop - stream.clientHeight <= 80;
  btn.dataset.direction = atBottom ? 'up' : 'down';
  const label = atBottom ? '回到劇本頂端' : '直達最新劇情';
  btn.setAttribute('title', label);
  btn.setAttribute('aria-label', label);
}

function scrollToBottom() {
  const stream = $('storyStream');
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
// MODALS LOGIC (Model Guide, Character, AI Settings, Script Manager)
// =========================================================
function positionModelGuidePopover() {
  const btn = $('btnModelGuideTip');
  const pop = $('modelGuidePopover');
  if (!btn || !pop || pop.classList.contains('hidden')) return;
  const btnRect = btn.getBoundingClientRect();
  const popRect = pop.getBoundingClientRect();
  const margin = 12;
  const gap = 8;

  const left = Math.min(Math.max(margin, btnRect.left), Math.max(margin, window.innerWidth - popRect.width - margin));
  let top = btnRect.bottom + gap;
  if (top + popRect.height > window.innerHeight - margin && btnRect.top - popRect.height - gap >= margin) {
    top = btnRect.top - popRect.height - gap;
  }
  top = Math.min(Math.max(margin, top), Math.max(margin, window.innerHeight - popRect.height - margin));
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

const MODEL_GUIDES = {
  gemini: {
    title: 'Gemini 免費扮演・模型 CP 值指南',
    items: [
      { tone: 'emerald', heading: '1. 首選主力：gemini-3.5-flash-lite', model: 'gemini-3.5-flash-lite', desc: '免費每日額度（RPD）大、速度極快且不易 503，繁中角色扮演與劇本標籤最穩，日常推劇首選。' },
      { tone: 'indigo', heading: '2. 關鍵劇情補強：gemini-3.6-flash', model: 'gemini-3.6-flash', desc: '文筆細膩度、長線伏筆與情緒張力更佳，適合大場面或高潮轉折時切換（免費次數較少）。' },
      { tone: 'slate', heading: '3. 超大量備用：Gemma 系列（gemma-3-27b-it / gemma-4）', model: '', desc: '免費每日額度最高，但繁中扮演與標籤服從度較弱，且部分型號不支援 system_instruction（可能回 400），不建議當主力。' }
    ],
    tip: '不同模型的免費 RPD 額度分開計算，建議主力用 flash-lite 並開啟下方「自動降級」。',
    linkText: '前往 AI Studio 查即時額度 →',
    linkUrl: 'https://aistudio.google.com/'
  },
  openai: {
    title: 'OpenAI GPT・選型攻略',
    items: [
      { tone: 'emerald', heading: '1. 性價比主力：gpt-6-luna', model: 'gpt-6-luna', url: 'https://api.openai.com/v1', desc: '官方指定接替 GPT-4o / GPT-4.1 系列的次世代高性價比主力（輸入 $0.10 / 輸出 $0.50），日常扮演與標籤服從度極穩。' },
      { tone: 'indigo', heading: '2. 旗艦細膩敘事：gpt-6.1-sol', model: 'gpt-6.1-sol', url: 'https://api.openai.com/v1', desc: '複雜群像戲、多線伏筆推進與角色個性一致性最強，適合重視文筆深度與邏輯的長劇本。' },
      { tone: 'slate', heading: '3. 進階旗艦備選：gpt-6.2-sol', model: 'gpt-6.2-sol', url: 'https://api.openai.com/v1', desc: '最新高階規劃與長上下文模型，適合大型多幕推理與高密度世界觀推演。' }
    ],
    tip: '點上方「套用」會切換至 OpenAI 官方端點並切到 OpenAI 專屬金鑰，不會把別家 Key 帶過來。',
    linkText: '前往 OpenAI Platform →',
    linkUrl: 'https://platform.openai.com/'
  },
  deepseek: {
    title: 'DeepSeek・選型攻略',
    items: [
      { tone: 'sky', heading: '1. 主力敘事：deepseek-flash', model: 'deepseek-flash', url: 'https://api.deepseek.com/v1', desc: '高速高吞吐且保留極佳中文小說文筆，價格極低，擅長古風武俠、都市情感與懸疑渲染。' },
      { tone: 'indigo', heading: '2. 深度推理：deepseek-reasoner', model: 'deepseek-reasoner', url: 'https://api.deepseek.com/v1', desc: '支援思考鏈 reasoning_content，適合高難度本格推理與嚴謹伏筆佈局（首字稍慢）。' }
    ],
    tip: '使用 DeepSeek 請貼上 DeepSeek Platform 申請的專屬 API Key（依 Base URL 獨立儲存）。',
    linkText: '前往 DeepSeek Platform →',
    linkUrl: 'https://platform.deepseek.com/'
  },
  openrouter: {
    title: 'OpenRouter・選型攻略',
    items: [
      { tone: 'emerald', heading: '1. 百萬上下文免費快：meta/muse-ember-1.1:free', model: 'meta/muse-ember-1.1:free', url: 'https://openrouter.ai/api/v1', desc: 'Meta 新一代 1M 上下文高速推理模型（~220–334 tok/s），OpenRouter 限時免費；免費期結束後可切換標準版 meta/muse-ember-1.1（$0.07/$0.35 per M）。' },
      { tone: 'violet', heading: '2. 扮演王牌：anthropic/claude-sonnet-5.5', model: 'anthropic/claude-sonnet-5.5', url: 'https://openrouter.ai/api/v1', desc: '透過 OpenRouter 統一帳單呼叫 Claude Sonnet 5.5，角色心理張力與文筆表現極佳。' },
      { tone: 'sky', heading: '3. 高 CP 敘事：deepseek/deepseek-v4.1-flash', model: 'deepseek/deepseek-v4.1-flash', url: 'https://openrouter.ai/api/v1', desc: '高速度與高性價比的中文小說敘事模型，長對話表現流暢。' },
      { tone: 'slate', heading: '4. 開源旗艦：openai/gpt-oss-120b', model: 'openai/gpt-oss-120b', url: 'https://openrouter.ai/api/v1', desc: 'OpenAI 開源權重旗艦推理模型，格式穩定且價格親民。' }
    ],
    tip: 'OpenRouter 金鑰與其他相容站點完全分開儲存，可自由填入站上任意 model slug。',
    linkText: '前往 OpenRouter 模型列表 →',
    linkUrl: 'https://openrouter.ai/models'
  },
  meta: {
    title: 'Meta 官方 Model API・選型攻略',
    items: [
      { tone: 'sky', heading: '1. 百萬上下文極省主力：muse-ember-1.1', model: 'muse-ember-1.1', url: 'https://api.meta.ai/v1', desc: 'Meta 官方直連（1M 上下文、限時免費，之後 $0.07/$0.35 per M），金鑰與 OpenRouter 各自獨立儲存。' },
      { tone: 'indigo', heading: '2. 進階推理：muse-spark-1.3', model: 'muse-spark-1.3', url: 'https://api.meta.ai/v1', desc: '適合複雜邏輯推演與長篇世界觀維護。' }
    ],
    tip: 'Meta 官方金鑰只綁定 https://api.meta.ai/v1，不會與 OpenRouter 混用。若瀏覽器直連遇 CORS 阻擋，可改切「OR Ember 1.1 (免費)」透過 OpenRouter 呼叫同模型。',
    linkText: '前往 Meta Model API 文件 →',
    linkUrl: 'https://github.com/meta-models/meta-model-cookbook'
  },
  groq: {
    title: 'Groq・高 CP 免費極速選型攻略',
    items: [
      { tone: 'amber', heading: '1. 免費 CP 主力：openai/gpt-oss-120b', model: 'openai/gpt-oss-120b', url: 'https://api.groq.com/openai/v1', desc: '120B MoE 推理模型（~500 tokens/s），繁中指令與 XML 標籤服從度極穩，日常推劇首選。' },
      { tone: 'emerald', heading: '2. 繁中敘事首選：qwen/qwen3.8-27b', model: 'qwen/qwen3.8-27b', url: 'https://api.groq.com/openai/v1', desc: '新一代 Qwen 3.8 推理模型，中文文筆細膩、角色張力佳，且與 GPT-OSS 分開計算免費額度，最適合當主力或第一備援。' },
      { tone: 'slate', heading: '3. 極速推理備援：openai/gpt-oss-20b', model: 'openai/gpt-oss-20b', url: 'https://api.groq.com/openai/v1', desc: '20B 推理模型（~1,000 tokens/s）獨立免費配額，主力 429/503 時無縫接手。' }
    ],
    tip: '貼上同一把 gsk_ 開頭的 Groq Key 後，可按「查詢可用模型」自動偵測帳號可用高能力模型；開啟下方「自動備援切換」後遇 429/503 會自動切換（自動排除 8B 與舊版 Llama 3 等低階模型）。',
    linkText: '前往 Groq Console →',
    linkUrl: 'https://console.groq.com/'
  },
  claude: {
    title: 'Anthropic Claude・選型攻略',
    items: [
      { tone: 'orange', heading: '1. 角色扮演首選：claude-sonnet-5-5', model: 'claude-sonnet-5-5', desc: '新一代扮演主力，細膩心理描寫、人物張力、對話節奏與潛台詞表現最強且回應更快。' },
      { tone: 'emerald', heading: '2. 輕快省費：claude-haiku-5-5', model: 'claude-haiku-5-5', desc: '回應最快、成本最低，適合日常推進劇情或頻繁互動的支線場景。' },
      { tone: 'indigo', heading: '3. 頂級長線推理：claude-opus-5-5', model: 'claude-opus-5-5', desc: '複雜群像戲、多重伏筆回收與高潮大場面最強，但費用最高。' }
    ],
    tip: 'Claude 5.5 已停用自訂 temperature 參數（系統已自動省略並停用滑桿），並已自動附帶瀏覽器直連 CORS 標頭。',
    linkText: '前往 Anthropic Console →',
    linkUrl: 'https://console.anthropic.com/'
  },
  xai: {
    title: 'xAI Grok・選型攻略',
    items: [
      { tone: 'sky', heading: '1. 日常與長線首選：grok-4.3', model: 'grok-4.3', desc: '百萬上下文、反應快、語氣生動且指令遵循穩定，適合各類型文字劇本扮演。' },
      { tone: 'violet', heading: '2. 旗艦深度推理：grok-4.7', model: 'grok-4.7', desc: '最強世界觀推演與複雜多方博弈能力，適合硬核懸疑、科幻或策略劇本。' }
    ],
    tip: '已內建 xAI 原生端點 https://api.x.ai/v1，只需貼上 xai- 開頭的 API Key 即可串流推演。',
    linkText: '前往 xAI Console →',
    linkUrl: 'https://console.x.ai/'
  }
};

const GUIDE_CARD_STYLES = {
  emerald: { box: 'bg-emerald-50/70 dark:bg-emerald-500/10 border-emerald-200/80 dark:border-emerald-500/30', title: 'text-emerald-700 dark:text-emerald-300', btn: 'bg-emerald-600 hover:bg-emerald-500 text-white' },
  indigo: { box: 'bg-indigo-50/70 dark:bg-indigo-500/10 border-indigo-200/80 dark:border-indigo-500/30', title: 'text-indigo-700 dark:text-indigo-300', btn: 'bg-indigo-600 hover:bg-indigo-500 text-white' },
  sky: { box: 'bg-sky-50/70 dark:bg-sky-500/10 border-sky-200/80 dark:border-sky-500/30', title: 'text-sky-700 dark:text-sky-300', btn: 'bg-sky-600 hover:bg-sky-500 text-white' },
  amber: { box: 'bg-amber-50/70 dark:bg-amber-500/10 border-amber-200/80 dark:border-amber-500/30', title: 'text-amber-700 dark:text-amber-300', btn: 'bg-amber-600 hover:bg-amber-500 text-white' },
  orange: { box: 'bg-orange-50/70 dark:bg-orange-500/10 border-orange-200/80 dark:border-orange-500/30', title: 'text-orange-700 dark:text-orange-300', btn: 'bg-orange-600 hover:bg-orange-500 text-white' },
  violet: { box: 'bg-violet-50/70 dark:bg-violet-500/10 border-violet-200/80 dark:border-violet-500/30', title: 'text-violet-700 dark:text-violet-300', btn: 'bg-violet-600 hover:bg-violet-500 text-white' },
  slate: { box: 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700/80', title: 'text-slate-700 dark:text-slate-200', btn: 'bg-slate-600 hover:bg-slate-500 text-white' }
};

function resolveGuideKey(provider) {
  if (provider === 'openai') {
    const url = ($('inputApiBaseUrl')?.value || '').toLowerCase();
    if (url.includes('deepseek.com')) return 'deepseek';
    if (url.includes('api.meta.ai')) return 'meta';
    if (url.includes('openrouter.ai')) return 'openrouter';
    if (url.includes('groq.com')) return 'groq';
    return 'openai';
  }
  return MODEL_GUIDES[provider] ? provider : 'gemini';
}

function renderModelGuideContent(provider) {
  const guide = MODEL_GUIDES[resolveGuideKey(provider)] || MODEL_GUIDES.gemini;
  const titleEl = $('modelGuideTitle');
  const bodyEl = $('modelGuideBody');
  const footerEl = $('modelGuideFooter');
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

function refreshGuidePopoverIfOpen() {
  const pop = $('modelGuidePopover');
  if (pop && !pop.classList.contains('hidden')) {
    renderModelGuideContent(tempSelectedProvider);
    positionModelGuidePopover();
  }
}

function openModelGuidePopover(pin = false) {
  const btn = $('btnModelGuideTip');
  const pop = $('modelGuidePopover');
  if (!btn || !pop) return;
  if (modelGuideHideTimer) { clearTimeout(modelGuideHideTimer); modelGuideHideTimer = null; }
  if (pin) modelGuidePinned = true;
  renderModelGuideContent(tempSelectedProvider);
  pop.classList.remove('hidden');
  btn.setAttribute('aria-expanded', 'true');
  positionModelGuidePopover();
}

function closeModelGuidePopover() {
  const btn = $('btnModelGuideTip');
  const pop = $('modelGuidePopover');
  if (modelGuideHideTimer) { clearTimeout(modelGuideHideTimer); modelGuideHideTimer = null; }
  modelGuidePinned = false;
  pop?.classList.add('hidden');
  btn?.setAttribute('aria-expanded', 'false');
}

function scheduleCloseModelGuidePopover() {
  if (modelGuideHideTimer) clearTimeout(modelGuideHideTimer);
  modelGuideHideTimer = setTimeout(() => { if (!modelGuidePinned) closeModelGuidePopover(); }, 180);
}

const getAvatarPool = () => (
  activeAvatarCategory === 'all'
    ? AVATAR_PRESET_CATEGORIES.flatMap(c => c.items)
    : (AVATAR_PRESET_CATEGORIES.find(c => c.id === activeAvatarCategory)?.items || [])
);

function setAvatarPickerOpen(open) {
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

function renderAvatarPresetPicker() {
  const tabsEl = $('avatarCategoryTabs');
  const gridEl = $('avatarPresetGrid');
  if (!tabsEl || !gridEl) return;
  const currentAvatar = ($('editCharAvatar')?.value || '').trim();
  const cats = [{ id: 'all', label: '全部' }, ...AVATAR_PRESET_CATEGORIES.map(({ id, label }) => ({ id, label }))];
  tabsEl.innerHTML = cats.map(c =>
    `<button type="button" data-avatar-cat="${escapeHtml(c.id)}" class="avatar-cat-btn ${activeAvatarCategory === c.id ? 'is-active' : ''}">${escapeHtml(c.label)}</button>`
  ).join('');
  gridEl.innerHTML = getAvatarPool().map(emoji =>
    `<button type="button" data-avatar-pick="${escapeHtml(emoji)}" class="avatar-preset-btn ${currentAvatar === emoji ? 'is-selected' : ''}" title="${escapeHtml(emoji)}">${escapeHtml(emoji)}</button>`
  ).join('');
}

function openCharacterModal(charId = null) {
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
  const relEl = $('editCharRelationship');
  if (relEl) relEl.value = char?.relationship || '';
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

let tempSelectedProvider = 'mock';
let tempApiKeys = { gemini: '', openai: '', claude: '', xai: '' };
let tempApiKeysByBaseUrl = {};
let tempOpenaiBaseUrl = 'https://api.openai.com/v1';
let tempModelsByProvider = { ...PROVIDER_DEFAULT_MODELS };
let tempModelsByBaseUrl = {};

function renderGroqQuickModelPills(models = GROQ_CURATED_FALLBACKS) {
  const wrap = $('groqQuickModelPills');
  if (!wrap) return;
  const list = Array.isArray(models) && models.length > 0 ? models : GROQ_CURATED_FALLBACKS;
  wrap.innerHTML = list.slice(0, 6).map((m, i) => `
    <button type="button" data-pick-model="${escapeHtml(m)}" class="px-2 py-0.5 rounded-md text-[11px] font-mono ${
      i === 0
        ? 'bg-amber-50 dark:bg-amber-500/15 hover:bg-amber-100 dark:hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-500/35'
        : 'bg-slate-100 dark:bg-slate-800 hover:bg-indigo-500/20 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
    } transition">${escapeHtml(m)}</button>
  `).join('');
}

const OPENAI_ENDPOINT_QUICK_MODELS = {
  openai: {
    label: 'OpenAI 推薦模型：',
    models: [
      { id: 'gpt-6-luna', tone: 'tone-emerald', tag: '主力' },
      { id: 'gpt-6.1-sol', tone: '' },
      { id: 'gpt-6.2-sol', tone: '' }
    ]
  },
  deepseek: {
    label: 'DeepSeek 推薦模型：',
    models: [
      { id: 'deepseek-flash', tone: 'tone-sky', tag: '主力' },
      { id: 'deepseek-reasoner', tone: '' }
    ]
  },
  openrouter: {
    label: 'OpenRouter 推薦模型：',
    models: [
      { id: 'meta/muse-ember-1.1:free', tone: 'tone-fuchsia', tag: '免費' },
      { id: 'anthropic/claude-sonnet-5.5', tone: 'tone-violet' },
      { id: 'deepseek/deepseek-v4.1-flash', tone: '' },
      { id: 'openai/gpt-oss-120b', tone: '' },
      { id: 'meta/muse-ember-1.1', tone: '' }
    ]
  },
  meta: {
    label: 'Meta 官方模型：',
    models: [
      { id: 'muse-ember-1.1', tone: 'tone-blue', tag: '1M' },
      { id: 'muse-spark-1.3', tone: '' },
      { id: 'muse-wonder-1.0', tone: '' }
    ]
  },
  custom: {
    label: '常用相容模型：',
    models: [
      { id: 'gpt-6-luna', tone: 'tone-emerald' },
      { id: 'deepseek-flash', tone: 'tone-sky' },
      { id: 'meta/muse-ember-1.1:free', tone: 'tone-fuchsia', url: 'https://openrouter.ai/api/v1' },
      { id: 'muse-ember-1.1', tone: 'tone-blue', url: 'https://api.meta.ai/v1' }
    ]
  }
};

function detectOpenaiEndpointKey(urlStr) {
  const u = String(urlStr || '').toLowerCase();
  if (isGroqBaseUrl(u)) return 'groq';
  if (u.includes('api.meta.ai')) return 'meta';
  if (u.includes('openrouter.ai')) return 'openrouter';
  if (u.includes('deepseek.com')) return 'deepseek';
  if (u.includes('api.openai.com')) return 'openai';
  return 'custom';
}

function renderOpenaiQuickModelPills(endpointKey) {
  const wrap = $('openaiQuickModelPills');
  const labelEl = $('openaiQuickModelsLabel');
  if (!wrap) return;
  const spec = OPENAI_ENDPOINT_QUICK_MODELS[endpointKey] || OPENAI_ENDPOINT_QUICK_MODELS.custom;
  if (labelEl) labelEl.textContent = spec.label;
  const curModel = ($('inputApiModel')?.value || '').trim();
  wrap.innerHTML = spec.models.map(item => `
    <button type="button" data-pick-model="${escapeHtml(item.id)}"${item.url ? ` data-pick-url="${escapeHtml(item.url)}"` : ''} class="ai-quick-pill ${item.tone || ''} ${curModel === item.id ? 'is-selected' : ''}">
      <span>${escapeHtml(item.id)}</span>${item.tag ? `<span class="ai-pill-tag"><span>${escapeHtml(item.tag)}</span></span>` : ''}
    </button>
  `).join('');
}

function renderApiKeyStatusBadge() {
  const badge = $('apiKeyStatusBadge');
  const keyInput = $('inputApiKey');
  if (!badge || !keyInput) return;
  const val = keyInput.value.trim();
  if (val) {
    badge.textContent = `專屬金鑰：${maskApiKeyPreview(val)}`;
    badge.className = 'text-[10px] px-1.5 py-0.5 rounded font-mono bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 shrink-0';
  } else {
    badge.textContent = '此站點未填金鑰';
    badge.className = 'text-[10px] px-1.5 py-0.5 rounded font-mono bg-amber-500/15 text-amber-700 dark:text-amber-300 shrink-0';
  }
}

function syncOpenaiEndpointUi() {
  const endpointKey = tempSelectedProvider === 'openai' ? detectOpenaiEndpointKey(tempOpenaiBaseUrl) : '';
  const isGroq = endpointKey === 'groq';
  const toggleFlexWrap = (id, show) => {
    const el = $(id);
    if (!el) return;
    el.classList.toggle('hidden', !show);
    el.classList.toggle('flex', show);
  };
  toggleFlexWrap('openaiQuickModels', tempSelectedProvider === 'openai' && !isGroq);
  toggleFlexWrap('groqQuickModels', isGroq);
  if (isGroq && !$('groqQuickModelPills')?.children.length) {
    renderGroqQuickModelPills(GROQ_CURATED_FALLBACKS);
  } else if (tempSelectedProvider === 'openai' && !isGroq) {
    renderOpenaiQuickModelPills(endpointKey);
  }

  document.querySelectorAll('#openaiPresetsWrap [data-preset-key]').forEach(btn => {
    btn.classList.toggle('is-active', btn.dataset.presetKey === endpointKey);
  });

  const showFallback = tempSelectedProvider === 'gemini' || isGroq;
  $('autoFallbackFieldWrap')?.classList.toggle('hidden', !showFallback);
  const descEl = $('autoFallbackDesc');
  if (descEl) {
    descEl.textContent = isGroq
      ? 'Groq 遇 429 限流、503 忙碌或 404 時，使用同一把 Key 自動查詢並無縫切換至下一個高能力模型'
      : 'Gemini 滿載或 404 時自動重試並無縫切換至下一個最新可用模型，全部失敗才提示';
  }

  if (tempSelectedProvider === 'openai') {
    const keyLabelEl = $('labelApiKeyTitle');
    const keyInput = $('inputApiKey');
    if (isGroq) {
      if (keyLabelEl) keyLabelEl.textContent = 'Groq API Key（gsk_...，同一把金鑰支援自動查詢可用模型與備援切換）';
      if (keyInput) keyInput.placeholder = '貼上 Groq API Key（gsk_...）';
    } else if (endpointKey === 'meta') {
      if (keyLabelEl) keyLabelEl.textContent = 'Meta 官方 API Key（api.meta.ai/v1，與 OpenRouter 獨立儲存）';
      if (keyInput) keyInput.placeholder = '貼上 Meta Model API Key...';
    } else if (endpointKey === 'openrouter') {
      if (keyLabelEl) keyLabelEl.textContent = 'OpenRouter API Key（sk-or-...，與 Meta 官方獨立儲存）';
      if (keyInput) keyInput.placeholder = '貼上 OpenRouter API Key（sk-or-...）';
    } else {
      if (keyLabelEl) keyLabelEl.textContent = PROVIDER_META.openai.keyLabel;
      if (keyInput) keyInput.placeholder = PROVIDER_META.openai.keyPlaceholder;
    }
  }
}

function switchOpenaiBaseUrlInModal(newUrl, forcedModel = null, savePrev = true) {
  const keyInput = $('inputApiKey');
  const modelInput = $('inputApiModel');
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
  if (forcedModel) tempModelsByBaseUrl[tempOpenaiBaseUrl] = forcedModel;
  syncOpenaiEndpointUi();
  renderApiKeyStatusBadge();
}

function openAiSettingsModal() {
  const cfg = appState.aiConfig;
  tempApiKeys = { gemini: '', openai: '', claude: '', xai: '', ...(cfg.apiKeys && typeof cfg.apiKeys === 'object' ? cfg.apiKeys : {}), openai: '' };
  tempApiKeysByBaseUrl = normalizeBaseUrlMap(cfg.apiKeysByBaseUrl);
  tempOpenaiBaseUrl = normalizeBaseUrlKey(cfg.baseUrl);
  if (cfg.provider === 'openai' && cfg.apiKey && !tempApiKeysByBaseUrl[tempOpenaiBaseUrl]) {
    tempApiKeysByBaseUrl[tempOpenaiBaseUrl] = String(cfg.apiKey).trim();
  } else if (cfg.provider !== 'mock' && cfg.provider !== 'openai' && cfg.apiKey && !tempApiKeys[cfg.provider]) {
    tempApiKeys[cfg.provider] = String(cfg.apiKey).trim();
  }
  tempModelsByProvider = { ...PROVIDER_DEFAULT_MODELS, ...(cfg.modelsByProvider && typeof cfg.modelsByProvider === 'object' ? cfg.modelsByProvider : {}) };
  tempModelsByBaseUrl = normalizeBaseUrlMap(cfg.modelsByBaseUrl);
  const keyInputEl = $('inputApiKey');
  const toggleVisBtn = $('btnToggleApiKeyVisible');
  if (keyInputEl) keyInputEl.type = 'password';
  if (toggleVisBtn) toggleVisBtn.textContent = '顯示';
  if (cfg.provider === 'openai' && cfg.model) tempModelsByBaseUrl[tempOpenaiBaseUrl] = cfg.model;
  else if (cfg.provider !== 'mock' && cfg.model) tempModelsByProvider[cfg.provider] = cfg.model;

  $('inputApiBaseUrl').value = cfg.baseUrl || 'https://api.openai.com/v1';
  $('togglePersistApiKey').checked = Boolean(cfg.persistApiKey);
  $('inputTemperature').value = cfg.temperature ?? 0.8;
  $('tempValLabel').textContent = String(cfg.temperature ?? 0.8);
  $('inputThinkingLevel').value = cfg.thinkingLevel || 'low';
  $('inputMemoryWindow').value = String(cfg.memoryWindow || 20);
  $('inputReplyLength').value = cfg.replyLength || 'standard';
  $('toggleShowThinking').checked = cfg.showThinking !== false;
  $('toggleAutoCharStatusInAi').checked = cfg.autoUpdateCharacterStatus !== false;
  $('toggleAutoCluesInAi').checked = cfg.autoUpdateClues !== false;
  $('toggleAutoFallback').checked = cfg.autoFallback !== false;
  $('promptPreviewBox').classList.add('hidden');

  tempSelectedProvider = cfg.provider || 'mock';
  selectProviderInModal(tempSelectedProvider, { skipSavePrev: true });
  openModal('modalAiSettings');
}

function selectProviderInModal(provider, opts = {}) {
  const keyInput = $('inputApiKey');
  const modelInput = $('inputApiModel');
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
  $('apiConfigFields').classList.toggle('hidden', provider === 'mock');
  $('baseUrlFieldWrap').classList.toggle('hidden', provider !== 'openai');

  const toggleFlexWrap = (id, show) => {
    const el = $(id);
    if (!el) return;
    el.classList.toggle('hidden', !show);
    el.classList.toggle('flex', show);
  };
  toggleFlexWrap('openaiPresetsWrap', provider === 'openai');
  toggleFlexWrap('geminiQuickModels', provider === 'gemini');
  toggleFlexWrap('openaiQuickModels', provider === 'openai');
  toggleFlexWrap('claudeQuickModels', provider === 'claude');
  toggleFlexWrap('xaiQuickModels', provider === 'xai');

  $('thinkingLevelFieldWrap')?.classList.toggle('hidden', provider !== 'gemini');
  const tuningGrid = $('aiTuningGrid');
  if (tuningGrid) {
    tuningGrid.classList.toggle('sm:grid-cols-3', provider === 'gemini');
    tuningGrid.classList.toggle('sm:grid-cols-2', provider !== 'gemini');
  }

  const meta = PROVIDER_META[provider];
  const keyLabelEl = $('labelApiKeyTitle');
  if (keyLabelEl) keyLabelEl.textContent = meta?.keyLabel || 'API Key（預設僅保留於目前分頁，各引擎金鑰獨立儲存）';
  keyInput.placeholder = meta?.keyPlaceholder || '貼上 API Key...';

  const tempInput = $('inputTemperature');
  const tempLabel = $('tempValLabel');
  if (tempInput && tempLabel) {
    const isClaude = provider === 'claude';
    tempInput.disabled = isClaude;
    tempInput.classList.toggle('opacity-50', isClaude);
    tempInput.classList.toggle('cursor-not-allowed', isClaude);
    tempLabel.textContent = isClaude ? '官方預設' : String(tempInput.value);
  }

  if (provider === 'mock') {
    keyInput.value = '';
  } else if (provider === 'openai') {
    tempOpenaiBaseUrl = normalizeBaseUrlKey($('inputApiBaseUrl').value);
    keyInput.value = tempApiKeysByBaseUrl[tempOpenaiBaseUrl] || '';
    modelInput.placeholder = defaultModelForBaseUrl(tempOpenaiBaseUrl);
    modelInput.value = tempModelsByBaseUrl[tempOpenaiBaseUrl] || defaultModelForBaseUrl(tempOpenaiBaseUrl);
  } else {
    keyInput.value = tempApiKeys[provider] || '';
    modelInput.placeholder = defaultModelForProvider(provider);
    modelInput.value = tempModelsByProvider[provider] || defaultModelForProvider(provider);
  }
  syncOpenaiEndpointUi();
  renderApiKeyStatusBadge();
  refreshGuidePopoverIfOpen();
}

function renderCloudSyncSection() {
  const tokenEl = $('inputCloudToken');
  const persistEl = $('togglePersistCloudToken');
  const gistIdEl = $('inputCloudGistId');
  const syncTextEl = $('cloudLastSyncText');
  if (tokenEl) tokenEl.value = getCloudSyncToken();
  if (persistEl) persistEl.checked = Boolean(appState.cloudSync?.persistToken);
  if (gistIdEl) gistIdEl.value = appState.cloudSync?.gistId || '';
  if (syncTextEl) syncTextEl.textContent = `上次同步時間：${formatSyncTimestamp(appState.cloudSync?.lastSyncedAt)}`;
}

function renderScriptManagerList() {
  updateStorageUsageMeter();
  renderCloudSyncSection();
  $('scriptManagerList').innerHTML = appState.scripts.map(s => {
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
          ${appState.scripts.length > 1 ? `<button data-delete-script="${escapeHtml(s.id)}" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10" title="刪除劇本"><i data-lucide="trash-2" class="w-4 h-4"></i></button>` : ''}
        </div>
      </div>
    `;
  }).join('');
  refreshIcons();
}


let pendingCloudPull = null; // { pulled, plan, mode: 'merge' | 'overwrite', resolutions: {} }

function renderCloudPullModal() {
  if (!pendingCloudPull) return;
  const { pulled, plan, mode, resolutions } = pendingCloudPull;
  const metaEl = $('cloudPullMetaText');
  if (metaEl) {
    metaEl.textContent = `雲端備份時間：${formatSyncTimestamp(pulled.updatedAt)} · 雲端共 ${pulled.scripts.length} 部劇本 · 本機共 ${appState.scripts.length} 部`;
  }
  document.querySelectorAll('[data-cloud-pull-mode]').forEach(btn => {
    const m = btn.dataset.cloudPullMode;
    btn.classList.remove('is-active-merge', 'is-active-overwrite');
    if (m === mode) btn.classList.add(mode === 'merge' ? 'is-active-merge' : 'is-active-overwrite');
  });
  const confirmBtn = $('btnConfirmCloudPull');
  if (confirmBtn) {
    confirmBtn.textContent = mode === 'merge' ? '確認合併載入' : '確認整包覆蓋';
    confirmBtn.className = mode === 'merge'
      ? 'px-4 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition'
      : 'px-4 py-1.5 rounded-lg text-xs font-medium bg-amber-600 hover:bg-amber-500 text-white transition';
  }
  const wrap = $('cloudPullPlanWrap');
  if (!wrap) return;

  if (mode === 'overwrite') {
    const lostHtml = plan.localOnly.length > 0
      ? `<div class="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 space-y-1.5">
          <div class="font-semibold">以下 ${plan.localOnly.length} 部「僅存在本機」的劇本將被移除：</div>
          <ul class="list-disc pl-4 space-y-0.5">${plan.localOnly.map(item => `<li>${escapeHtml(item.stats.title)}（${item.stats.actCount} 幕 · ${item.stats.messageCount} 則）</li>`).join('')}</ul>
        </div>`
      : `<div class="p-3 rounded-xl bg-slate-50 dark:bg-[#1f2638] border border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300">
          本機沒有獨有劇本，覆蓋後將完全同步為雲端的 ${pulled.scripts.length} 部劇本。
        </div>`;
    wrap.innerHTML = lostHtml;
    return;
  }

  const summaryBar = `
    <div class="p-3 rounded-xl bg-slate-50 dark:bg-[#1f2638] border border-slate-200 dark:border-slate-700/80 flex flex-wrap gap-2 text-[11px]">
      <span class="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-medium">＋ 新增雲端 ${plan.cloudOnly.length} 部</span>
      <span class="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-medium">保留本機獨有 ${plan.localOnly.length} 部</span>
      <span class="px-2 py-0.5 rounded bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300">內容一致 ${plan.identical.length} 部</span>
      ${plan.conflicts.length > 0 ? `<span class="px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-medium">有差異待選 ${plan.conflicts.length} 部</span>` : ''}
    </div>
  `;

  const cloudOnlyHtml = plan.cloudOnly.length > 0
    ? `<div class="space-y-1">
        <div class="text-[11px] font-medium text-slate-500 dark:text-slate-400">將從雲端新增</div>
        <div class="space-y-1">${plan.cloudOnly.map(item => `
          <div class="px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-between gap-2">
            <span class="font-medium truncate">${escapeHtml(item.stats.title)}</span>
            <span class="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">${item.stats.actCount} 幕 · ${item.stats.messageCount} 則</span>
          </div>
        `).join('')}</div>
      </div>`
    : '';

  const localOnlyHtml = plan.localOnly.length > 0
    ? `<div class="space-y-1">
        <div class="text-[11px] font-medium text-slate-500 dark:text-slate-400">將保留的本機獨有劇本</div>
        <div class="space-y-1">${plan.localOnly.map(item => `
          <div class="px-3 py-2 rounded-lg bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-between gap-2">
            <span class="font-medium truncate">${escapeHtml(item.stats.title)}</span>
            <span class="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">${item.stats.actCount} 幕 · ${item.stats.messageCount} 則</span>
          </div>
        `).join('')}</div>
      </div>`
    : '';

  const conflictsHtml = plan.conflicts.length > 0
    ? `<div class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-medium text-amber-600 dark:text-amber-400">兩邊都有但內容不同（請選擇要保留哪一版）</span>
          <div class="flex items-center gap-1.5">
            <button type="button" data-cloud-bulk-choice="cloud" class="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline">全留雲端</button>
            <span class="text-slate-400">|</span>
            <button type="button" data-cloud-bulk-choice="local" class="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline">全留本機</button>
          </div>
        </div>
        <div class="space-y-2">${plan.conflicts.map(cf => {
          const picked = resolutions[cf.id] || cf.defaultChoice;
          return `
            <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-[#1f2638] border border-slate-200 dark:border-slate-700/80 space-y-2">
              <div class="flex items-center justify-between gap-2">
                <span class="font-semibold truncate">${escapeHtml(cf.title)}</span>
                <div class="flex items-center gap-1.5 shrink-0">
                  <button type="button" data-cloud-conflict-id="${escapeHtml(cf.id)}" data-cloud-conflict-pick="cloud" class="cloud-choice-btn ${picked === 'cloud' ? 'is-selected' : ''}">留雲端</button>
                  <button type="button" data-cloud-conflict-id="${escapeHtml(cf.id)}" data-cloud-conflict-pick="local" class="cloud-choice-btn ${picked === 'local' ? 'is-selected' : ''}">留本機</button>
                </div>
              </div>
              <div class="flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                <span>雲端：${cf.cloudStats.actCount} 幕 · ${cf.cloudStats.messageCount} 則</span>
                <span>本機：${cf.localStats.actCount} 幕 · ${cf.localStats.messageCount} 則</span>
              </div>
            </div>
          `;
        }).join('')}</div>
      </div>`
    : (plan.cloudOnly.length === 0 && plan.localOnly.length === 0
        ? `<div class="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-300">雲端與本機的所有劇本內容目前完全一致。</div>`
        : '');

  wrap.innerHTML = summaryBar + cloudOnlyHtml + localOnlyHtml + conflictsHtml;
}

function switchActiveScriptAndSyncModel(scriptId, toastPrefix = '已切換劇本') {
  abortActiveGeneration();
  appState.activeScriptId = scriptId;
  resetTransientSelection();
  saveState();
  renderAll();
  const s = getActiveScript();
  showToast(`${toastPrefix}：${s.title}`, 'info');
}

// =========================================================
// EVENT BINDINGS
// =========================================================
function bindEvents() {
  const updateUiPref = (patch) => {
    Object.assign(appState.uiPrefs, patch);
    applyUiPrefs();
    saveState();
  };

  // Mobile sidebar drawer
  const sidebar = $('leftSidebar');
  const backdrop = $('sidebarBackdrop');
  const isDrawerClosed = () => sidebar.classList.contains('-translate-x-full') || sidebar.classList.contains('translate-x-full');
  const toggleDrawer = (open) => {
    const closedClass = appState.uiPrefs.sidebarSide === 'right' ? 'translate-x-full' : '-translate-x-full';
    sidebar.classList.remove('-translate-x-full', 'translate-x-full');
    if (!open) sidebar.classList.add(closedClass);
    backdrop.classList.toggle('hidden', !open);
  };
  $('btnMobileSidebar').addEventListener('click', () => toggleDrawer(isDrawerClosed()));
  $('btnCloseMobileSidebar').addEventListener('click', () => toggleDrawer(false));
  backdrop.addEventListener('click', () => toggleDrawer(false));

  // Desktop sidebar collapse & Ctrl+B shortcut
  const toggleDesktopSidebar = () => updateUiPref({ sidebarCollapsed: !appState.uiPrefs.sidebarCollapsed });
  $('btnDesktopSidebar').addEventListener('click', toggleDesktopSidebar);
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      toggleDesktopSidebar();
    }
  });

  // Desktop sidebar drag resizer
  const resizerEl = $('sidebarResizer');
  resizerEl?.addEventListener('mousedown', (startEv) => {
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
      const swLabel = $('sidebarWidthLabel');
      const swInput = $('inputSidebarWidth');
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

  // Script selector
  $('scriptSelector').addEventListener('change', (e) => {
    switchActiveScriptAndSyncModel(e.target.value, '已切換劇本');
  });

  // Font size & theme quick toggles
  $('btnFontDec').addEventListener('click', () => { appState.fontSize = Math.max(12, appState.fontSize - 1); applyThemeAndFont(); saveState(); });
  $('btnFontInc').addEventListener('click', () => { appState.fontSize = Math.min(24, appState.fontSize + 1); applyThemeAndFont(); saveState(); });
  $('btnThemeToggle').addEventListener('click', () => {
    const cur = SURFACE_PRESETS[appState.uiPrefs.surfacePreset] || SURFACE_PRESETS.midnight;
    updateUiPref({ surfacePreset: cur.isDark ? 'slate-light' : 'midnight' });
  });
  $('btnCollapseSceneBar').addEventListener('click', () => updateUiPref({ showSceneBar: false }));
  $('btnRestoreSceneBar').addEventListener('click', () => updateUiPref({ showSceneBar: true }));
  $('btnToggleSuggestions').addEventListener('click', () => updateUiPref({ showSuggestions: !appState.uiPrefs.showSuggestions }));
  $('btnToggleComposer').addEventListener('click', () => updateUiPref({ composerCollapsed: true }));
  $('btnRestoreComposer').addEventListener('click', () => updateUiPref({ composerCollapsed: false }));

  // UI Customization Modal
  $('btnUiSettings').addEventListener('click', () => { renderUiSettingsControls(); openModal('modalUiSettings'); });
  const bindPrefButtons = (selector, dataKey, prefKey) => {
    document.querySelectorAll(selector).forEach(btn => {
      btn.addEventListener('click', () => updateUiPref({ [prefKey]: btn.dataset[dataKey] }));
    });
  };
  bindPrefButtons('.surface-preset-btn', 'surfacePreset', 'surfacePreset');
  bindPrefButtons('.accent-swatch', 'accentSwatch', 'accentColor');
  bindPrefButtons('.font-family-btn', 'fontFamily', 'fontFamily');
  bindPrefButtons('.reading-width-btn', 'readingWidth', 'readingWidth');
  bindPrefButtons('.sidebar-side-btn', 'sidebarSide', 'sidebarSide');

  $('inputAccentColor').addEventListener('input', (e) => updateUiPref({ accentColor: e.target.value }));
  $('toggleCustomColors').addEventListener('change', (e) => {
    const p = SURFACE_PRESETS[appState.uiPrefs.surfacePreset] || SURFACE_PRESETS.midnight;
    const patch = { customColorsEnabled: e.target.checked };
    if (e.target.checked) {
      if (!appState.uiPrefs.customCanvasBg) patch.customCanvasBg = p.canvas;
      if (!appState.uiPrefs.customSurfaceBg) patch.customSurfaceBg = p.surface;
      if (!appState.uiPrefs.customStoryText) patch.customStoryText = p.text;
      if (!appState.uiPrefs.customDialogueColor) patch.customDialogueColor = p.dialogue;
    }
    updateUiPref(patch);
  });
  [['inputCustomCanvasBg', 'customCanvasBg'], ['inputCustomSurfaceBg', 'customSurfaceBg'], ['inputCustomStoryText', 'customStoryText'], ['inputCustomDialogueColor', 'customDialogueColor']]
    .forEach(([id, key]) => $(id).addEventListener('input', (e) => updateUiPref({ customColorsEnabled: true, [key]: e.target.value })));

  $('inputLineHeight').addEventListener('input', (e) => updateUiPref({ lineHeight: Number(e.target.value) || 1.85 }));
  $('inputSidebarWidth').addEventListener('input', (e) => updateUiPref({ sidebarWidth: Number(e.target.value) || 340 }));
  [['toggleSidebarVisible', 'sidebarCollapsed', true], ['toggleSceneBarVisible', 'showSceneBar', false], ['toggleSuggestionsVisible', 'showSuggestions', false], ['toggleComposerCollapsed', 'composerCollapsed', false]]
    .forEach(([id, key, invert]) => $(id).addEventListener('change', (e) => updateUiPref({ [key]: invert ? !e.target.checked : e.target.checked })));

  $('btnResetUiPrefs').addEventListener('click', () => {
    appState.uiPrefs = { ...DEFAULT_UI_PREFS };
    appState.fontSize = 16;
    applyUiPrefs();
    saveState();
    showToast('已還原全部外觀配色與版面設定', 'info');
  });

  // Sidebar tabs
  document.querySelectorAll('.sidebar-tab').forEach(btn => {
    btn.addEventListener('click', () => { appState.activeTab = btn.dataset.tab; renderSidebarTabs(); });
  });

  // Live Plot Setting inputs (P2-1 debounced save)
  const bindPlotField = (id, key, extraRender) => {
    $(id)?.addEventListener('input', (e) => {
      const s = getActiveScript();
      s[key] = e.target.value;
      saveStateDebounced(true);
      extraRender?.(s);
    });
  };
  bindPlotField('inputScriptTitle', 'title', renderScriptSelector);
  bindPlotField('inputGenre', 'genre');
  bindPlotField('inputCurrentScene', 'currentScene', (s) => { syncActiveActFromScript(s); renderActsBar(); refreshIcons(); });
  bindPlotField('inputSceneLayout', 'sceneLayout', (s) => { syncActiveActFromScript(s); });
  bindPlotField('inputWorldview', 'worldview');
  bindPlotField('inputStyleRules', 'styleRules');
  $('inputStorySummary').addEventListener('input', (e) => {
    const s = getActiveScript();
    const activePage = getActiveSummaryPage(s);
    updateSummaryPageContent(s, activePage.id, e.target.value);
    saveStateDebounced(true);
    updateSummaryMemoryStatus(s);
  });
  $('inputSummaryPageTitle')?.addEventListener('input', (e) => {
    const s = getActiveScript();
    const activePage = getActiveSummaryPage(s);
    const clean = e.target.value.trim().slice(0, 40);
    if (!clean) return;
    renameSummaryPage(s, activePage.id, clean);
    saveStateDebounced(true);
    const tabSpan = $('summaryTabsBar')?.querySelector(`[data-summary-page-id="${CSS.escape(activePage.id)}"] span.truncate`);
    if (tabSpan) tabSpan.textContent = clean;
    updateSummaryMemoryStatus(s);
  });
  $('summaryTabsBar')?.addEventListener('click', (e) => {
    const s = getActiveScript();
    if (e.target.closest('#btnAddSummaryPage')) {
      const created = createSummaryPage(s);
      if (!created) {
        showToast('摘要分頁已達上限（20 頁），請先刪除舊分頁', 'warn');
        return;
      }
      saveState(true);
      renderSummaryPagesSection(s);
      refreshIcons();
      $('inputStorySummary')?.focus();
      showToast(`已新增摘要分頁「${created.title}」`, 'success');
      return;
    }
    const tabBtn = e.target.closest('[data-summary-page-id]');
    if (tabBtn) {
      if (switchSummaryPage(s, tabBtn.dataset.summaryPageId)) {
        saveState(true);
        renderSummaryPagesSection(s);
        refreshIcons();
      }
    }
  });
  $('btnToggleSummaryPageEnabled')?.addEventListener('click', () => {
    const s = getActiveScript();
    const activePage = getActiveSummaryPage(s);
    const updated = toggleSummaryPageEnabled(s, activePage.id);
    if (!updated) return;
    saveState(true);
    renderSummaryPagesSection(s);
    refreshIcons();
    showToast(
      updated.enabled ? '此摘要分頁已納入 AI 長期記憶' : '此摘要分頁已封存（僅保留查閱，不送給 AI）',
      'info'
    );
  });
  $('btnDeleteSummaryPage')?.addEventListener('click', () => {
    const s = getActiveScript();
    const activePage = getActiveSummaryPage(s);
    if ((s.summaryPages || []).length <= 1) return;
    const performDelete = () => {
      const res = deleteSummaryPage(s, activePage.id);
      if (!res) return;
      saveState(true);
      renderSummaryPagesSection(s);
      refreshIcons();
      showToast(`已刪除摘要分頁「${res.deletedPage.title}」`, 'info');
    };
    if (String(activePage.content || '').trim()) {
      openConfirm('刪除摘要分頁？', `確定要刪除「${activePage.title}」的摘要內容嗎？此操作無法復原。`, performDelete);
    } else {
      performDelete();
    }
  });
  $('btnAutoSummarize').addEventListener('click', handleAutoSummarize);

  // Clues add/edit/delete & auto-update toggle
  $('toggleAutoClues')?.addEventListener('change', (e) => {
    appState.aiConfig.autoUpdateClues = e.target.checked;
    saveState(true);
    showToast(e.target.checked ? '已開啟：關鍵線索／變數將隨劇情自動更新' : '已關閉：關鍵線索／變數維持手動管理', 'info');
  });
  $('btnOrganizeClues')?.addEventListener('click', handleOrganizeClues);
  $('btnAddClue').addEventListener('click', () => {
    getActiveScript().clues.push('新線索或狀態備忘');
    saveState(true);
    renderPlotTab();
  });
  $('clueList').addEventListener('input', (e) => {
    if (e.target.classList.contains('clue-input')) {
      getActiveScript().clues[Number(e.target.dataset.clueIdx)] = e.target.value;
      saveStateDebounced(true);
    }
  });
  $('clueList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-del-clue]');
    if (btn) {
      getActiveScript().clues.splice(Number(btn.dataset.delClue), 1);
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
    $('inputRenameActId').value = act.id;
    const inp = $('inputRenameActTitle');
    inp.value = act.title;
    $('btnDeleteActInModal')?.classList.toggle('hidden', (s.acts || []).length <= 1);
    openModal('modalRenameAct');
    focusAndSelect(inp);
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
        resetTransientSelection();
        closeModal('modalRenameAct');
        saveState(true);
        renderAll();
        scrollToBottom();
        showToast(`已刪除「${res.deletedAct.title}」，目前位於「${res.activeAct.title}」`, 'info');
      }
    );
  };

  const commitRenameAct = () => {
    const renamed = renameAct(getActiveScript(), $('inputRenameActId').value, $('inputRenameActTitle').value);
    if (!renamed) {
      showToast('請輸入幕次名稱', 'warn');
      return;
    }
    saveState(true);
    renderPlotTab();
    refreshIcons();
    closeModal('modalRenameAct');
    showToast(`已重新命名為「${renamed.title}」`, 'success');
  };

  const renderNewActModelAdvice = () => {
    const box = $('newActModelAdviceBox');
    if (!box) return;
    const enabled = Boolean($('toggleSummarizeBeforeNewAct')?.checked);
    const s = getActiveScript();
    if (!enabled || !s) {
      box.classList.add('hidden');
      return;
    }
    const rawVal = $('selectNewActSummaryLimit')?.value || lastNewActSummaryLimit;
    const limitOpt = rawVal === 'all' ? 'all' : (Number(rawVal) || DEFAULT_SUMMARY_MESSAGE_LIMIT);
    const m = estimateNewActSummaryMetrics(s, limitOpt, appState.aiConfig);
    box.classList.remove('hidden');

    const badge = $('newActVolumeTierBadge');
    if (badge) {
      badge.textContent = `${m.tierLabel} · ~${m.estimatedPromptTokens.toLocaleString()} tok`;
      badge.className = `new-act-tier-badge tier-${m.tier}`;
    }

    const charsShort = m.totalChars >= 10000
      ? `${(m.totalChars / 10000).toFixed(1)}萬字`
      : `${m.totalChars.toLocaleString()}字`;
    const grid = $('newActMetricsGrid');
    if (grid) {
      grid.innerHTML = `
        <div class="new-act-metric-pill" title="本幕有效對話總則數與原始總字數（約 ~${m.totalTokens.toLocaleString()} tok）">
          <span class="new-act-metric-label">本幕累積</span>
          <span class="new-act-metric-val">${m.totalMessages} 則 · ${charsShort}</span>
        </div>
        <div class="new-act-metric-pill" title="本次濃縮涵蓋本幕 ${m.coveragePct}% 的對話（每則節錄上限 220 字）">
          <span class="new-act-metric-label">濃縮涵蓋</span>
          <span class="new-act-metric-val">${m.selectedMessages} 則 (${m.coveragePct}%)</span>
        </div>
        <div class="new-act-metric-pill" title="含既有前情提要、線索與提示詞的預估單次濃縮輸入量">
          <span class="new-act-metric-label">預估輸入</span>
          <span class="new-act-metric-val">~${m.estimatedPromptTokens.toLocaleString()} tok</span>
        </div>
      `;
    }

    const recEl = $('newActRecModels');
    if (recEl) {
      recEl.innerHTML = m.recommendedModels
        .map(name => `<span class="new-act-model-chip">${escapeHtml(name)}</span>`)
        .join('');
    }
    const reasonEl = $('newActModelReason');
    if (reasonEl) reasonEl.textContent = m.reason;

    const checkEl = $('newActCurrentModelCheck');
    if (checkEl) {
      checkEl.className = `text-[11px] font-medium new-act-check-${m.currentModelStatus}`;
      checkEl.textContent = `目前：${m.providerLabel} (${m.currentModel}) · ${m.currentModelNote}`;
    }
  };

  const syncNewActSummaryLimitState = () => {
    const enabled = Boolean($('toggleSummarizeBeforeNewAct')?.checked);
    const sel = $('selectNewActSummaryLimit');
    const row = $('newActSummaryLimitRow');
    if (sel) sel.disabled = !enabled || isCreatingNewAct;
    if (row) row.classList.toggle('opacity-50', !enabled);
    renderNewActModelAdvice();
  };

  const openNewActModal = () => {
    const s = getActiveScript();
    if (!s) return;
    ensureScriptActs(s);
    const curAct = (s.acts || []).find(a => a.id === s.activeActId);
    const nextTitle = nextDefaultActTitle(s);
    const curScene = String(s.currentScene || '').trim();
    $('inputNewActTitle').value = nextTitle;
    $('inputNewActScene').value = (!curScene || (curAct && curScene === curAct.title)) ? nextTitle : curScene;
    $('toggleSummarizeBeforeNewAct').checked = true;
    const sel = $('selectNewActSummaryLimit');
    if (sel) sel.value = lastNewActSummaryLimit;
    syncNewActSummaryLimitState();
    $('newActProgressBox')?.classList.add('hidden');
    openModal('modalNewAct');
    focusAndSelect($('inputNewActTitle'));
  };

  $('toggleSummarizeBeforeNewAct')?.addEventListener('change', syncNewActSummaryLimitState);
  $('selectNewActSummaryLimit')?.addEventListener('change', (e) => {
    lastNewActSummaryLimit = e.target.value || String(DEFAULT_SUMMARY_MESSAGE_LIMIT);
    renderNewActModelAdvice();
  });
  $('btnHintOpenNewAct')?.addEventListener('click', openNewActModal);
  $('btnDismissNewActHint')?.addEventListener('click', () => {
    const s = getActiveScript();
    if (!s) return;
    const rec = getNewActRecommendation(s, dismissedNewActHintAt);
    if (rec.key) dismissedNewActHintAt[rec.key] = rec.count;
    $('newActHintBar')?.classList.add('hidden');
  });

  $('actsTabBar')?.addEventListener('click', (e) => {
    if (e.target.closest('#btnOpenNewAct')) {
      openNewActModal();
      return;
    }
    const renameBtn = e.target.closest('[data-rename-act]');
    if (renameBtn) { openRenameActModal(renameBtn.dataset.renameAct); return; }
    const delBtn = e.target.closest('[data-delete-act]');
    if (delBtn) { promptDeleteAct(delBtn.dataset.deleteAct); return; }
    const swBtn = e.target.closest('[data-switch-act]');
    if (swBtn) {
      const s = getActiveScript();
      ensureScriptActs(s);
      const targetId = swBtn.dataset.switchAct;
      if (targetId === s.activeActId) return;
      abortActiveGeneration();
      const switched = switchAct(s, targetId);
      if (switched) {
        resetTransientSelection();
        saveState();
        renderAll();
        scrollToBottom();
        showToast(`已切換至「${switched.title}」`, 'info');
      }
    }
  });
  $('actsTabBar')?.addEventListener('dblclick', (e) => {
    const swBtn = e.target.closest('[data-switch-act]');
    if (swBtn) openRenameActModal(swBtn.dataset.switchAct);
  });
  $('btnSaveRenameAct')?.addEventListener('click', commitRenameAct);
  $('btnDeleteActInModal')?.addEventListener('click', () => promptDeleteAct($('inputRenameActId').value));
  bindEnterCommit('inputRenameActTitle', commitRenameAct);

  const setNewActModalBusy = (busy) => {
    isCreatingNewAct = busy;
    ['inputNewActTitle', 'inputNewActScene', 'toggleSummarizeBeforeNewAct', 'selectNewActSummaryLimit', 'btnConfirmNewAct'].forEach(id => {
      const el = $(id);
      if (el) el.disabled = busy;
    });
    if (!busy) syncNewActSummaryLimitState();
    document.querySelectorAll('[data-close-modal="modalNewAct"]').forEach(el => {
      el.disabled = busy;
      el.classList.toggle('opacity-50', busy);
      el.classList.toggle('pointer-events-none', busy);
    });
  };

  const commitCreateNewAct = async () => {
    if (isCreatingNewAct) return;
    const btn = $('btnConfirmNewAct');
    const title = $('inputNewActTitle').value;
    const scene = $('inputNewActScene').value;
    const shouldSummarize = Boolean($('toggleSummarizeBeforeNewAct')?.checked);
    const s = getActiveScript();
    ensureScriptActs(s);
    abortActiveGeneration();

    const validMsgs = getValidStoryMessages(s);
    if (shouldSummarize && validMsgs.length >= 2) {
      const curAct = (s.acts || []).find(a => a.id === s.activeActId) || s.acts[0];
      const progBox = $('newActProgressBox');
      const progTitle = $('newActProgressTitle');
      const progTimer = $('newActProgressTimer');
      const progHint = $('newActProgressHint');
      const prevBtnHtml = btn.innerHTML;

      setNewActModalBusy(true);
      btn.innerHTML = '<span class="ui-spinner"></span><span>AI 濃縮記憶中...</span>';
      const rawLimitVal = $('selectNewActSummaryLimit')?.value || lastNewActSummaryLimit;
      const summaryLimitOpt = rawLimitVal === 'all' ? 'all' : (Number(rawLimitVal) || DEFAULT_SUMMARY_MESSAGE_LIMIT);
      const rangeLabel = summaryLimitOpt === 'all'
        ? `本幕全部 ${validMsgs.length} 則對話`
        : `最近 ${Math.min(summaryLimitOpt, validMsgs.length)} 則對話`;
      if (progTitle) progTitle.textContent = `正在濃縮「${curAct?.title || '上一幕'}」（取${rangeLabel}）...`;
      if (progTimer) progTimer.textContent = '0s';
      if (progHint) progHint.textContent = '正在分析對話脈絡與關鍵事件，請稍候...';
      $('newActModelAdviceBox')?.classList.add('hidden');
      progBox?.classList.remove('hidden');

      let elapsed = 0;
      const timerId = setInterval(() => {
        elapsed += 1;
        if (progTimer) progTimer.textContent = `${elapsed}s`;
        if (progHint) {
          if (elapsed >= 8) progHint.textContent = '對話內容較豐富，AI 正在細部整理伏筆與核心真相，請再稍候片刻...';
          else if (elapsed >= 4) progHint.textContent = '正在提煉「永久核心事實」與「近期章節進展」兩層記憶...';
        }
      }, 1000);

      let ok = false;
      try {
        ok = await handleAutoSummarize({ pageTitle: `${curAct?.title || '上一幕'}摘要`, limit: summaryLimitOpt });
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
      progBox?.classList.add('hidden');
      if (!ok) {
        renderNewActModelAdvice();
        return;
      }
    }

    const created = createNewAct(s, { title, scene });
    if (!created) return;
    resetTransientSelection();
    saveState(true);
    renderAll();
    closeModal('modalNewAct');
    showToast(`已開啟「${created.title}」並建立獨立新上下文`, 'success');
  };

  $('btnConfirmNewAct')?.addEventListener('click', commitCreateNewAct);
  bindEnterCommit('inputNewActTitle', commitCreateNewAct);
  bindEnterCommit('inputNewActScene', commitCreateNewAct);

  // Characters actions & Drag-Drop Reorder
  $('btnSyncCharStatus')?.addEventListener('click', handleSyncCharacterStatus);
  $('btnAddCharacter').addEventListener('click', () => openCharacterModal(null));
  const charListEl = $('characterList');
  charListEl.addEventListener('click', (e) => {
    const syncOneBtn = e.target.closest('[data-sync-one-char]');
    if (syncOneBtn) {
      if (!syncOneBtn.disabled) handleSyncSingleCharacterStatus(syncOneBtn.dataset.syncOneChar, syncOneBtn);
      return;
    }
    const toggleBtn = e.target.closest('[data-toggle-char]');
    if (toggleBtn) {
      if (toggleCharacterActive(getActiveScript(), toggleBtn.dataset.toggleChar)) {
        saveState(true);
        renderCharactersTab();
      }
      return;
    }
    const editBtn = e.target.closest('[data-edit-char]');
    if (editBtn) openCharacterModal(editBtn.dataset.editChar);
  });

  const clearCharDragIndicators = () => {
    charListEl.querySelectorAll('.char-card').forEach(el => el.classList.remove('is-dragging', 'drag-over-top', 'drag-over-bottom'));
  };
  const finishCharDragReorder = (fromIdx, targetIdx, isTop) => {
    clearCharDragIndicators();
    let toIdx = isTop ? targetIdx : targetIdx + 1;
    if (fromIdx < toIdx) toIdx -= 1;
    if (reorderCharacters(getActiveScript(), fromIdx, toIdx)) {
      saveState(true);
      renderCharactersTab();
    }
  };

  let dragFromCharIdx = null;
  charListEl.addEventListener('dragstart', (e) => {
    if (e.target.closest('button, input, textarea, select, details') && !e.target.closest('.char-drag-handle')) {
      e.preventDefault();
      return;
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
    if (Number(card.dataset.charIdx) !== dragFromCharIdx) card.classList.add(isTop ? 'drag-over-top' : 'drag-over-bottom');
  });
  charListEl.addEventListener('dragleave', (e) => {
    const card = e.target.closest('.char-card[data-char-idx]');
    if (card && !card.contains(e.relatedTarget)) card.classList.remove('drag-over-top', 'drag-over-bottom');
  });
  charListEl.addEventListener('drop', (e) => {
    if (dragFromCharIdx === null) return;
    e.preventDefault();
    const card = e.target.closest('.char-card[data-char-idx]');
    const fromIdx = dragFromCharIdx;
    dragFromCharIdx = null;
    if (!card) { clearCharDragIndicators(); return; }
    const rect = card.getBoundingClientRect();
    finishCharDragReorder(fromIdx, Number(card.dataset.charIdx), e.clientY < rect.top + rect.height / 2);
  });
  charListEl.addEventListener('dragend', () => { dragFromCharIdx = null; clearCharDragIndicators(); });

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
      if (idx !== touchDragState.fromIdx) hit.classList.add(isTop ? 'drag-over-top' : 'drag-over-bottom');
    }
  }, { passive: false });
  charListEl.addEventListener('touchend', () => {
    if (!touchDragState) return;
    const { fromIdx, targetIdx, isTop } = touchDragState;
    touchDragState = null;
    finishCharDragReorder(fromIdx, targetIdx, isTop);
  });
  charListEl.addEventListener('touchcancel', () => { touchDragState = null; clearCharDragIndicators(); });

  $('toggleAutoCharStatus')?.addEventListener('change', (e) => {
    appState.aiConfig.autoUpdateCharacterStatus = e.target.checked;
    saveState(true);
    renderCharactersTab();
    showToast(e.target.checked ? '已開啟：狀態／情緒將隨劇情自動更新' : '已關閉：保留手動狀態／情緒', 'info');
  });

  $('avatarCategoryTabs')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-avatar-cat]');
    if (!btn) return;
    activeAvatarCategory = btn.dataset.avatarCat || 'all';
    renderAvatarPresetPicker();
  });
  $('editCharAvatar')?.addEventListener('click', () => {
    const panel = $('avatarPickerPanel');
    setAvatarPickerOpen(panel ? panel.classList.contains('hidden') : true);
  });
  $('btnToggleAvatarPicker')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const panel = $('avatarPickerPanel');
    setAvatarPickerOpen(panel ? panel.classList.contains('hidden') : true);
  });
  $('btnCloseAvatarPicker')?.addEventListener('click', () => {
    setAvatarPickerOpen(false);
  });
  $('modalCharacter')?.addEventListener('click', (e) => {
    const panel = $('avatarPickerPanel');
    if (!panel || panel.classList.contains('hidden')) return;
    if (e.target.closest('#avatarPickerPanel') || e.target.closest('#avatarInputWrap')) return;
    setAvatarPickerOpen(false);
  });
  $('avatarPresetGrid')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-avatar-pick]');
    if (!btn) return;
    $('editCharAvatar').value = btn.dataset.avatarPick;
    renderAvatarPresetPicker();
    setAvatarPickerOpen(false);
  });
  $('btnRandomAvatar')?.addEventListener('click', () => {
    const pool = getAvatarPool();
    if (pool.length === 0) return;
    const current = $('editCharAvatar').value.trim();
    const candidates = pool.length > 1 ? pool.filter(x => x !== current) : pool;
    $('editCharAvatar').value = candidates[Math.floor(Math.random() * candidates.length)];
    renderAvatarPresetPicker();
  });
  $('editCharAvatar')?.addEventListener('input', renderAvatarPresetPicker);

  $('btnSaveCharacter').addEventListener('click', () => {
    const name = $('editCharName').value.trim();
    if (!name) { showToast('請填寫人物姓名', 'warn'); return; }
    const s = getActiveScript();
    const id = $('editCharId').value;
    const existing = id ? s.characters.find(c => c.id === id) : null;
    const statusVal = $('editCharStatus').value.trim();
    const outfitVal = $('editCharOutfit').value.trim();
    const locationVal = ($('editCharLocation')?.value || '').trim();
    const relationshipVal = ($('editCharRelationship')?.value || '').trim();
    const payload = {
      id: id || uid('c'),
      avatar: $('editCharAvatar').value.trim() || '👤',
      name,
      role: $('editCharRole').value.trim(),
      appearance: $('editCharAppearance').value.trim(),
      physique: $('editCharPhysique').value.trim(),
      outfit: outfitVal,
      location: locationVal,
      relationship: relationshipVal,
      status: statusVal,
      traits: $('editCharTraits').value.trim(),
      motivation: $('editCharMotivation').value.trim(),
      active: $('editCharActive').checked,
      statusLocked: Boolean($('editCharStatusLocked')?.checked),
      ...(existing?.isNew ? { isNew: true } : {}),
      ...(existing?.statusUpdated && existing.status === statusVal ? { statusUpdated: true } : {}),
      ...(existing?.outfitUpdated && existing.outfit === outfitVal ? { outfitUpdated: true } : {}),
      ...(existing?.locationUpdated && (existing.location || '') === locationVal ? { locationUpdated: true } : {}),
      ...(existing?.relationshipUpdated && (existing.relationship || '') === relationshipVal ? { relationshipUpdated: true } : {})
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

  $('btnDeleteCharInModal').addEventListener('click', () => {
    const id = $('editCharId').value;
    if (!id) return;
    deleteCharacter(getActiveScript(), id);
    saveState(true);
    renderCharactersTab();
    closeModal('modalCharacter');
    showToast('已刪除該人物', 'info');
  });

  // Floating scroll-to-bottom / scroll-to-top button
  const storyStreamEl = $('storyStream');
  const btnScrollEdge = $('btnScrollEdge');
  if (storyStreamEl && btnScrollEdge) {
    storyStreamEl.addEventListener('scroll', updateScrollEdgeButton, { passive: true });
    btnScrollEdge.addEventListener('click', () => {
      storyStreamEl.scrollTo({ top: btnScrollEdge.dataset.direction === 'up' ? 0 : storyStreamEl.scrollHeight, behavior: 'smooth' });
    });
    window.addEventListener('resize', updateScrollEdgeButton);
  }

  // Active character pill mention
  $('activeCharPills').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-mention-char]');
    if (btn) {
      const input = $('userInput');
      input.value = (input.value ? `${input.value} ` : '') + btn.dataset.mentionChar;
      input.focus();
    }
  });

  // Snapshots actions
  $('btnCreateSnapshot').addEventListener('click', () => { createSnapshot(); showToast('已建立目前進度的存檔點', 'success'); });
  const commitSnapshotRename = (snapId, val) => {
    if (renameSnapshotRecord(getActiveScript(), snapId, val)) {
      editingSnapshotId = null;
      saveState();
      renderSnapshots();
      showToast('已更新分支名稱', 'success');
    }
  };
  $('snapshotList').addEventListener('click', (e) => {
    const renameBtn = e.target.closest('[data-rename-snap]');
    if (renameBtn) {
      editingSnapshotId = renameBtn.dataset.renameSnap;
      renderSnapshots();
      const inp = $('renameSnapInput');
      if (inp) { inp.focus(); inp.select(); }
      return;
    }
    if (e.target.closest('[data-cancel-rename-snap]')) { editingSnapshotId = null; renderSnapshots(); return; }
    const saveRename = e.target.closest('[data-save-rename-snap]');
    if (saveRename) { const inp = $('renameSnapInput'); if (inp) commitSnapshotRename(saveRename.dataset.saveRenameSnap, inp.value); return; }
    const compareBtn = e.target.closest('[data-compare-snap]');
    if (compareBtn) {
      const id = compareBtn.dataset.compareSnap;
      comparingSnapshotId = comparingSnapshotId === id ? null : id;
      renderSnapshots();
      return;
    }
    const restoreBtn = e.target.closest('[data-restore-snap]');
    if (restoreBtn) { restoreSnapshot(restoreBtn.dataset.restoreSnap); closeModal('modalScriptManager'); return; }
    const delBtn = e.target.closest('[data-del-snap]');
    if (delBtn) {
      const id = delBtn.dataset.delSnap;
      const s = getActiveScript();
      s.snapshots = s.snapshots.filter(x => x.id !== id);
      if (comparingSnapshotId === id) comparingSnapshotId = null;
      if (editingSnapshotId === id) editingSnapshotId = null;
      saveState();
      renderSnapshots();
      showToast('已刪除該存檔點', 'info');
    }
  });
  $('snapshotList').addEventListener('keydown', (e) => {
    if (e.target?.id !== 'renameSnapInput') return;
    if (e.key === 'Enter' && !e.isComposing && editingSnapshotId) {
      e.preventDefault();
      commitSnapshotRename(editingSnapshotId, e.target.value);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      editingSnapshotId = null;
      renderSnapshots();
    }
  });

  // Message Stream Delegated Actions
  $('messagesContainer').addEventListener('click', (e) => {
    const editBtn = e.target.closest('[data-edit-msg]');
    if (editBtn) { runtime.editingMessageId = editBtn.dataset.editMsg; renderMessages(); return; }
    if (e.target.closest('[data-cancel-edit]')) { runtime.editingMessageId = null; renderMessages(); return; }
    const saveBtn = e.target.closest('[data-save-edit]');
    if (saveBtn) {
      const msg = getActiveScript().messages.find(m => m.id === saveBtn.dataset.saveEdit);
      const ta = $('editMsgContent');
      if (msg && ta) {
        msg.content = ta.value;
        runtime.editingMessageId = null;
        saveState();
        renderMessages();
        showToast('已更新劇情內容', 'success');
      }
      return;
    }
    const saveAndRunBtn = e.target.closest('[data-save-and-run]');
    if (saveAndRunBtn) {
      const ta = $('editMsgContent');
      if (ta) saveEditedMessageAndGenerate(saveAndRunBtn.dataset.saveAndRun, ta.value);
      return;
    }
    const rewindBtn = e.target.closest('[data-rewind-msg]');
    if (rewindBtn) { rewindToMessage(rewindBtn.dataset.rewindMsg); return; }
    const regenBtn = e.target.closest('[data-regen-msg]');
    if (regenBtn) { regenerateMessage(regenBtn.dataset.regenMsg); return; }
    const copyBtn = e.target.closest('[data-copy-msg]');
    if (copyBtn) {
      const msg = getActiveScript().messages.find(m => m.id === copyBtn.dataset.copyMsg);
      if (msg) copyTextToClipboard(msg.errorDetail ? `${msg.content}\n\n---\n${msg.errorDetail}` : msg.content);
      return;
    }
    const clueBtn = e.target.closest('[data-clue-from-msg]');
    if (clueBtn) {
      const s = getActiveScript();
      const msg = s.messages.find(m => m.id === clueBtn.dataset.clueFromMsg);
      const selected = (window.getSelection ? window.getSelection().toString() : '').trim().replace(/\s+/g, ' ');
      if (selected.length >= 2 && selected.length <= 200) {
        if (!s.clues.includes(selected)) { s.clues.push(selected); saveState(true); renderPlotTab(); }
        showToast(`已收錄線索：${selected.slice(0, 24)}${selected.length > 24 ? '…' : ''}`, 'success');
      } else if (msg) {
        openQuickClueModal(String(msg.content || '').split(/[。\n！？!?]/)[0].replace(/\s+/g, ' ').trim().slice(0, 60));
      }
      return;
    }
    const delBtn = e.target.closest('[data-del-msg]');
    if (delBtn) deleteMessage(delBtn.dataset.delMsg);
  });

  // Quick suggestions & Composer controls
  $('suggestionsContainer').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-use-suggestion]');
    if (btn) handleSendMessage(btn.dataset.useSuggestion, appState.inputMode);
  });
  document.querySelectorAll('.input-mode-btn').forEach(btn => {
    btn.addEventListener('click', () => { appState.inputMode = btn.dataset.mode; renderInputModeButtons(); });
  });
  document.querySelectorAll('[data-refresh-suggestions]').forEach(btn => {
    btn.addEventListener('click', () => handleRefreshSuggestions(btn.dataset.refreshSuggestions));
  });

  const userInputEl = $('userInput');
  userInputEl.addEventListener('input', () => {
    userInputEl.style.height = '40px';
    userInputEl.style.height = `${Math.min(112, Math.max(40, userInputEl.scrollHeight))}px`;
  });
  $('btnSend').addEventListener('click', () => {
    if (runtime.isGenerating && runtime.activeAbortController) { runtime.activeAbortController.abort(); return; }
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
  $('btnUndoTurn').addEventListener('click', undoLastTurn);
  $('btnAutoContinue').addEventListener('click', () => handleSendMessage('（請繼續自然推進下一段劇情與角色互動）', 'director'));

  // Quick AI Model Switcher Popover (#6) & Cross-Act Full-Text Search (#7)
  const closeAiQuickSwitcher = () => {
    const pop = $('aiQuickSwitcherPopover');
    if (pop) pop.classList.add('hidden');
  };

  const getBaseUrlLabel = (baseUrl) => {
    const u = String(baseUrl || '').toLowerCase();
    if (u.includes('api.groq.com')) return 'Groq';
    if (u.includes('openrouter.ai')) return 'OpenRouter';
    if (u.includes('deepseek.com')) return 'DeepSeek';
    if (u.includes('api.meta.ai')) return 'Meta';
    if (u.includes('api.openai.com')) return 'OpenAI';
    try { return new URL(baseUrl).hostname.replace(/^www\./, ''); } catch { return '自訂端點'; }
  };

  const renderAiQuickSwitcher = () => {
    const listEl = $('aiQuickSwitcherList');
    if (!listEl) return;
    const cfg = appState.aiConfig;
    const keys = (cfg.apiKeys && typeof cfg.apiKeys === 'object') ? cfg.apiKeys : {};
    const urlKeys = normalizeBaseUrlMap(cfg.apiKeysByBaseUrl);
    const modelsByP = { ...PROVIDER_DEFAULT_MODELS, ...(cfg.modelsByProvider || {}) };
    const modelsByUrl = normalizeBaseUrlMap(cfg.modelsByBaseUrl);
    const curBaseKey = normalizeBaseUrlKey(cfg.baseUrl);
    const items = [];

    ['gemini', 'claude', 'xai'].forEach(p => {
      const k = String(keys[p] || (cfg.provider === p ? cfg.apiKey : '') || '').trim();
      if (!k) return;
      const meta = PROVIDER_META[p] || { label: p, dot: 'bg-indigo-500' };
      const model = (cfg.provider === p && cfg.model) ? cfg.model : (modelsByP[p] || defaultModelForProvider(p));
      items.push({
        provider: p,
        baseUrl: '',
        model,
        label: meta.label,
        dot: meta.dot,
        active: cfg.provider === p
      });
    });

    const openaiUrls = new Set(Object.keys(urlKeys).filter(u => String(urlKeys[u] || '').trim()));
    if (cfg.provider === 'openai' && cfg.apiKey && curBaseKey) openaiUrls.add(curBaseKey);
    openaiUrls.forEach(u => {
      const model = (cfg.provider === 'openai' && curBaseKey === u && cfg.model)
        ? cfg.model
        : (modelsByUrl[u] || defaultModelForBaseUrl(u));
      items.push({
        provider: 'openai',
        baseUrl: u,
        model,
        label: getBaseUrlLabel(u),
        dot: 'bg-emerald-500',
        active: cfg.provider === 'openai' && curBaseKey === u
      });
    });

    items.push({
      provider: 'mock',
      baseUrl: '',
      model: '離線模擬模式',
      label: '模擬展示 (Mock)',
      dot: 'bg-slate-400',
      active: cfg.provider === 'mock'
    });

    listEl.innerHTML = items.map((item, idx) => `
      <button type="button" data-quick-switch-idx="${idx}" class="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left transition ${item.active ? 'bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 font-semibold' : 'hover:bg-slate-100 dark:hover:bg-slate-800/80 text-slate-700 dark:text-slate-200'}">
        <span class="flex items-center gap-2 min-w-0">
          <span class="w-2 h-2 rounded-full ${item.dot} shrink-0"></span>
          <span class="min-w-0">
            <span class="block text-xs truncate">${escapeHtml(item.label)}</span>
            <span class="block text-[10px] font-mono text-slate-400 truncate">${escapeHtml(item.model)}</span>
          </span>
        </span>
        ${item.active ? '<i data-lucide="check" class="w-3.5 h-3.5 text-indigo-500 shrink-0"></i>' : ''}
      </button>
    `).join('');

    listEl._quickItems = items;
    refreshIcons();
  };

  $('btnAiSettings').addEventListener('click', (e) => {
    e.stopPropagation();
    const pop = $('aiQuickSwitcherPopover');
    if (!pop) { openAiSettingsModal(); return; }
    const willOpen = pop.classList.contains('hidden');
    if (willOpen) {
      renderAiQuickSwitcher();
      pop.classList.remove('hidden');
    } else {
      pop.classList.add('hidden');
    }
  });

  $('aiQuickSwitcherList')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-quick-switch-idx]');
    if (!btn) return;
    const items = $('aiQuickSwitcherList')?._quickItems || [];
    const item = items[Number(btn.dataset.quickSwitchIdx)];
    if (!item) return;
    const cfg = appState.aiConfig;
    const keys = (cfg.apiKeys && typeof cfg.apiKeys === 'object') ? cfg.apiKeys : {};
    const urlKeys = normalizeBaseUrlMap(cfg.apiKeysByBaseUrl);
    cfg.provider = item.provider;
    if (item.provider === 'mock') {
      cfg.apiKey = '';
    } else if (item.provider === 'openai') {
      cfg.baseUrl = item.baseUrl;
      cfg.apiKey = urlKeys[item.baseUrl] || '';
      cfg.model = item.model;
    } else {
      cfg.apiKey = keys[item.provider] || '';
      cfg.model = item.model;
    }
    saveState();
    renderAiStatusPill();
    closeAiQuickSwitcher();
    showToast(`已切換模型：${item.label}${item.provider !== 'mock' ? ` (${item.model})` : ''}`, 'success');
  });

  $('btnOpenFullAiSettings')?.addEventListener('click', () => {
    closeAiQuickSwitcher();
    openAiSettingsModal();
  });

  document.addEventListener('click', (e) => {
    const pop = $('aiQuickSwitcherPopover');
    if (!pop || pop.classList.contains('hidden')) return;
    if (!pop.contains(e.target) && !e.target.closest('#btnAiSettings')) {
      pop.classList.add('hidden');
    }
  });

  // Cross-Act Full-Text Search (#7)
  const renderCrossActSearchResults = (query) => {
    const container = $('crossActSearchResults');
    const countEl = $('crossActSearchCount');
    if (!container) return;
    const q = String(query || '').trim();
    if (!q) {
      if (countEl) countEl.textContent = '';
      container.innerHTML = '<div class="text-center py-8 text-slate-400">輸入關鍵字，即時搜尋此劇本所有幕次的對話與劇情紀錄（快捷鍵 Ctrl+K）</div>';
      return;
    }
    const results = searchMessagesAcrossActs(getActiveScript(), q, 60);
    if (countEl) countEl.textContent = `${results.length} 筆`;
    if (results.length === 0) {
      container.innerHTML = `<div class="text-center py-8 text-slate-400">在所有幕次中都找不到「${escapeHtml(q)}」</div>`;
      return;
    }
    const escapedQ = escapeHtml(q);
    const re = new RegExp(escapedQ.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    container.innerHTML = results.map(r => {
      const roleLabel = r.role === 'ai' ? 'AI 敘事' : '玩家輸入';
      const highlighted = escapeHtml(r.excerpt).replace(re, m => `<mark class="bg-amber-200 dark:bg-amber-500/40 text-inherit rounded px-0.5">${m}</mark>`);
      return `
        <button type="button" data-search-jump-act="${escapeHtml(r.actId)}" data-search-jump-msg="${escapeHtml(r.msgId)}" class="w-full text-left p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-700/80 hover:border-indigo-400 dark:hover:border-indigo-500/60 hover:bg-indigo-50/40 dark:hover:bg-indigo-500/10 transition space-y-1">
          <div class="flex items-center justify-between gap-2 text-[10px]">
            <span class="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-medium">${escapeHtml(r.actTitle)}</span>
            <span class="text-slate-400">${roleLabel} · #${r.msgIndex + 1}${r.timestamp ? ` · ${escapeHtml(r.timestamp)}` : ''}</span>
          </div>
          <div class="text-xs text-slate-700 dark:text-slate-200 leading-relaxed break-words">${highlighted}</div>
        </button>
      `;
    }).join('');
  };

  const openCrossActSearchModal = () => {
    openModal('modalCrossActSearch');
    const input = $('inputCrossActSearch');
    if (input) {
      renderCrossActSearchResults(input.value);
      setTimeout(() => { input.focus(); input.select(); }, 30);
    }
  };

  $('btnCrossActSearch')?.addEventListener('click', openCrossActSearchModal);
  $('inputCrossActSearch')?.addEventListener('input', (e) => renderCrossActSearchResults(e.target.value));
  $('crossActSearchResults')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-search-jump-msg]');
    if (!btn) return;
    const targetActId = btn.dataset.searchJumpAct;
    const targetMsgId = btn.dataset.searchJumpMsg;
    const s = getActiveScript();
    ensureScriptActs(s);
    if (targetActId && s.activeActId !== targetActId) {
      switchAct(s, targetActId);
      saveState(true);
      renderAll();
    }
    closeModal('modalCrossActSearch');
    requestAnimationFrame(() => {
      const targetEl = $('messagesContainer')?.querySelector(`[data-msg-id="${CSS.escape(targetMsgId)}"]`);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        targetEl.classList.remove('search-jump-highlight');
        void targetEl.offsetWidth;
        targetEl.classList.add('search-jump-highlight');
        setTimeout(() => targetEl.classList.remove('search-jump-highlight'), 2400);
      }
    });
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openCrossActSearchModal();
    }
  });
  document.querySelectorAll('.provider-btn').forEach(btn => {
    btn.addEventListener('click', () => selectProviderInModal(btn.dataset.provider));
  });
  ['geminiQuickModels', 'openaiQuickModels', 'groqQuickModels', 'claudeQuickModels', 'xaiQuickModels'].forEach(wrapId => {
    $(wrapId)?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pick-model]');
      if (!btn) return;
      if (btn.dataset.pickUrl && tempSelectedProvider === 'openai') {
        $('inputApiBaseUrl').value = btn.dataset.pickUrl;
        switchOpenaiBaseUrlInModal(btn.dataset.pickUrl, btn.dataset.pickModel, true);
      } else {
        $('inputApiModel').value = btn.dataset.pickModel;
        if (tempSelectedProvider === 'openai') {
          tempModelsByBaseUrl[tempOpenaiBaseUrl] = btn.dataset.pickModel;
          syncOpenaiEndpointUi();
        }
      }
    });
  });
  $('btnDiscoverGroqModels')?.addEventListener('click', async () => {
    const key = $('inputApiKey').value.trim();
    const baseUrl = ($('inputApiBaseUrl').value.trim() || 'https://api.groq.com/openai/v1').replace(/\/+$/, '');
    if (!key) {
      showToast('請先貼上 Groq API Key 再查詢可用模型', 'warn');
      return;
    }
    const btn = $('btnDiscoverGroqModels');
    const prevHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span>查詢中...</span>';
    try {
      const models = await discoverGroqModels(key, baseUrl, null, { forceRefresh: true, throwOnError: true });
      if (models.length > 0) {
        renderGroqQuickModelPills(models);
        showToast(`已從 Groq 查詢到 ${models.length} 個高能力可用模型（已過濾低階與非對話模型）`, 'success');
      } else {
        renderGroqQuickModelPills(GROQ_CURATED_FALLBACKS);
        showToast('未查到符合 ≥ Gemini 3.5 標準的對話模型，已保留預設推薦清單', 'warn');
      }
    } catch (err) {
      showToast(err.message || '查詢 Groq 可用模型失敗', 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = prevHtml;
      refreshIcons();
    }
  });
  $('openaiPresetsWrap').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-preset-url]');
    if (!btn) return;
    $('inputApiBaseUrl').value = btn.dataset.presetUrl;
    switchOpenaiBaseUrlInModal(btn.dataset.presetUrl, btn.dataset.presetModel, true);
    refreshGuidePopoverIfOpen();
    showToast(`已套用預設：${btn.dataset.presetName || btn.textContent.trim()}`, 'info');
  });
  const baseUrlInputEl = $('inputApiBaseUrl');
  baseUrlInputEl.addEventListener('focus', () => {
    if (tempSelectedProvider === 'openai' && tempOpenaiBaseUrl) {
      tempApiKeysByBaseUrl[tempOpenaiBaseUrl] = $('inputApiKey').value.trim();
      const curModel = $('inputApiModel').value.trim();
      if (curModel) tempModelsByBaseUrl[tempOpenaiBaseUrl] = curModel;
    }
  });
  baseUrlInputEl.addEventListener('input', (e) => {
    if (tempSelectedProvider === 'openai' && normalizeBaseUrlKey(e.target.value) !== tempOpenaiBaseUrl) {
      switchOpenaiBaseUrlInModal(e.target.value, null, false);
    }
    refreshGuidePopoverIfOpen();
  });

  // Model Selection Guide Floating Popover
  const btnModelGuide = $('btnModelGuideTip');
  const modelGuidePop = $('modelGuidePopover');
  btnModelGuide.addEventListener('mouseenter', () => openModelGuidePopover(false));
  btnModelGuide.addEventListener('mouseleave', scheduleCloseModelGuidePopover);
  btnModelGuide.addEventListener('click', () => {
    if (!modelGuidePop.classList.contains('hidden') && modelGuidePinned) closeModelGuidePopover();
    else openModelGuidePopover(true);
  });
  modelGuidePop.addEventListener('mouseenter', () => { if (modelGuideHideTimer) { clearTimeout(modelGuideHideTimer); modelGuideHideTimer = null; } });
  modelGuidePop.addEventListener('mouseleave', scheduleCloseModelGuidePopover);
  modelGuidePop.addEventListener('click', (e) => {
    const pickBtn = e.target.closest('[data-pick-model]');
    if (!pickBtn) return;
    if (pickBtn.dataset.pickUrl && tempSelectedProvider === 'openai') {
      $('inputApiBaseUrl').value = pickBtn.dataset.pickUrl;
      switchOpenaiBaseUrlInModal(pickBtn.dataset.pickUrl, pickBtn.dataset.pickModel, true);
    } else {
      $('inputApiModel').value = pickBtn.dataset.pickModel;
      if (tempSelectedProvider === 'openai') tempModelsByBaseUrl[tempOpenaiBaseUrl] = pickBtn.dataset.pickModel;
      else if (tempSelectedProvider !== 'mock') tempModelsByProvider[tempSelectedProvider] = pickBtn.dataset.pickModel;
    }
    closeModelGuidePopover();
    showToast(`已填入推薦模型：${pickBtn.dataset.pickModel}`, 'success');
  });
  $('btnCloseModelGuide').addEventListener('click', closeModelGuidePopover);
  document.addEventListener('click', (e) => {
    if (!modelGuidePop.classList.contains('hidden') && !modelGuidePop.contains(e.target) && !btnModelGuide.contains(e.target)) {
      closeModelGuidePopover();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modelGuidePop.classList.contains('hidden')) closeModelGuidePopover();
  });
  window.addEventListener('resize', positionModelGuidePopover);
  document.querySelector('#modalAiSettings .overflow-y-auto')?.addEventListener('scroll', positionModelGuidePopover);

  $('inputTemperature').addEventListener('input', (e) => { $('tempValLabel').textContent = e.target.value; });
  $('btnTogglePromptPreview').addEventListener('click', () => {
    const box = $('promptPreviewBox');
    box.textContent = buildSystemPrompt(getActiveScript());
    box.classList.toggle('hidden');
  });
  $('inputApiKey')?.addEventListener('input', (e) => {
    const val = String(e.target.value || '').trim();
    if (tempSelectedProvider === 'openai') {
      if (val) tempApiKeysByBaseUrl[tempOpenaiBaseUrl] = val;
      else delete tempApiKeysByBaseUrl[tempOpenaiBaseUrl];
    } else if (tempSelectedProvider !== 'mock') {
      tempApiKeys[tempSelectedProvider] = val;
    }
    renderApiKeyStatusBadge();
  });
  $('btnToggleApiKeyVisible')?.addEventListener('click', () => {
    const inp = $('inputApiKey');
    const btn = $('btnToggleApiKeyVisible');
    if (!inp || !btn) return;
    const nextVisible = inp.type === 'password';
    inp.type = nextVisible ? 'text' : 'password';
    btn.textContent = nextVisible ? '隱藏' : '顯示';
  });
  $('btnClearApiKey').addEventListener('click', () => {
    $('inputApiKey').value = '';
    if (tempSelectedProvider === 'openai') {
      delete tempApiKeysByBaseUrl[tempOpenaiBaseUrl];
      if (appState.aiConfig.apiKeysByBaseUrl) delete appState.aiConfig.apiKeysByBaseUrl[tempOpenaiBaseUrl];
      if (isGroqBaseUrl(tempOpenaiBaseUrl)) {
        resetGroqModelCache();
        renderGroqQuickModelPills(GROQ_CURATED_FALLBACKS);
      }
    } else if (tempSelectedProvider !== 'mock') {
      tempApiKeys[tempSelectedProvider] = '';
      if (appState.aiConfig.apiKeys) appState.aiConfig.apiKeys[tempSelectedProvider] = '';
    }
    appState.aiConfig.apiKey = resolveApiKeyForConfig(appState.aiConfig, { allowDirectFallback: false });
    renderApiKeyStatusBadge();
    saveState();
    renderAiStatusPill();
    showToast('已清除目前站點的 API Key', 'info');
  });
  $('btnSaveAiSettings').addEventListener('click', () => {
    const baseUrlRaw = $('inputApiBaseUrl').value.trim();
    const finalBaseUrl = (baseUrlRaw || 'https://api.openai.com/v1').replace(/\/+$/, '');
    if (tempSelectedProvider === 'openai' && baseUrlRaw && !baseUrlRaw.startsWith('https://')) {
      showToast('API Base URL 必須以 https:// 開頭', 'error');
      return;
    }
    const enteredKey = $('inputApiKey').value.trim();
    const enteredModel = $('inputApiModel').value.trim();
    const finalBaseKey = normalizeBaseUrlKey(finalBaseUrl);
    if (tempSelectedProvider === 'openai') {
      if (enteredKey) tempApiKeysByBaseUrl[finalBaseKey] = enteredKey;
      else delete tempApiKeysByBaseUrl[finalBaseKey];
      tempModelsByBaseUrl[finalBaseKey] = enteredModel || defaultModelForBaseUrl(finalBaseKey);
      tempApiKeys.openai = '';
      tempModelsByProvider.openai = tempModelsByBaseUrl[finalBaseKey];
    } else if (tempSelectedProvider !== 'mock') {
      tempApiKeys[tempSelectedProvider] = enteredKey;
      tempModelsByProvider[tempSelectedProvider] = enteredModel || defaultModelForProvider(tempSelectedProvider);
    }
    tempApiKeysByBaseUrl = normalizeBaseUrlMap(tempApiKeysByBaseUrl);
    tempModelsByBaseUrl = normalizeBaseUrlMap(tempModelsByBaseUrl);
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
      persistApiKey: $('togglePersistApiKey').checked,
      model: activeModel,
      modelsByProvider: { ...tempModelsByProvider },
      modelsByBaseUrl: { ...tempModelsByBaseUrl },
      temperature: Number($('inputTemperature').value) || 0.8,
      thinkingLevel: $('inputThinkingLevel').value || 'low',
      memoryWindow: Math.min(60, Math.max(6, Number($('inputMemoryWindow').value) || 20)),
      replyLength: $('inputReplyLength').value || 'standard',
      showThinking: $('toggleShowThinking').checked,
      autoFallback: $('toggleAutoFallback').checked,
      autoUpdateCharacterStatus: $('toggleAutoCharStatusInAi').checked,
      autoUpdateClues: $('toggleAutoCluesInAi').checked
    };
    saveState();
    renderAiStatusPill();
    renderPlotTab();
    renderCharactersTab();
    renderMessages();
    closeModal('modalAiSettings');
    showToast('AI 模型與金鑰設定已更新', 'success');
  });

  // Script Manager modal
  $('btnScriptManager').addEventListener('click', () => { renderScriptManagerList(); renderSnapshots(); openModal('modalScriptManager'); });
  $('btnNewBlankScript').addEventListener('click', () => {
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
      characters: [{ id: uid('c'), avatar: '🌟', name: '主角', role: '故事視角', status: '剛抵達現場', traits: '冷靜、充滿好奇心', motivation: '揭開事件背後的真相', active: true }],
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

  $('btnDuplicateScript').addEventListener('click', () => {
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

  $('btnExportScript').addEventListener('click', () => {
    const s = getActiveScript();
    syncActiveActFromScript(s);
    downloadTextFile(`${s.title.replace(/[\\/:*?"<>|]/g, '_')}.json`, JSON.stringify(s, null, 2), 'application/json');
    showToast('已匯出劇本 JSON 檔案', 'success');
  });

  $('btnExportMarkdown').addEventListener('click', () => {
    exportScriptAsMarkdown(getActiveScript(), Boolean($('toggleExportIncludeThinking')?.checked));
    showToast('已匯出可閱讀小說 .md 檔案', 'success');
  });

  $('btnBackupAllScripts').addEventListener('click', () => {
    appState.scripts.forEach(s => syncActiveActFromScript(s));
    const payload = { type: 'script-simulator-backup', version: 1, exportedAt: new Date().toISOString(), scripts: appState.scripts };
    downloadTextFile(`script-simulator-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(payload, null, 2), 'application/json');
    showToast(`已打包備份全部 ${appState.scripts.length} 個劇本（不含 API Key）`, 'success');
  });

  $('inputImportScript').addEventListener('change', (e) => {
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
        const isBackup = parsed && typeof parsed === 'object' && parsed.type === 'script-simulator-backup' && Array.isArray(parsed.scripts);
        const importedList = isBackup
          ? parsed.scripts.slice(0, 50).map(s => sanitizeImportedScript(s))
          : [sanitizeImportedScript(parsed)];
        if (importedList.length === 0) throw new Error('備份檔中沒有可匯入的劇本');
        abortActiveGeneration();
        appState.scripts.unshift(...importedList);
        appState.activeScriptId = importedList[0].id;
            saveState();
        renderAll();
        renderScriptManagerList();
        closeModal('modalScriptManager');
        showToast(isBackup ? `已還原 ${importedList.length} 個劇本` : `已匯入劇本：${importedList[0].title}`, 'success');
      } catch (err) {
        showToast(`匯入失敗：${err.message}`, 'error');
      }
      e.target.value = '';
    };
    reader.readAsText(file);
  });

  // Cloud Sync (GitHub Secret Gist)
  const syncCloudInputsToState = () => {
    const token = ($('inputCloudToken')?.value || '').trim();
    const persist = Boolean($('togglePersistCloudToken')?.checked);
    const gistId = ($('inputCloudGistId')?.value || '').trim().slice(0, 80);
    if (!appState.cloudSync || typeof appState.cloudSync !== 'object') {
      appState.cloudSync = { gistId: '', lastSyncedAt: '', persistToken: false };
    }
    appState.cloudSync.gistId = gistId;
    setCloudSyncToken(token, persist);
    saveState();
    return { token, gistId };
  };
  ['inputCloudToken', 'togglePersistCloudToken', 'inputCloudGistId'].forEach(id => $(id)?.addEventListener('change', syncCloudInputsToState));
  $('btnClearCloudToken')?.addEventListener('click', () => {
    const tokenEl = $('inputCloudToken');
    if (tokenEl) tokenEl.value = '';
    clearCloudSyncToken();
    saveState();
    showToast('已清除 GitHub Token', 'info');
  });

  const setCloudButtonsBusy = (busy) => {
    ['btnCloudPush', 'btnCloudPull'].forEach(id => { const b = $(id); if (b) b.disabled = busy; });
  };
  $('btnCloudPush')?.addEventListener('click', async () => {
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
  $('btnCloudPull')?.addEventListener('click', async () => {
    const { token, gistId } = syncCloudInputsToState();
    setCloudButtonsBusy(true);
    try {
      const pulled = await pullFromGist({ token, gistId });
      const plan = planCloudMerge(appState.scripts, pulled.scripts);
      const resolutions = {};
      plan.conflicts.forEach(cf => { resolutions[cf.id] = cf.defaultChoice; });
      pendingCloudPull = { pulled, plan, mode: 'merge', resolutions };
      renderCloudPullModal();
      openModal('modalCloudPull');
    } catch (err) {
      showToast(err.message || '從雲端拉回失敗', 'error');
    } finally {
      setCloudButtonsBusy(false);
    }
  });

  $('modalCloudPull')?.addEventListener('click', (e) => {
    if (!pendingCloudPull) return;
    const modeBtn = e.target.closest('[data-cloud-pull-mode]');
    if (modeBtn) {
      pendingCloudPull.mode = modeBtn.dataset.cloudPullMode === 'overwrite' ? 'overwrite' : 'merge';
      renderCloudPullModal();
      return;
    }
    const bulkBtn = e.target.closest('[data-cloud-bulk-choice]');
    if (bulkBtn) {
      const pick = bulkBtn.dataset.cloudBulkChoice === 'local' ? 'local' : 'cloud';
      pendingCloudPull.plan.conflicts.forEach(cf => { pendingCloudPull.resolutions[cf.id] = pick; });
      renderCloudPullModal();
      return;
    }
    const pickBtn = e.target.closest('[data-cloud-conflict-id]');
    if (pickBtn) {
      const cid = pickBtn.dataset.cloudConflictId;
      const pick = pickBtn.dataset.cloudConflictPick === 'local' ? 'local' : 'cloud';
      pendingCloudPull.resolutions[cid] = pick;
      renderCloudPullModal();
    }
  });

  $('btnConfirmCloudPull')?.addEventListener('click', () => {
    if (!pendingCloudPull) return;
    const { pulled, mode, resolutions } = pendingCloudPull;
    abortActiveGeneration();
    let toastMsg = '';
    if (mode === 'overwrite') {
      appState.scripts = pulled.scripts;
      appState.activeScriptId = pulled.activeScriptId;
      toastMsg = `已以雲端備份覆蓋，還原 ${pulled.scripts.length} 部劇本`;
    } else {
      const result = applyCloudMerge(appState.scripts, pulled.scripts, resolutions, {
        activeScriptId: appState.activeScriptId,
        cloudActiveScriptId: pulled.activeScriptId
      });
      appState.scripts = result.scripts;
      appState.activeScriptId = result.activeScriptId;
      const parts = [];
      if (result.summary.addedCount > 0) parts.push(`新增 ${result.summary.addedCount} 部`);
      if (result.summary.keptLocalOnlyCount > 0) parts.push(`保留本機 ${result.summary.keptLocalOnlyCount} 部`);
      if (result.summary.cloudWonCount > 0) parts.push(`更新 ${result.summary.cloudWonCount} 部`);
      toastMsg = parts.length > 0 ? `雲端合併完成（${parts.join('、')}）` : '雲端與本機內容已同步一致';
    }
    appState.cloudSync.gistId = pulled.gistId;
    appState.cloudSync.lastSyncedAt = pulled.updatedAt || new Date().toISOString();
    pendingCloudPull = null;
    clearStorageLoadError();
    renderStorageErrorBanner();
    saveState();
    renderAll();
    renderScriptManagerList();
    closeModal('modalCloudPull');
    showToast(toastMsg, 'success');
  });

  const commitQuickClue = () => {
    const text = ($('inputQuickClueText')?.value || '').trim();
    if (!text) { showToast('請輸入線索內容', 'warn'); return; }
    const s = getActiveScript();
    if (!s.clues.includes(text)) {
      s.clues.push(text.slice(0, 300));
      saveState(true);
      renderPlotTab();
    }
    closeModal('modalQuickClue');
    showToast('已加入關鍵線索', 'success');
  };
  $('btnSaveQuickClue').addEventListener('click', commitQuickClue);
  bindEnterCommit('inputQuickClueText', commitQuickClue);

  $('scriptManagerList').addEventListener('click', (e) => {
    const sw = e.target.closest('[data-switch-script]');
    if (sw) {
      closeModal('modalScriptManager');
      switchActiveScriptAndSyncModel(sw.dataset.switchScript, '已切換至');
      return;
    }
    const del = e.target.closest('[data-delete-script]');
    if (del) {
      const target = appState.scripts.find(x => x.id === del.dataset.deleteScript);
      if (!target || appState.scripts.length <= 1) return;
      openConfirm('刪除劇本？', `確定要刪除劇本「${target.title}」嗎？此操作無法復原。`, () => {
        appState.scripts = appState.scripts.filter(x => x.id !== target.id);
        if (appState.activeScriptId === target.id) appState.activeScriptId = appState.scripts[0].id;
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
    const el = $(id);
    el?.addEventListener('click', (e) => { if (e.target === el) closeModal(id); });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if ($('modalConfirm') && !$('modalConfirm').classList.contains('hidden')) { closeConfirm(); return; }
    if ($('modelGuidePopover') && !$('modelGuidePopover').classList.contains('hidden')) return;
    for (let i = closableModals.length - 1; i >= 0; i--) {
      const el = $(closableModals[i]);
      if (el && !el.classList.contains('hidden')) { closeModal(closableModals[i]); break; }
    }
  });

  // Confirm dialog buttons
  $('btnConfirmCancel').addEventListener('click', closeConfirm);
  $('btnConfirmOk').addEventListener('click', () => {
    const cb = runtime.confirmCallback;
    closeConfirm();
    cb?.();
  });
}

// =========================================================
// BOOTSTRAP
// =========================================================
function syncViewportHeight() {
  const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  if (h && h > 0) document.documentElement.style.setProperty('--app-height', `${Math.round(h)}px`);
}

window.addEventListener('resize', syncViewportHeight);
window.addEventListener('orientationchange', () => setTimeout(syncViewportHeight, 120));
window.visualViewport?.addEventListener('resize', syncViewportHeight);

function renderStorageErrorBanner() {
  const banner = $('storageErrorBanner');
  if (!banner) return;
  const err = getStorageLoadError();
  if (!err) {
    banner.classList.add('hidden');
    return;
  }
  const msgEl = $('storageErrorMsg');
  if (msgEl) {
    msgEl.textContent = `偵測到本機劇本資料載入失敗（${err.message}），已暫停自動儲存以避免覆蓋原始資料。`;
  }
  const dlBtn = $('btnDownloadCorruptedStorage');
  if (dlBtn) dlBtn.classList.toggle('hidden', !err.rawData);
  banner.classList.remove('hidden');
  refreshIcons();
}

window.addEventListener('beforeunload', flushDebouncedSave);
window.addEventListener('pagehide', flushDebouncedSave);

function bindStorageRecoveryEvents() {
  $('btnDownloadCorruptedStorage')?.addEventListener('click', () => {
    const err = getStorageLoadError();
    if (!err?.rawData) {
      showToast('目前沒有可匯出的原始儲存字串', 'warn');
      return;
    }
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const sanitized = sanitizeRawStorageForExport(err.rawData);
    const doDownload = () => {
      downloadTextFile(`script-simulator-corrupted-backup-${stamp}.json`, sanitized.text, 'application/json;charset=utf-8');
      showToast(
        sanitized.sanitized
          ? '已下載去敏後的損壞資料備份（已自動移除 API Key 與 Token）'
          : '已下載遮蔽處理後的原始損壞資料備份，請勿公開分享此檔案',
        'info'
      );
    };
    if (!sanitized.sanitized) {
      openConfirm(
        '下載原始損壞資料安全提醒',
        '此儲存資料因 JSON 格式損壞無法完整解析，系統已透過規則遮蔽常見金鑰欄位，但仍可能殘留敏感資訊。請僅於本機檢修使用、切勿公開分享，確定要下載嗎？',
        doDownload
      );
      return;
    }
    doDownload();
  });

  $('btnResetCorruptedStorage')?.addEventListener('click', () => {
    openConfirm(
      '確認重設本機儲存並恢復自動儲存？',
      '這會以目前的預設劇本覆蓋損壞的本機儲存資料。若尚未備份，建議先點選「下載原始資料」保存檔案。',
      () => {
        resetCorruptedStorage();
        renderStorageErrorBanner();
        updateStorageUsageMeter();
        showToast('已重設並恢復自動儲存', 'success');
      }
    );
  });
}

window.addEventListener('DOMContentLoaded', () => {
  setStorageHooks({ showToast });
  setExportHooks({ showToast });
  setTimelineHooks({ showToast, openConfirm, abortActiveGeneration, renderMessages, renderSnapshots, renderAll });
  setEngineHooks({ showToast, openConfirm, renderMessages, renderPlotTab, renderCharactersTab, renderInputModeButtons, applyThemeAndFont, scrollToBottom });
  syncViewportHeight();
  loadState();
  bindEvents();
  bindStorageRecoveryEvents();
  renderAll();
  renderStorageErrorBanner();
});
