import { KV_SYNC_ENDPOINT, getKvSyncExpiryInfo } from '../kv-sync.js';
// Rendering: theme/UI prefs, all render* functions, cloud-sync UI,
// the cloud pull modal, and switching the active script.
import {
  DEFAULT_UI_PREFS,
  SURFACE_PRESETS,
  appState,
  runtime,
  normalizeBaseUrlKey,
  defaultModelForProvider,
  getActiveScript,
  ensureScriptActs,
  ensureScriptSummaryPages,
  getCompiledStorySummary,
  getActiveSummaryPage,
  estimateTokens,
  sanitizeHexColor,
  escapeHtml,
  renderFormattedStory,
  hexToRgba,
  formatTokenBadge,
} from '../state.js';
import {
  saveState,
  updateStorageUsageMeter,
  getCloudSyncToken,
  getKvSyncCode,
} from '../storage.js';
import { $ } from './dom.js';
import { PROVIDER_META } from './ai-settings.js';
import {
  formatSyncTimestamp,
} from '../cloud-sync.js';
import {
  compareSnapshotWithCurrent,
} from '../timeline.js';
import {
  abortActiveGeneration,
  DEFAULT_SUMMARY_MESSAGE_LIMIT,
  getNewActRecommendation,
  getCurrentSuggestionItems,
} from '../story-engine.js';
import {
  isGroqBaseUrl,
} from '../providers/groq.js';
import {
  showToast,
  refreshIcons,
  updateAppFavicon,
} from './feedback.js';

// Shared render state. Snapshot ids, the new-act summary limit and the
// pending cloud pull are read/written from bindEvents too, through the
// accessors below (dismissedNewActHintAt is exported as an object: only
// property writes happen outside this module).
let editingSnapshot = null;
let comparingSnapshot = null;

export function getEditingSnapshotId() { return editingSnapshot; }
export function setEditingSnapshotId(v) { editingSnapshot = v; }
export function getComparingSnapshotId() { return comparingSnapshot; }
export function setComparingSnapshotId(v) { comparingSnapshot = v; }

let lastNewActSummaryLimit = String(DEFAULT_SUMMARY_MESSAGE_LIMIT);

export function getLastNewActSummaryLimit() { return lastNewActSummaryLimit; }
export function setLastNewActSummaryLimit(v) { lastNewActSummaryLimit = v; }

let pendingCloudPull = null; // { pulled, plan, mode: 'merge' | 'overwrite', resolutions: {} }

export function getPendingCloudPull() { return pendingCloudPull; }
export function setPendingCloudPull(v) { pendingCloudPull = v; }

export function resetTransientSelection() {
  runtime.editingMessageId = null;
  editingSnapshot = null;
  comparingSnapshot = null;
}

export function applyUiPrefs() {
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
    '--ui-border-subtle': preset.isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(15, 23, 42, 0.06)',
    '--ui-text': pickColor(prefs.customStoryText, preset.text),
    '--ui-text-muted': preset.muted,
    '--ui-accent': accent,
    '--ui-accent-soft': hexToRgba(accent, preset.isDark ? 0.14 : 0.09),
    '--ui-accent-border': hexToRgba(accent, preset.isDark ? 0.34 : 0.28),
    '--ui-accent-ring': hexToRgba(accent, preset.isDark ? 0.26 : 0.2),
    '--ui-shadow-sm': preset.isDark
      ? '0 1px 2px rgba(0, 0, 0, 0.28), 0 6px 18px rgba(0, 0, 0, 0.18)'
      : '0 1px 2px rgba(15, 23, 42, 0.04), 0 6px 18px rgba(15, 23, 42, 0.05)',
    '--ui-shadow-md': preset.isDark
      ? '0 8px 24px rgba(0, 0, 0, 0.36), 0 1px 3px rgba(0, 0, 0, 0.24)'
      : '0 8px 24px rgba(15, 23, 42, 0.08), 0 2px 6px rgba(15, 23, 42, 0.04)',
    '--ui-shadow-modal': preset.isDark
      ? '0 24px 56px rgba(0, 0, 0, 0.56), 0 0 0 1px rgba(255, 255, 255, 0.05)'
      : '0 24px 56px rgba(15, 23, 42, 0.14), 0 2px 8px rgba(15, 23, 42, 0.06)',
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

export const applyThemeAndFont = applyUiPrefs;

export function renderUiSettingsControls() {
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
  setCheck('toggleShowTokenDetails', prefs.showTokenDetails);
}


export function renderAiStatusPill() {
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

export function renderScriptSelector() {
  $('scriptSelector').innerHTML = appState.scripts.map(s =>
    `<option value="${escapeHtml(s.id)}" ${s.id === appState.activeScriptId ? 'selected' : ''}>${escapeHtml(s.title)}</option>`
  ).join('');
}

export function renderActsBar() {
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
  const activeIdx = Math.max(0, acts.findIndex(a => a.id === s.activeActId));
  const menuBtn = $('btnActsMenuToggle');
  const countBadge = $('actsCountBadge');
  if (menuBtn) {
    menuBtn.classList.toggle('hidden', acts.length < 2);
  }
  if (countBadge) {
    countBadge.textContent = `${activeIdx + 1}/${acts.length}`;
  }
  const activePill = bar.querySelector('.act-pill-wrap.is-active');
  if (activePill && typeof activePill.scrollIntoView === 'function') {
    activePill.scrollIntoView({ behavior: 'auto', inline: 'nearest', block: 'nearest' });
  }
  updateActsBarScrollState();
  renderActsQuickMenu();
  renderNewActHint();
}

export function updateActsBarScrollState() {
  const bar = $('actsTabBar');
  const btnLeft = $('btnActsScrollLeft');
  const btnRight = $('btnActsScrollRight');
  if (!bar) return;
  const maxScroll = Math.max(0, (bar.scrollWidth || 0) - (bar.clientWidth || 0));
  const hasOverflow = maxScroll > 2;
  const canLeft = hasOverflow && (bar.scrollLeft || 0) > 2;
  const canRight = hasOverflow && (bar.scrollLeft || 0) < maxScroll - 2;
  bar.classList.toggle('has-overflow-left', canLeft);
  bar.classList.toggle('has-overflow-right', canRight);
  if (btnLeft) {
    btnLeft.classList.toggle('hidden', !hasOverflow);
    btnLeft.disabled = !canLeft;
  }
  if (btnRight) {
    btnRight.classList.toggle('hidden', !hasOverflow);
    btnRight.disabled = !canRight;
  }
}

export function renderActsQuickMenu() {
  const popover = $('actsQuickMenuPopover');
  const s = getActiveScript();
  if (!popover || !s) return;
  ensureScriptActs(s);
  const acts = s.acts || [];
  const rowsHtml = acts.map((act, idx) => {
    const isActive = act.id === s.activeActId;
    const msgCount = (act.messages || []).filter(m => m && !m.isError).length;
    return `
      <button type="button" role="option" aria-selected="${isActive ? 'true' : 'false'}" data-quick-switch-act="${escapeHtml(act.id)}" class="w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 transition ${isActive ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-semibold' : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80'}">
        <span class="min-w-0 truncate">${idx + 1}. ${escapeHtml(act.title)}</span>
        <span class="text-[10px] tabular-nums text-slate-400 shrink-0">${msgCount} 則</span>
      </button>
    `;
  }).join('');
  popover.innerHTML = `
    <div class="space-y-0.5">${rowsHtml}</div>
    <div class="mt-1.5 pt-1.5 border-t border-slate-200 dark:border-slate-800">
      <button type="button" data-quick-new-act="true" class="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10 font-medium transition">
        <i data-lucide="plus" class="w-3.5 h-3.5"></i>
        <span>開啟新一幕</span>
      </button>
    </div>
  `;
}

export const dismissedNewActHintAt = {};

export function renderNewActHint() {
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

export function updateSummaryMemoryStatus(s) {
  const statusEl = $('summaryMemoryStatus');
  if (!statusEl) return;
  const pages = Array.isArray(s.summaryPages) ? s.summaryPages : [];
  const enabledCount = pages.filter(p => p && p.enabled !== false).length;
  const tok = estimateTokens(getCompiledStorySummary(s));
  statusEl.textContent = `已啟用 ${enabledCount}/${pages.length} 頁 · ~${tok} tok`;
}

export function renderSummaryPagesSection(s) {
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

export function renderPlotTab() {
  const s = getActiveScript();
  ensureScriptActs(s);
  $('inputScriptTitle').value = s.title;
  $('inputGenre').value = s.genre;
  $('inputCurrentScene').value = s.currentScene;
  $('inputWorldview').value = s.worldview;
  $('inputStyleRules').value = s.styleRules;
  $('starterTemplateBar')?.classList.toggle('hidden', Boolean(String(s.worldview || '').trim()));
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

export function renderCharactersTab() {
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
      const cardClasses = [
        'char-card',
        idx === 0 && 'is-protag',
        c.pinned && idx > 0 && 'is-pinned',
        c.isNew && 'is-new',
        c.active ? 'is-onstage' : 'is-offstage'
      ].filter(Boolean).join(' ');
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
                <span>整理檔案</span>
              </button>
              ${idx > 0 ? `<button type="button" data-pin-char="${escapeHtml(c.id)}" class="char-pin-btn ${c.pinned ? 'is-pinned' : ''}" title="${c.pinned ? '取消釘選（恢復依在場狀態自動排序）' : '釘選在列表上方（不受在場/離場排序影響）'}" aria-label="${c.pinned ? '取消釘選' : '釘選角色'}" aria-pressed="${c.pinned ? 'true' : 'false'}"><i data-lucide="pin" class="w-3 h-3"></i></button>` : ''}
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

export function renderSnapshots() {
  const s = getActiveScript();
  const snaps = Array.isArray(s.snapshots) ? s.snapshots : [];
  const badge = $('snapshotCountBadge');
  if (badge) badge.textContent = String(snaps.length);
  const list = $('snapshotList');
  if (!list) return;
  if (snaps.length === 0) {
    list.innerHTML = '<div class="text-center py-5 text-xs text-slate-400">尚無存檔點。可點擊輸入列上方「建立存檔點」，或於重生成／編輯重推／回溯時自動備份。</div>';
    return;
  }
  list.innerHTML = s.snapshots.map(snap => {
    const isRenaming = editingSnapshot === snap.id;
    const isComparing = comparingSnapshot === snap.id;
    const diff = isComparing ? compareSnapshotWithCurrent(s, snap.id) : null;
    const isCrossAct = snap.actId && snap.actId !== s.activeActId;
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
              ${snap.isAuto ? '<span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-500/15 text-slate-500 dark:text-slate-400 shrink-0">自動備份</span>' : ''}
              ${snap.actTitle ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-700/80 text-slate-600 dark:text-slate-300 shrink-0">${escapeHtml(snap.actTitle)}</span>` : ''}
              ${isCrossAct ? '<span class="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 shrink-0">跨幕</span>' : ''}
            </div>`}
            <div class="text-[11px] text-slate-400 mt-0.5">${escapeHtml(snap.createdAt)} · ${snap.messageCount} 則紀錄${snap.actTitle ? ` · ${escapeHtml(snap.actTitle)}` : ''}</div>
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

export function renderMessages() {
  const s = getActiveScript();
  const container = $('messagesContainer');
  const showThinking = appState.aiConfig.showThinking;
  const showTokenDetails = Boolean(appState.uiPrefs?.showTokenDetails);
  const onboardingEl = $('onboardingCard');
  if (onboardingEl) {
    onboardingEl.classList.toggle('hidden', Boolean(appState.uiPrefs?.dismissedOnboarding));
  }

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
                <span class="text-[11px] text-slate-400 font-mono truncate" title="${escapeHtml(m.timestamp ? `產生時間：${m.timestamp}` : '')}">#${index + 1}${m.usedModel ? ` · ${escapeHtml(m.usedModel)}` : ''}${showTokenDetails && m.usage ? ` · ${escapeHtml(formatTokenBadge(m.usage))}` : ''}</span>${m.fallbackFrom && m.usedModel && m.fallbackFrom !== m.usedModel ? `<span class="fallback-model-badge shrink-0" title="原設定 ${escapeHtml(m.fallbackFrom)} → 實際由 ${escapeHtml(m.usedModel)} 輸出">↳ 備援</span>` : ''}
              </div>
              <div class="flex items-center gap-0.5 sm:gap-1 shrink-0">
                <button data-edit-msg="${escapeHtml(m.id)}" class="px-1.5 sm:px-2 py-1 rounded-md text-[11px] text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 flex items-center gap-1" title="修改此段輸出">
                  <i data-lucide="pencil" class="w-3 h-3"></i><span class="hidden sm:inline">修改</span>
                </button>
                ${!isLast ? `<button data-rewind-msg="${escapeHtml(m.id)}" class="px-1.5 sm:px-2 py-1 rounded-md text-[11px] text-amber-600 dark:text-amber-400 hover:bg-amber-500/15 flex items-center gap-1" title="回溯至此處（自動備份後續分支）"><i data-lucide="history" class="w-3 h-3"></i><span>回溯</span></button>` : ''}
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
      }
      const isDirector = m.role === 'director';
      return `
        <article data-msg-id="${escapeHtml(m.id)}" class="group flex justify-end fade-in">
          <div class="${isEditing ? 'w-full' : 'w-fit'} max-w-[92%] sm:max-w-[85%] rounded-2xl border ${isDirector ? 'bg-amber-50/80 dark:bg-amber-950/25 border-amber-200 dark:border-amber-500/30' : 'bg-indigo-600/10 dark:bg-indigo-500/15 border-indigo-200 dark:border-indigo-500/30'} p-3.5 sm:p-4">
            <div class="flex items-center justify-between gap-4 mb-1.5 text-[11px]">
              <div class="flex items-center gap-1.5 font-semibold ${isDirector ? 'text-amber-700 dark:text-amber-300' : 'text-indigo-700 dark:text-indigo-300'}">
                <i data-lucide="${isDirector ? 'clapperboard' : 'user'}" class="w-3.5 h-3.5"></i>
                <span>${isDirector ? '導演指令 (OOC)' : '玩家行動 / 對話'}</span>
                <span class="font-mono font-normal opacity-60" title="${escapeHtml(m.timestamp ? `送出時間：${m.timestamp}` : '')}">#${index + 1}</span>
              </div>
              <div class="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                <button data-edit-msg="${escapeHtml(m.id)}" class="px-1.5 py-0.5 rounded text-slate-500 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10" title="修改"><i data-lucide="pencil" class="w-3 h-3"></i></button>
                ${!isLast ? `<button data-rewind-msg="${escapeHtml(m.id)}" class="px-1.5 py-0.5 rounded text-amber-600 dark:text-amber-400 hover:bg-amber-500/15 flex items-center gap-0.5" title="回溯至此"><i data-lucide="history" class="w-3 h-3"></i><span>回溯</span></button>` : ''}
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
      <article id="streamingCard" class="ui-card rounded-2xl border border-accent shadow-sm overflow-hidden fade-in">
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

export function renderSuggestions() {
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
    <button data-use-suggestion="${escapeHtml(sug)}" ${isRefreshing ? 'disabled' : ''} class="suggestion-pill ${isDirector ? 'is-director' : 'is-action'} shrink-0 text-left text-xs px-3 py-1.5 rounded-full transition truncate max-w-[82vw] sm:max-w-full border ${
      isRefreshing ? 'opacity-50 pointer-events-none' : ''
    }">
      ${isDirector ? '🎬' : '✦'} ${escapeHtml(sug)}
    </button>
  `).join('');
}

export function renderInputModeButtons() {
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

export function renderSidebarTabs() {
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

export function updateScrollEdgeButton() {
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

export function scrollToBottom() {
  const stream = $('storyStream');
  requestAnimationFrame(() => {
    stream.scrollTop = stream.scrollHeight;
    updateScrollEdgeButton();
  });
}

export function renderAll() {
  applyThemeAndFont();
  renderAiStatusPill();
  renderScriptSelector();
  renderSidebarTabs();
  renderPlotTab();
  renderCharactersTab();
  renderSnapshots();
  renderMessages();
  renderInputModeButtons();
  updateStorageUsageMeter();
}

// =========================================================
// MODALS LOGIC (Model Guide, Character, AI Settings, Script Manager)


export function renderCloudSyncSection() {
  const tokenEl = $('inputCloudToken');
  const persistEl = $('togglePersistCloudToken');
  const gistIdEl = $('inputCloudGistId');
  const syncTextEl = $('cloudLastSyncText');
  if (tokenEl) tokenEl.value = getCloudSyncToken();
  if (persistEl) persistEl.checked = Boolean(appState.cloudSync?.persistToken);
  if (gistIdEl) gistIdEl.value = appState.cloudSync?.gistId || '';
  if (syncTextEl) syncTextEl.textContent = `上次同步時間：${formatSyncTimestamp(appState.cloudSync?.lastSyncedAt)}`;

  const kvCodeEl = $('inputKvSyncCode');
  const kvPersistEl = $('togglePersistKvSyncCode');
  const kvAckEl = $('toggleKvSyncAck');
  const kvSyncTextEl = $('kvSyncLastSyncText');
  const kvHintEl = $('kvSyncEndpointHint');
  if (kvCodeEl) kvCodeEl.value = getKvSyncCode();
  if (kvPersistEl) kvPersistEl.checked = Boolean(appState.kvSync?.persistCode);
  if (kvAckEl) kvAckEl.checked = Boolean(appState.kvSync?.backupAcknowledged);
  if (kvSyncTextEl) kvSyncTextEl.textContent = `上次同步時間：${formatSyncTimestamp(appState.kvSync?.lastSyncedAt)}`;
  const kvExpiryEl = $('kvSyncExpiryText');
  if (kvExpiryEl) {
    const expiry = getKvSyncExpiryInfo(appState.kvSync?.lastSyncedAt);
    if (!expiry) {
      kvExpiryEl.classList.add('hidden');
      kvExpiryEl.textContent = '';
    } else {
      kvExpiryEl.classList.remove('hidden', 'text-slate-500', 'dark:text-slate-400', 'text-amber-600', 'dark:text-amber-400', 'text-rose-600', 'dark:text-rose-400');
      if (expiry.isExpired) {
        kvExpiryEl.classList.add('text-rose-600', 'dark:text-rose-400');
        kvExpiryEl.textContent = `雲端存檔可能已超過 90 天自動清除（預計到期日：${expiry.expiresDateLabel}），請重新加密上傳。`;
      } else if (expiry.isExpiringSoon) {
        kvExpiryEl.classList.add('text-amber-600', 'dark:text-amber-400');
        kvExpiryEl.textContent = `距離雲端自動清除僅剩 ${expiry.remainingDays} 天（預計 ${expiry.expiresDateLabel}），建議近期重新上傳續期。`;
      } else {
        kvExpiryEl.classList.add('text-slate-500', 'dark:text-slate-400');
        kvExpiryEl.textContent = `距離 90 天自動清除還有 ${expiry.remainingDays} 天（預計 ${expiry.expiresDateLabel}）`;
      }
    }
  }
  if (kvHintEl) kvHintEl.classList.toggle('hidden', Boolean(String(KV_SYNC_ENDPOINT || '').trim()));
}

export function renderScriptManagerList() {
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



export function renderCloudPullModal() {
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

export function switchActiveScriptAndSyncModel(scriptId, toastPrefix = '已切換劇本') {
  abortActiveGeneration();
  appState.activeScriptId = scriptId;
  resetTransientSelection();
  saveState();
  renderAll();
  const s = getActiveScript();
  showToast(`${toastPrefix}：${s.title}`, 'info');
}
