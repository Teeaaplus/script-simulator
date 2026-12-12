// Event bindings: the whole UI wiring (bindEvents), viewport-height
// sync, and the corrupted-storage error banner + recovery.
import { buildExternalImportPrompt, buildInternalImportPrompt, extractJsonFromAiReply, convertParsedImportToScript } from '../script-importer.js';
import {
  DEFAULT_UI_PREFS,
  SURFACE_PRESETS,
  PROVIDER_DEFAULT_MODELS,
  appState,
  runtime,
  normalizeBaseUrlKey,
  normalizeBaseUrlMap,
  isValidBaseUrl,
  isLocalBaseUrl,
  normalizeLocalTimeoutSec,
  sanitizeModelForBaseUrl,
  resolveApiKeyForConfig,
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
  getActiveSummaryPage,
  switchSummaryPage,
  createSummaryPage,
  updateSummaryPageContent,
  renameSummaryPage,
  toggleSummaryPageEnabled,
  deleteSummaryPage,
  uid,
  escapeHtml,
} from '../state.js';
import {
  saveState,
  scheduleSave,
  getStorageLoadError,
  clearStorageLoadError,
  resetCorruptedStorage,
  sanitizeImportedScript,
  sanitizeRawStorageForExport,
  updateStorageUsageMeter,
  setCloudSyncToken,
  clearCloudSyncToken,
  setKvSyncCode,
  clearKvSyncCode,
} from '../storage.js';
import {
  collectSafeDiagnostics,
  formatIssueMarkdown,
  submitIssueReport,
} from '../issue-report.js';
import {
  isTurnstileEnabled,
  mountTurnstileWidget,
  resetTurnstileWidget,
} from '../turnstile.js';
import {
  generateSyncCode,
  pushToKvSync,
  pullFromKvSync,
  deleteKvSync,
} from '../kv-sync.js';
import {
  pushToGist,
  pullFromGist,
  planCloudMerge,
  applyCloudMerge,
  stripSensitiveKeys,
  formatSyncTimestamp,
} from '../cloud-sync.js';
import {
  buildSystemPrompt,
} from '../prompt-builder.js';
import {
  createSnapshot,
  rewindToMessage,
  undoLastTurn,
  deleteMessage,
  restoreSnapshot,
  renameSnapshotRecord,
  searchMessagesAcrossActs,
} from '../timeline.js';
import {
  exportScriptAsMarkdown,
  copyTextToClipboard,
  downloadTextFile,
} from '../export.js';
import {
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
} from '../story-engine.js';
import { requestSingleTurnPrompt } from '../story-engine.js';
import {
  reorderCharacters,
  toggleCharacterActive,
  toggleCharacterPinned,
  deleteCharacter,
  clearCharacterTransientHighlights,
} from '../character-manager.js';
import {
  isGroqBaseUrl,
  discoverGroqModels,
  resetGroqModelCache,
  GROQ_CURATED_FALLBACKS,
} from '../providers/groq.js';
import {
  $,
  focusAndSelect,
  bindEnterCommit,
} from './dom.js';
import {
  showToast,
  openModal,
  closeModal,
  openConfirm,
  closeConfirm,
  refreshIcons,
  openQuickClueModal,
  isCreatingNewAct,
  setCreatingNewAct,
} from './feedback.js';
import {
  positionModelGuidePopover,
  refreshGuidePopoverIfOpen,
  openModelGuidePopover,
  closeModelGuidePopover,
  scheduleCloseModelGuidePopover,
  isModelGuidePinned,
  clearModelGuideHideTimer,
} from './model-guide.js';
import {
  getAvatarPool,
  setAvatarPickerOpen,
  renderAvatarPresetPicker,
  openCharacterModal,
  setActiveAvatarCategory,
} from './avatar-picker.js';
import {
  PROVIDER_META,
  aiDraft,
  renderGroqQuickModelPills,
  renderApiKeyStatusBadge,
  syncOpenaiEndpointUi, syncQuickModelSelection,
  switchOpenaiBaseUrlInModal,
  applySmartApiKeyInModal,
  openAiSettingsModal,
  parseAndDetectApiKey,
  selectProviderInModal,
} from './ai-settings.js';
import {
  resetTransientSelection,
  dismissedNewActHintAt,
  getEditingSnapshotId,
  setEditingSnapshotId,
  getComparingSnapshotId,
  setComparingSnapshotId,
  getLastNewActSummaryLimit,
  setLastNewActSummaryLimit,
  getPendingCloudPull,
  setPendingCloudPull,
  applyUiPrefs,
  applyThemeAndFont,
  renderUiSettingsControls,
  renderAiStatusPill,
  renderScriptSelector,
  renderActsBar, updateActsBarScrollState, renderActsQuickMenu,
  updateSummaryMemoryStatus,
  renderSummaryPagesSection,
  renderPlotTab,
  renderCharactersTab,
  renderSnapshots,
  renderMessages,
  renderInputModeButtons,
  renderSidebarTabs,
  updateScrollEdgeButton,
  scrollToBottom,
  renderAll,
  renderCloudSyncSection,
  renderScriptManagerList,
  renderCloudPullModal,
  switchActiveScriptAndSyncModel,
} from './render.js';

export function bindEvents() {
  const updateUiPref = (patch) => {
    if (patch && patch.surfacePreset && SURFACE_PRESETS[patch.surfacePreset]) {
      const targetPreset = SURFACE_PRESETS[patch.surfacePreset];
      if (targetPreset.isDark) appState.uiPrefs.lastDarkPreset = patch.surfacePreset;
      else appState.uiPrefs.lastLightPreset = patch.surfacePreset;
      if (patch.customColorsEnabled === undefined && appState.uiPrefs.customColorsEnabled) {
        appState.uiPrefs.customColorsEnabled = false;
      }
      if (patch.accentColor === undefined) {
        const darkAccents = new Set(['#38bdf8', '#34d399', '#e09145', '#6366f1']);
        if (targetPreset.accent) {
          appState.uiPrefs.accentColor = targetPreset.accent;
        } else if (darkAccents.has((appState.uiPrefs.accentColor || '').toLowerCase())) {
          appState.uiPrefs.accentColor = '#6366f1';
        }
      }
    }
    Object.assign(appState.uiPrefs, patch);
    applyUiPrefs();
    scheduleSave();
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
    const savedLight = appState.uiPrefs.lastLightPreset;
    const savedDark = appState.uiPrefs.lastDarkPreset;
    const nextLight = (SURFACE_PRESETS[savedLight] && !SURFACE_PRESETS[savedLight].isDark) ? savedLight : 'slate-light';
    const nextDark = (SURFACE_PRESETS[savedDark] && SURFACE_PRESETS[savedDark].isDark) ? savedDark : 'midnight';
    updateUiPref({ surfacePreset: cur.isDark ? nextLight : nextDark });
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
  $('toggleShowTokenDetails')?.addEventListener('change', (e) => {
    updateUiPref({ showTokenDetails: e.target.checked });
    renderMessages();
  });

  // Onboarding card actions
  $('btnDismissOnboarding')?.addEventListener('click', () => {
    updateUiPref({ dismissedOnboarding: true });
    $('onboardingCard')?.classList.add('hidden');
  });
  $('btnOnboardingAiSettings')?.addEventListener('click', () => {
    $('btnAiSettings')?.click();
  });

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

  // Live Plot Setting inputs
  const bindPlotField = (id, key, extraRender) => {
    $(id).addEventListener('input', (e) => {
      const s = getActiveScript();
      s[key] = e.target.value;
      scheduleSave(true);
      extraRender?.(s);
    });
  };
  bindPlotField('inputScriptTitle', 'title', renderScriptSelector);
  bindPlotField('inputGenre', 'genre');
  bindPlotField('inputCurrentScene', 'currentScene', (s) => { syncActiveActFromScript(s); renderActsBar(); refreshIcons(); });
  bindPlotField('inputWorldview', 'worldview', (s) => {
    $('starterTemplateBar')?.classList.toggle('hidden', Boolean(String(s.worldview || '').trim()));
  });

  // Starter templates for blank scripts
  const STARTER_TEMPLATES = {
    mystery: {
      genre: '現代懸疑 / 密室推理',
      currentScene: '深夜暴雨・老宅書房',
      worldview: '一場暴風雨切斷了山頂別墅與外界的聯繫，主人剛在反鎖的書房裡失去蹤影，桌上只留下一封未寄出的遺囑與半杯尚溫的紅茶。',
      styleRules: '第三人稱敘事，注重細節伏筆、心理博弈與懸疑張力，每次推進留下可追查的線索。'
    },
    fantasy: {
      genre: '奇幻冒險 / 異界探索',
      currentScene: '黃昏・邊境酒館「斷劍亭」',
      worldview: '舊帝國崩塌百年後，失落的古代遺跡在迷霧峽谷重新浮現。各方傭兵、學者與密探齊聚邊境小鎮，爭奪能改寫秩序的秘鑰。',
      styleRules: '第三人稱敘事，兼具畫面感與角色互動張力，節奏明快並保留世界觀探索感。'
    },
    slice: {
      genre: '現代日常 / 都市群像',
      currentScene: '週五傍晚・巷口舊書店',
      worldview: '這間開在老城區轉角的二手書店即將在月底熄燈，常客與店員們各自懷抱未說出口的心事，在最後一週陸續重逢。',
      styleRules: '第三人稱細膩敘事，著重人物情緒、日常對話的潛台詞與溫暖真實的生活細節。'
    }
  };
  $('starterTemplateBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-starter-template]');
    if (!btn) return;
    const tpl = STARTER_TEMPLATES[btn.dataset.starterTemplate];
    if (!tpl) return;
    const s = getActiveScript();
    if (!s) return;
    s.genre = tpl.genre;
    s.currentScene = tpl.currentScene;
    s.worldview = tpl.worldview;
    s.styleRules = tpl.styleRules;
    syncActiveActFromScript(s);
    scheduleSave(true);
    renderPlotTab();
    showToast('已套用空白劇本範例設定，可直接開始推演', 'success');
  });
  bindPlotField('inputStyleRules', 'styleRules');
  $('btnInsertNoGodmodeRule')?.addEventListener('click', () => {
    const el = $('inputStyleRules');
    if (!el) return;
    const rule = '【嚴格玩家主控規則】絕對禁止代替主角說話、做出任何未經玩家輸入的動作或決定；當劇情推進到需要主角回應或選擇時，請停在對手戲角色或場景反應，將發言與行動權交給玩家。';
    const current = el.value.trim();
    if (current.includes('嚴格玩家主控規則') || current.includes('絕對禁止代替主角說話')) {
      showToast('敘事風格與規則中已包含嚴禁代操主角規則', 'info');
      return;
    }
    el.value = current ? `${current}\n${rule}` : rule;
    const s = getActiveScript();
    s.styleRules = el.value;
    syncActiveActFromScript(s);
    scheduleSave(true);
    showToast('已加入「嚴格玩家主控規則」，建議同步清除前文 AI 代操片段', 'success');
  });
  $('inputStorySummary').addEventListener('input', (e) => {
    const s = getActiveScript();
    const activePage = getActiveSummaryPage(s);
    updateSummaryPageContent(s, activePage.id, e.target.value);
    scheduleSave(true);
    updateSummaryMemoryStatus(s);
  });
  $('inputSummaryPageTitle')?.addEventListener('input', (e) => {
    const s = getActiveScript();
    const activePage = getActiveSummaryPage(s);
    const clean = e.target.value.trim().slice(0, 40);
    if (!clean) return;
    renameSummaryPage(s, activePage.id, clean);
    scheduleSave(true);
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
      scheduleSave(true);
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
    const rawVal = $('selectNewActSummaryLimit')?.value || getLastNewActSummaryLimit();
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
        <div class="new-act-metric-pill" title="含既有前情提要、線索與提示詞的預估單次濃縮輸入量${m.modelContextTokens ? `（目前模型上限 ${m.modelContextTokens.toLocaleString()} tok，佔 ${m.modelUsagePct}%）` : ''}">
          <span class="new-act-metric-label">預估 / 模型上限</span>
          <span class="new-act-metric-val">~${m.estimatedPromptTokens.toLocaleString()}${m.modelContextTokens ? ` / ${escapeHtml(m.modelContextLabel)}` : ' tok'}</span>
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
    if (sel) sel.disabled = !enabled || isCreatingNewAct();
    if (row) row.classList.toggle('opacity-50', !enabled);
    renderNewActModelAdvice();
  };

  const openNewActModal = () => {
    const s = getActiveScript();
    if (!s) return;
    ensureScriptActs(s);
    const nextTitle = nextDefaultActTitle(s);
    $('inputNewActTitle').value = nextTitle;
    $('inputNewActScene').value = '';
    $('toggleSummarizeBeforeNewAct').checked = true;
    const sel = $('selectNewActSummaryLimit');
    if (sel) sel.value = getLastNewActSummaryLimit();
    syncNewActSummaryLimitState();
    $('newActProgressBox')?.classList.add('hidden');
    openModal('modalNewAct');
    focusAndSelect($('inputNewActTitle'));
  };

  $('toggleSummarizeBeforeNewAct')?.addEventListener('change', syncNewActSummaryLimitState);
  $('selectNewActSummaryLimit')?.addEventListener('change', (e) => {
    setLastNewActSummaryLimit(e.target.value || String(DEFAULT_SUMMARY_MESSAGE_LIMIT));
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

  const performSwitchAct = (targetId) => {
    const s = getActiveScript();
    ensureScriptActs(s);
    if (!targetId || targetId === s.activeActId) return;
    abortActiveGeneration();
    const switched = switchAct(s, targetId);
    if (switched) {
      clearCharacterTransientHighlights(s);
      resetTransientSelection();
      saveState();
      renderAll();
      scrollToBottom();
      showToast(`已切換至「${switched.title}」`, 'info');
    }
  };

  const closeActsQuickMenu = () => {
    const popover = $('actsQuickMenuPopover');
    const btn = $('btnActsMenuToggle');
    if (popover) popover.classList.add('hidden');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  };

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
      performSwitchAct(swBtn.dataset.switchAct);
    }
  });

  $('actsTabBar')?.addEventListener('scroll', () => {
    updateActsBarScrollState();
  }, { passive: true });

  $('actsTabBar')?.addEventListener('wheel', (e) => {
    const bar = $('actsTabBar');
    if (!bar || (bar.scrollWidth || 0) <= (bar.clientWidth || 0) + 2) return;
    if (Math.abs(e.deltaY || 0) > Math.abs(e.deltaX || 0)) {
      e.preventDefault();
      bar.scrollLeft += e.deltaY;
      updateActsBarScrollState();
    }
  }, { passive: false });

  $('btnActsScrollLeft')?.addEventListener('click', () => {
    const bar = $('actsTabBar');
    if (!bar) return;
    const step = Math.max(140, Math.round((bar.clientWidth || 240) * 0.65));
    if (typeof bar.scrollBy === 'function') {
      bar.scrollBy({ left: -step, behavior: 'smooth' });
    } else {
      bar.scrollLeft = Math.max(0, (bar.scrollLeft || 0) - step);
    }
    setTimeout(updateActsBarScrollState, 180);
  });

  $('btnActsScrollRight')?.addEventListener('click', () => {
    const bar = $('actsTabBar');
    if (!bar) return;
    const step = Math.max(140, Math.round((bar.clientWidth || 240) * 0.65));
    if (typeof bar.scrollBy === 'function') {
      bar.scrollBy({ left: step, behavior: 'smooth' });
    } else {
      bar.scrollLeft = (bar.scrollLeft || 0) + step;
    }
    setTimeout(updateActsBarScrollState, 180);
  });

  $('btnActsMenuToggle')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const popover = $('actsQuickMenuPopover');
    const btn = $('btnActsMenuToggle');
    if (!popover) return;
    const willOpen = popover.classList.contains('hidden');
    if (willOpen) {
      renderActsQuickMenu();
      popover.classList.remove('hidden');
      if (btn) btn.setAttribute('aria-expanded', 'true');
      refreshIcons();
    } else {
      closeActsQuickMenu();
    }
  });

  $('actsQuickMenuPopover')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-quick-new-act]')) {
      closeActsQuickMenu();
      openNewActModal();
      return;
    }
    const opt = e.target.closest('[data-quick-switch-act]');
    if (opt) {
      closeActsQuickMenu();
      performSwitchAct(opt.dataset.quickSwitchAct);
    }
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('click', (e) => {
      const popover = $('actsQuickMenuPopover');
      if (!popover || popover.classList.contains('hidden')) return;
      if (!e.target?.closest?.('#actsQuickMenuPopover') && !e.target?.closest?.('#btnActsMenuToggle')) {
        closeActsQuickMenu();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeActsQuickMenu();
    });
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('resize', () => {
      updateActsBarScrollState();
    });
  }
  $('actsTabBar')?.addEventListener('dblclick', (e) => {
    const swBtn = e.target.closest('[data-switch-act]');
    if (swBtn) openRenameActModal(swBtn.dataset.switchAct);
  });
  $('btnSaveRenameAct')?.addEventListener('click', commitRenameAct);
  $('btnDeleteActInModal')?.addEventListener('click', () => promptDeleteAct($('inputRenameActId').value));
  bindEnterCommit('inputRenameActTitle', commitRenameAct);

  const setNewActModalBusy = (busy) => {
    setCreatingNewAct(busy);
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
    if (isCreatingNewAct()) return;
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
      const rawLimitVal = $('selectNewActSummaryLimit')?.value || getLastNewActSummaryLimit();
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

    const rawScene = String(scene || '').trim();
    const curActBefore = (s.acts || []).find(a => a.id === s.activeActId);
    const curSceneText = String(s.currentScene || '').trim();
    const protagonistLoc = String(s.characters?.[0]?.location || '').trim();
    const isGenericScene = !curSceneText || /起始場景$/.test(curSceneText) || (curActBefore && curSceneText === curActBefore.title);
    const resolvedScene = rawScene || protagonistLoc || (!isGenericScene ? curSceneText : '接續上一幕結尾');
    const created = createNewAct(s, { title, scene: resolvedScene });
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
    const pinBtn = e.target.closest('[data-pin-char]');
    if (pinBtn) {
      if (toggleCharacterPinned(getActiveScript(), pinBtn.dataset.pinChar)) {
        saveState(true);
        renderCharactersTab();
      }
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
    setActiveAvatarCategory(btn.dataset.avatarCat);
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
    const prevName = existing ? String(existing.name || '').trim() : '';
    const mergedAliases = [
      ...(Array.isArray(existing?.aliases) ? existing.aliases : []),
      ...(prevName && prevName !== name && prevName !== '未命名角色' ? [prevName] : [])
    ].map(a => String(a || '').trim()).filter((a, i, arr) => a && a !== name && arr.indexOf(a) === i).slice(-6);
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
      ...(mergedAliases.length > 0 ? { aliases: mergedAliases } : {}),
      // Manually editing/saving acknowledges and clears transient turn highlights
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
  $('btnCreateSnapshot').addEventListener('click', () => { createSnapshot(); showToast('已建立存檔（可至上方「管理劇本」查看與切換）', 'success'); });
  const commitSnapshotRename = (snapId, val) => {
    if (renameSnapshotRecord(getActiveScript(), snapId, val)) {
      setEditingSnapshotId(null);
      saveState();
      renderSnapshots();
      showToast('已更新分支名稱', 'success');
    }
  };
  $('snapshotList').addEventListener('click', (e) => {
    const renameBtn = e.target.closest('[data-rename-snap]');
    if (renameBtn) {
      setEditingSnapshotId(renameBtn.dataset.renameSnap);
      renderSnapshots();
      const inp = $('renameSnapInput');
      if (inp) { inp.focus(); inp.select(); }
      return;
    }
    if (e.target.closest('[data-cancel-rename-snap]')) { setEditingSnapshotId(null); renderSnapshots(); return; }
    const saveRename = e.target.closest('[data-save-rename-snap]');
    if (saveRename) { const inp = $('renameSnapInput'); if (inp) commitSnapshotRename(saveRename.dataset.saveRenameSnap, inp.value); return; }
    const compareBtn = e.target.closest('[data-compare-snap]');
    if (compareBtn) {
      const id = compareBtn.dataset.compareSnap;
      setComparingSnapshotId(getComparingSnapshotId() === id ? null : id);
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
      if (getComparingSnapshotId() === id) setComparingSnapshotId(null);
      if (getEditingSnapshotId() === id) setEditingSnapshotId(null);
      saveState();
      renderSnapshots();
      showToast('已刪除該存檔點', 'info');
    }
  });
  $('snapshotList').addEventListener('keydown', (e) => {
    if (e.target?.id !== 'renameSnapInput') return;
    if (e.key === 'Enter' && !e.isComposing && getEditingSnapshotId()) {
      e.preventDefault();
      commitSnapshotRename(getEditingSnapshotId(), e.target.value);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setEditingSnapshotId(null);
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
  const isTouchMobileDevice = () => {
    if (typeof window === 'undefined') return false;
    if (typeof window.matchMedia === 'function') {
      if (window.matchMedia('(pointer: coarse)').matches) return true;
      if (window.matchMedia('(pointer: fine)').matches) return false;
    }
    const maxTouch = typeof navigator !== 'undefined' ? (navigator.maxTouchPoints || 0) : 0;
    return maxTouch > 0 && window.innerWidth < 768;
  };
  userInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !isTouchMobileDevice()) {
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
    if (isLocalBaseUrl(baseUrl)) return '本地模型';
    const u = String(baseUrl || '').toLowerCase();
    if (u.includes('api.groq.com')) return 'Groq';
    if (u.includes('openrouter.ai')) return 'OpenRouter';
    if (u.includes('deepseek.com')) return 'DeepSeek';
    if (u.includes('api.meta.ai')) return 'Meta';
    if (u.includes('api.openai.com')) return 'OpenAI';
    try { return new URL(baseUrl).hostname.replace(/^www\./, ''); } catch { return '自訂端點'; }
  };

  const formatShortBaseUrl = (baseUrl) => {
    try {
      const parsed = new URL(baseUrl);
      const path = parsed.pathname.replace(/\/+$/, '');
      return `${parsed.host.replace(/^www\./, '')}${path && path !== '/' ? path : ''}`;
    } catch {
      return '';
    }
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
      const meta = PROVIDER_META[p] || { pillPrefix: p, dot: 'bg-indigo-500' };
      const model = (cfg.provider === p && cfg.model) ? cfg.model : (modelsByP[p] || defaultModelForProvider(p));
      items.push({
        provider: p,
        baseUrl: '',
        model,
        subLabel: model,
        label: meta.pillPrefix,
        dot: meta.dot,
        active: cfg.provider === p,
        deletable: true
      });
    });

    const openaiUrls = new Set(Object.keys(urlKeys).filter(u => String(urlKeys[u] || '').trim() && isValidBaseUrl(u)));
    Object.keys(modelsByUrl).forEach(u => {
      if (isLocalBaseUrl(u) && String(modelsByUrl[u] || '').trim()) openaiUrls.add(u);
    });
    if (cfg.provider === 'openai' && curBaseKey && (cfg.apiKey || isLocalBaseUrl(curBaseKey)) && isValidBaseUrl(curBaseKey)) openaiUrls.add(curBaseKey);
    openaiUrls.forEach(u => {
      const rawModel = (cfg.provider === 'openai' && curBaseKey === u && cfg.model)
        ? cfg.model
        : modelsByUrl[u];
      const model = sanitizeModelForBaseUrl(u, rawModel);
      const shortHost = formatShortBaseUrl(u);
      items.push({
        provider: 'openai',
        baseUrl: u,
        model,
        subLabel: shortHost ? `${model} · ${shortHost}` : model,
        label: getBaseUrlLabel(u),
        dot: isLocalBaseUrl(u) ? 'bg-violet-500' : 'bg-emerald-500',
        active: cfg.provider === 'openai' && curBaseKey === u,
        deletable: true
      });
    });

    items.push({
      provider: 'mock',
      baseUrl: '',
      model: '離線模擬模式',
      subLabel: '離線模擬模式',
      label: '模擬展示 (Mock)',
      dot: 'bg-slate-400',
      active: cfg.provider === 'mock',
      deletable: false
    });

    listEl.innerHTML = items.map((item, idx) => `
      <div class="flex items-center gap-1 rounded-lg transition ${item.active ? 'bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 font-semibold' : 'hover:bg-slate-100 dark:hover:bg-slate-800/80 text-slate-700 dark:text-slate-200'}">
        <button type="button" data-quick-switch-idx="${idx}" class="flex-1 min-w-0 flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left">
          <span class="flex items-center gap-2 min-w-0">
            <span class="w-2 h-2 rounded-full ${item.dot} shrink-0"></span>
            <span class="min-w-0">
              <span class="block text-xs truncate">${escapeHtml(item.label)}</span>
              <span class="block text-[10px] font-mono text-slate-400 truncate">${escapeHtml(item.subLabel)}</span>
            </span>
          </span>
          ${item.active ? '<i data-lucide="check" class="w-3.5 h-3.5 text-indigo-500 shrink-0"></i>' : ''}
        </button>
        ${item.deletable ? `<button type="button" data-quick-delete-idx="${idx}" class="p-1.5 mr-1 rounded-md text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition shrink-0" title="移除這組金鑰設定" aria-label="移除這組金鑰設定"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>` : ''}
      </div>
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
    const delBtn = e.target.closest('[data-quick-delete-idx]');
    if (delBtn) {
      e.stopPropagation();
      const items = $('aiQuickSwitcherList')?._quickItems || [];
      const item = items[Number(delBtn.dataset.quickDeleteIdx)];
      if (!item || !item.deletable) return;
      closeAiQuickSwitcher();
      const isLocalItem = item.provider === 'openai' && isLocalBaseUrl(item.baseUrl);
      const confirmMsg = isLocalItem
        ? `確定要移除「${item.label}（${item.model}）」的端點設定嗎？移除後需重新填寫網址與模型名稱。`
        : `確定要移除「${item.label}（${item.model}）」的金鑰與模型設定嗎？移除後需重新輸入 API Key。`;
      openConfirm('移除已設定的模型？', confirmMsg, () => {
        const cfg = appState.aiConfig;
        if (item.provider === 'openai') {
          if (cfg.apiKeysByBaseUrl) delete cfg.apiKeysByBaseUrl[item.baseUrl];
          if (cfg.modelsByBaseUrl) delete cfg.modelsByBaseUrl[item.baseUrl];
        } else {
          if (cfg.apiKeys) cfg.apiKeys[item.provider] = '';
        }
        if (item.active) {
          cfg.provider = 'mock';
          cfg.apiKey = '';
        }
        saveState();
        renderAiStatusPill();
        renderAiQuickSwitcher();
        showToast(`已移除設定：${item.label}`, 'info');
      });
      return;
    }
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
      clearCharacterTransientHighlights(s);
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
      if (btn.dataset.pickUrl && aiDraft.provider === 'openai') {
        $('inputApiBaseUrl').value = btn.dataset.pickUrl;
        switchOpenaiBaseUrlInModal(btn.dataset.pickUrl, btn.dataset.pickModel, true);
      } else {
        $('inputApiModel').value = btn.dataset.pickModel;
        if (aiDraft.provider === 'openai') {
          aiDraft.modelsByBaseUrl[aiDraft.openaiBaseUrl] = btn.dataset.pickModel;
          syncOpenaiEndpointUi();
        } else {
          syncQuickModelSelection();
        }
      }
    });
  });
  $('inputApiModel')?.addEventListener('input', () => syncQuickModelSelection());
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
    refreshGuidePopoverIfOpen(aiDraft.provider);
    showToast(`已套用預設：${btn.dataset.presetName || btn.textContent.trim()}`, 'info');
  });
  const baseUrlInputEl = $('inputApiBaseUrl');
  baseUrlInputEl.addEventListener('focus', () => {
    if (aiDraft.provider === 'openai' && aiDraft.openaiBaseUrl) {
      aiDraft.apiKeysByBaseUrl[aiDraft.openaiBaseUrl] = $('inputApiKey').value.trim();
      const curModel = $('inputApiModel').value.trim();
      if (curModel) aiDraft.modelsByBaseUrl[aiDraft.openaiBaseUrl] = curModel;
    }
  });
  baseUrlInputEl.addEventListener('change', (e) => {
    if (aiDraft.provider === 'openai' && isValidBaseUrl(e.target.value) && normalizeBaseUrlKey(e.target.value) !== aiDraft.openaiBaseUrl) {
      switchOpenaiBaseUrlInModal(e.target.value, null, false);
      refreshGuidePopoverIfOpen(aiDraft.provider);
    }
  });
  baseUrlInputEl.addEventListener('blur', (e) => {
    if (aiDraft.provider === 'openai' && isValidBaseUrl(e.target.value) && normalizeBaseUrlKey(e.target.value) !== aiDraft.openaiBaseUrl) {
      switchOpenaiBaseUrlInModal(e.target.value, null, false);
      refreshGuidePopoverIfOpen(aiDraft.provider);
    }
  });

  // Model Selection Guide Floating Popover
  const btnModelGuide = $('btnModelGuideTip');
  const modelGuidePop = $('modelGuidePopover');
  btnModelGuide.addEventListener('mouseenter', () => openModelGuidePopover(false, aiDraft.provider));
  btnModelGuide.addEventListener('mouseleave', scheduleCloseModelGuidePopover);
  btnModelGuide.addEventListener('click', () => {
    if (!modelGuidePop.classList.contains('hidden') && isModelGuidePinned()) closeModelGuidePopover();
    else openModelGuidePopover(true, aiDraft.provider);
  });
  modelGuidePop.addEventListener('mouseenter', () => { clearModelGuideHideTimer(); });
  modelGuidePop.addEventListener('mouseleave', scheduleCloseModelGuidePopover);
  modelGuidePop.addEventListener('click', (e) => {
    const pickBtn = e.target.closest('[data-pick-model]');
    if (!pickBtn) return;
    if (pickBtn.dataset.pickUrl && aiDraft.provider === 'openai') {
      $('inputApiBaseUrl').value = pickBtn.dataset.pickUrl;
      switchOpenaiBaseUrlInModal(pickBtn.dataset.pickUrl, pickBtn.dataset.pickModel, true);
    } else {
      $('inputApiModel').value = pickBtn.dataset.pickModel;
      if (aiDraft.provider === 'openai') aiDraft.modelsByBaseUrl[aiDraft.openaiBaseUrl] = pickBtn.dataset.pickModel;
      else if (aiDraft.provider !== 'mock') aiDraft.modelsByProvider[aiDraft.provider] = pickBtn.dataset.pickModel;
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
  const smartPasteEl = $('inputSmartApiKeyPaste');
  const handleSmartPasteValue = (rawVal) => {
    const res = applySmartApiKeyInModal(rawVal, { fromDirectInput: false });
    if (res.message) showToast(res.message, res.ok && res.matched ? 'success' : 'info');
  };
  smartPasteEl?.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text');
    if (text) {
      e.preventDefault();
      handleSmartPasteValue(text);
    } else {
      setTimeout(() => handleSmartPasteValue(smartPasteEl.value), 0);
    }
  });
  smartPasteEl?.addEventListener('change', (e) => {
    if (String(e.target.value || '').trim()) handleSmartPasteValue(e.target.value);
  });

  $('inputApiKey')?.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text');
    if (!text) return;
    const detected = parseAndDetectApiKey(text);
    if (detected.key && (detected.confident || text !== detected.key)) {
      e.preventDefault();
      const res = applySmartApiKeyInModal(text, { fromDirectInput: true });
      if (res.message && res.matched) showToast(res.message, 'success');
    }
  });

  $('inputApiKey')?.addEventListener('input', (e) => {
    const val = String(e.target.value || '').trim();
    if (aiDraft.provider === 'openai') {
      const targetUrl = normalizeBaseUrlKey($('inputApiBaseUrl')?.value || aiDraft.openaiBaseUrl);
      if (isValidBaseUrl(targetUrl)) {
        aiDraft.openaiBaseUrl = targetUrl;
        if (val) aiDraft.apiKeysByBaseUrl[targetUrl] = val;
        else delete aiDraft.apiKeysByBaseUrl[targetUrl];
      }
    } else if (aiDraft.provider !== 'mock') {
      aiDraft.apiKeys[aiDraft.provider] = val;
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
    if (aiDraft.provider === 'openai') {
      delete aiDraft.apiKeysByBaseUrl[aiDraft.openaiBaseUrl];
      if (appState.aiConfig.apiKeysByBaseUrl) delete appState.aiConfig.apiKeysByBaseUrl[aiDraft.openaiBaseUrl];
      if (isGroqBaseUrl(aiDraft.openaiBaseUrl)) {
        resetGroqModelCache();
        renderGroqQuickModelPills(GROQ_CURATED_FALLBACKS);
      }
    } else if (aiDraft.provider !== 'mock') {
      aiDraft.apiKeys[aiDraft.provider] = '';
      if (appState.aiConfig.apiKeys) appState.aiConfig.apiKeys[aiDraft.provider] = '';
    }
    appState.aiConfig.apiKey = resolveApiKeyForConfig(appState.aiConfig, { allowDirectFallback: false });
    renderApiKeyStatusBadge();
    saveState();
    renderAiStatusPill();
    showToast('已清除目前站點的 API Key', 'info');
  });
  document.querySelectorAll('[data-local-timeout]').forEach(btn => {
    btn.addEventListener('click', () => {
      const input = $('inputLocalTimeoutSec');
      if (input) input.value = String(normalizeLocalTimeoutSec(btn.dataset.localTimeout));
    });
  });
  $('btnSaveAiSettings').addEventListener('click', () => {
    const baseUrlRaw = $('inputApiBaseUrl').value.trim();
    const finalBaseUrl = (baseUrlRaw || 'https://api.openai.com/v1').replace(/\/+$/, '');
    if (aiDraft.provider === 'openai' && baseUrlRaw && !isValidBaseUrl(finalBaseUrl)) {
      showToast('API Base URL 必須以 https:// 開頭（本機僅限 http://localhost 或 http://127.0.0.1）', 'error');
      return;
    }
    const enteredKey = $('inputApiKey').value.trim();
    const enteredModel = $('inputApiModel').value.trim();
    const finalBaseKey = normalizeBaseUrlKey(finalBaseUrl);
    if (aiDraft.provider === 'openai') {
      if (enteredKey) aiDraft.apiKeysByBaseUrl[finalBaseKey] = enteredKey;
      else delete aiDraft.apiKeysByBaseUrl[finalBaseKey];
      aiDraft.modelsByBaseUrl[finalBaseKey] = enteredModel || defaultModelForBaseUrl(finalBaseKey);
      aiDraft.apiKeys.openai = '';
      aiDraft.modelsByProvider.openai = aiDraft.modelsByBaseUrl[finalBaseKey];
    } else if (aiDraft.provider !== 'mock') {
      aiDraft.apiKeys[aiDraft.provider] = enteredKey;
      aiDraft.modelsByProvider[aiDraft.provider] = enteredModel || defaultModelForProvider(aiDraft.provider);
    }
    aiDraft.apiKeysByBaseUrl = normalizeBaseUrlMap(aiDraft.apiKeysByBaseUrl);
    aiDraft.modelsByBaseUrl = normalizeBaseUrlMap(aiDraft.modelsByBaseUrl);
    const activeKey = aiDraft.provider === 'mock'
      ? ''
      : (aiDraft.provider === 'openai' ? (aiDraft.apiKeysByBaseUrl[finalBaseKey] || '') : (aiDraft.apiKeys[aiDraft.provider] || ''));
    const activeModel = aiDraft.provider === 'mock'
      ? appState.aiConfig.model
      : (aiDraft.provider === 'openai'
          ? (aiDraft.modelsByBaseUrl[finalBaseKey] || defaultModelForBaseUrl(finalBaseKey))
          : (aiDraft.modelsByProvider[aiDraft.provider] || defaultModelForProvider(aiDraft.provider)));

    appState.aiConfig = {
      provider: aiDraft.provider,
      baseUrl: finalBaseUrl,
      apiKey: activeKey,
      apiKeys: { ...aiDraft.apiKeys },
      apiKeysByBaseUrl: { ...aiDraft.apiKeysByBaseUrl },
      persistApiKey: $('togglePersistApiKey').checked,
      model: activeModel,
      modelsByProvider: { ...aiDraft.modelsByProvider },
      modelsByBaseUrl: { ...aiDraft.modelsByBaseUrl },
      temperature: Number($('inputTemperature').value) || 0.8,
      thinkingLevel: $('inputThinkingLevel').value || 'low',
      memoryWindow: Math.min(60, Math.max(6, Number($('inputMemoryWindow').value) || 20)),
      localTimeoutSec: normalizeLocalTimeoutSec($('inputLocalTimeoutSec')?.value),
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
    const safe = stripSensitiveKeys(JSON.parse(JSON.stringify(s)));
    downloadTextFile(`${s.title.replace(/[\\/:*?"<>|]/g, '_')}.json`, JSON.stringify(safe, null, 2), 'application/json');
    showToast('已匯出劇本 JSON 檔案', 'success');
  });

  $('btnExportMarkdown').addEventListener('click', () => {
    exportScriptAsMarkdown(getActiveScript(), Boolean($('toggleExportIncludeThinking')?.checked));
    showToast('已匯出可閱讀小說 .md 檔案', 'success');
  });

  $('btnBackupAllScripts').addEventListener('click', () => {
    appState.scripts.forEach(s => syncActiveActFromScript(s));
    const payload = { type: 'script-simulator-backup', version: 1, exportedAt: new Date().toISOString(), scripts: stripSensitiveKeys(JSON.parse(JSON.stringify(appState.scripts))) };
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


  // Smart Import (Arbitrary Text AI Conversion + External Prompt Copy + JSON Paste)
  let pendingSmartImportScript = null;
  const renderSmartImportPreview = (scriptObj) => {
    const box = $('smartImportPreview');
    const meta = $('smartImportPreviewMeta');
    const body = $('smartImportPreviewBody');
    if (!box || !meta || !body) return;
    pendingSmartImportScript = scriptObj;
    const chars = Array.isArray(scriptObj.characters) ? scriptObj.characters : [];
    const clues = Array.isArray(scriptObj.clues) ? scriptObj.clues : [];
    const opening = scriptObj.acts?.[0]?.messages?.[0]?.content || '';
    meta.textContent = `${chars.length} 位角色 · ${clues.length} 條線索`;
    const charNames = chars.slice(0, 6).map(c => `${c.avatar || ''} ${c.name}`).join('、') + (chars.length > 6 ? '…' : '');
    body.innerHTML = [
      `<div><span class="font-semibold">標題：</span>${escapeHtml(scriptObj.title || '')}</div>`,
      `<div><span class="font-semibold">角色：</span>${escapeHtml(charNames || '（無）')}</div>`,
      scriptObj.setting ? `<div><span class="font-semibold">世界觀：</span>${escapeHtml(scriptObj.setting.slice(0, 120))}${scriptObj.setting.length > 120 ? '…' : ''}</div>` : '',
      opening ? `<div><span class="font-semibold">開場白：</span>${escapeHtml(opening.slice(0, 100))}${opening.length > 100 ? '…' : ''}</div>` : ''
    ].filter(Boolean).join('');
    box.classList.remove('hidden');
  };
  const clearSmartImportPreview = () => {
    pendingSmartImportScript = null;
    $('smartImportPreview')?.classList.add('hidden');
  };

  $('btnCopyImportPrompt')?.addEventListener('click', async () => {
    const rawText = ($('inputSmartImportText')?.value || '').trim();
    const promptText = buildExternalImportPrompt(rawText);
    try {
      await copyTextToClipboard(promptText);
      showToast(rawText ? '已複製含原始設定的轉檔提示詞，可直接貼給外部 AI' : '已複製轉檔提示詞，請貼給外部 AI 並附上你的設定', 'success');
    } catch {
      showToast('複製失敗，請確認瀏覽器剪貼簿權限', 'warn');
    }
  });

  $('btnSmartImportJson')?.addEventListener('click', () => {
    const rawText = ($('inputSmartImportText')?.value || '').trim();
    if (!rawText) { showToast('請先貼上外部 AI 產生的 JSON 內容', 'warn'); return; }
    try {
      const parsed = extractJsonFromAiReply(rawText);
      const scriptObj = convertParsedImportToScript(parsed);
      renderSmartImportPreview(scriptObj);
      showToast('已讀取 JSON，請確認預覽後點「確認匯入為新劇本」', 'success');
    } catch (err) {
      showToast(`JSON 解析失敗：${err.message}`, 'error');
    }
  });

  $('btnSmartImportAi')?.addEventListener('click', async () => {
    const rawText = ($('inputSmartImportText')?.value || '').trim();
    if (!rawText) { showToast('請先貼上要轉換的劇本或人物設定文字', 'warn'); return; }
    if (appState.aiConfig.provider === 'mock') {
      showToast('目前為模擬模式，請先設定真實 AI 金鑰，或改用「複製外部轉檔提示詞」', 'warn');
      return;
    }
    const btn = $('btnSmartImportAi');
    if (btn) btn.disabled = true;
    showToast('正在請 AI 解析設定並轉成標準劇本格式...', 'info');
    try {
      const prompt = buildInternalImportPrompt(rawText);
      const rawReply = await requestSingleTurnPrompt(prompt, 'AI 轉檔匯入劇本', 0.3);
      const parsed = extractJsonFromAiReply(rawReply);
      const scriptObj = convertParsedImportToScript(parsed);
      renderSmartImportPreview(scriptObj);
      showToast('AI 轉檔完成，請確認預覽後匯入', 'success');
    } catch (err) {
      showToast(`AI 解析失敗：${err?.message || '請稍後再試'}`, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  $('btnCancelSmartImport')?.addEventListener('click', () => {
    clearSmartImportPreview();
  });

  $('btnConfirmSmartImport')?.addEventListener('click', () => {
    if (!pendingSmartImportScript) return;
    const imported = pendingSmartImportScript;
    abortActiveGeneration();
    appState.scripts.unshift(imported);
    appState.activeScriptId = imported.id;
    saveState();
    clearSmartImportPreview();
    if ($('inputSmartImportText')) $('inputSmartImportText').value = '';
    renderAll();
    renderScriptManagerList();
    closeModal('modalScriptManager');
    showToast(`已匯入新劇本：${imported.title}`, 'success');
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
      setPendingCloudPull({ pulled, plan, mode: 'merge', resolutions });
      renderCloudPullModal();
      openModal('modalCloudPull');
    } catch (err) {
      showToast(err.message || '從雲端拉回失敗', 'error');
    } finally {
      setCloudButtonsBusy(false);
    }
  });

  $('modalCloudPull')?.addEventListener('click', (e) => {
    if (!getPendingCloudPull()) return;
    const modeBtn = e.target.closest('[data-cloud-pull-mode]');
    if (modeBtn) {
      getPendingCloudPull().mode = modeBtn.dataset.cloudPullMode === 'overwrite' ? 'overwrite' : 'merge';
      renderCloudPullModal();
      return;
    }
    const bulkBtn = e.target.closest('[data-cloud-bulk-choice]');
    if (bulkBtn) {
      const pick = bulkBtn.dataset.cloudBulkChoice === 'local' ? 'local' : 'cloud';
      getPendingCloudPull().plan.conflicts.forEach(cf => { getPendingCloudPull().resolutions[cf.id] = pick; });
      renderCloudPullModal();
      return;
    }
    const pickBtn = e.target.closest('[data-cloud-conflict-id]');
    if (pickBtn) {
      const cid = pickBtn.dataset.cloudConflictId;
      const pick = pickBtn.dataset.cloudConflictPick === 'local' ? 'local' : 'cloud';
      getPendingCloudPull().resolutions[cid] = pick;
      renderCloudPullModal();
    }
  });

  $('btnConfirmCloudPull')?.addEventListener('click', () => {
    if (!getPendingCloudPull()) return;
    const { pulled, mode, resolutions } = getPendingCloudPull();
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
    if (pulled.source === 'kv') {
      if (!appState.kvSync || typeof appState.kvSync !== 'object') {
        appState.kvSync = { lastSyncedAt: '', persistCode: false, backupAcknowledged: true };
      }
      appState.kvSync.lastSyncedAt = pulled.updatedAt || new Date().toISOString();
    } else {
      appState.cloudSync.gistId = pulled.gistId;
      appState.cloudSync.lastSyncedAt = pulled.updatedAt || new Date().toISOString();
    }
    setPendingCloudPull(null);
    clearStorageLoadError();
    renderStorageErrorBanner();
    saveState();
    renderAll();
    renderScriptManagerList();
    closeModal('modalCloudPull');
    showToast(toastMsg, 'success');
  });

  // Cloudflare Worker + KV Encrypted Sync Code bindings
  let kvTurnstileToken = '';
  let kvTurnstileWidgetId = null;
  const ensureKvTurnstileMounted = async () => {
    const wrap = $('kvSyncTurnstileWrap');
    const slot = $('kvSyncTurnstileWidget');
    if (!wrap || !slot) return;
    if (!isTurnstileEnabled()) {
      wrap.classList.add('hidden');
      return;
    }
    wrap.classList.remove('hidden');
    if (kvTurnstileWidgetId !== null) return;
    try {
      const mounted = await mountTurnstileWidget(slot, {
        theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
        onToken: (tok) => { kvTurnstileToken = tok; },
        onExpired: () => { kvTurnstileToken = ''; },
        onError: () => { kvTurnstileToken = ''; }
      });
      kvTurnstileWidgetId = mounted.widgetId;
    } catch (err) {
      showToast(err?.message || '人機驗證載入失敗', 'warn');
    }
  };
  $('btnScriptManager')?.addEventListener('click', () => { ensureKvTurnstileMounted(); });

  const syncKvInputsToState = () => {
    const code = ($('inputKvSyncCode')?.value || '').trim();
    const persist = Boolean($('togglePersistKvSyncCode')?.checked);
    const ack = Boolean($('toggleKvSyncAck')?.checked);
    if (!appState.kvSync || typeof appState.kvSync !== 'object') {
      appState.kvSync = { lastSyncedAt: '', persistCode: persist, backupAcknowledged: ack };
    }
    appState.kvSync.persistCode = persist;
    appState.kvSync.backupAcknowledged = ack;
    setKvSyncCode(code, persist);
    return { code, persist, ack };
  };

  $('inputKvSyncCode')?.addEventListener('change', () => { syncKvInputsToState(); saveState(); });
  $('togglePersistKvSyncCode')?.addEventListener('change', () => { syncKvInputsToState(); saveState(); });
  $('toggleKvSyncAck')?.addEventListener('change', () => { syncKvInputsToState(); saveState(); });

  $('btnGenerateKvSyncCode')?.addEventListener('click', async () => {
    const codeEl = $('inputKvSyncCode');
    const ackEl = $('toggleKvSyncAck');
    const existingCode = (codeEl?.value || '').trim();
    if (existingCode) {
      const step1 = await openConfirm(
        '確認產生新同步碼（1 / 3）',
        '目前輸入框已有同步碼。產生新同步碼會直接覆蓋目前欄位，且新同步碼無法找回舊同步碼的雲端存檔。確定要繼續嗎？',
        '了解風險，繼續（1/3）'
      );
      if (!step1) return;

      const step2 = await openConfirm(
        '確認已備份舊同步碼（2 / 3）',
        '你確定已經將原本的同步碼複製並妥善保存到備忘錄或密碼管理器了嗎？一旦覆蓋且未備份，舊雲端存檔將永久無法取回。',
        '我已備份舊碼（2/3）'
      );
      if (!step2) return;

      const step3 = await openConfirm(
        '最後確認替換同步碼（3 / 3）',
        '這是最後一次確認：按下後將立刻產生全新的同步碼並覆蓋目前欄位。確定執行嗎？',
        '確定產生新同步碼（3/3）'
      );
      if (!step3) return;
    }
    try {
      const nextCode = generateSyncCode();
      if (codeEl) {
        codeEl.value = nextCode;
        codeEl.type = 'text';
      }
      const toggleBtn = $('btnToggleKvSyncCodeVisible');
      if (toggleBtn) toggleBtn.textContent = '隱藏';
      if (ackEl) ackEl.checked = false;
      syncKvInputsToState();
      appState.kvSync.lastSyncedAt = '';
      saveState();
      renderCloudSyncSection();
      showToast('已產生新同步碼，請立刻複製備份並勾選確認警語', 'warn');
    } catch (err) {
      showToast(err?.message || '產生同步碼失敗', 'error');
    }
  });

  $('btnToggleKvSyncCodeVisible')?.addEventListener('click', () => {
    const codeEl = $('inputKvSyncCode');
    const btn = $('btnToggleKvSyncCodeVisible');
    if (!codeEl || !btn) return;
    const nextShow = codeEl.type === 'password';
    codeEl.type = nextShow ? 'text' : 'password';
    btn.textContent = nextShow ? '隱藏' : '顯示';
  });

  $('btnCopyKvSyncCode')?.addEventListener('click', async () => {
    const code = ($('inputKvSyncCode')?.value || '').trim();
    if (!code) { showToast('尚未輸入或產生同步碼', 'warn'); return; }
    try {
      await copyTextToClipboard(code);
      showToast('已複製同步碼，請妥善存進備忘錄或密碼管理器', 'success');
    } catch {
      showToast('複製失敗，請點「顯示」後手動選取複製', 'warn');
    }
  });

  $('btnClearKvSyncCode')?.addEventListener('click', () => {
    const codeEl = $('inputKvSyncCode');
    if (codeEl) codeEl.value = '';
    clearKvSyncCode();
    if (appState.kvSync) {
      appState.kvSync.lastSyncedAt = '';
      appState.kvSync.backupAcknowledged = false;
    }
    saveState();
    renderCloudSyncSection();
    showToast('已清除本機記錄的同步碼（不影響雲端存檔）', 'info');
  });

  const setKvButtonsBusy = (busy) => {
    ['btnKvSyncPush', 'btnKvSyncPull', 'btnKvSyncDelete'].forEach(id => {
      const b = $(id);
      if (b) b.disabled = busy;
    });
  };

  $('btnKvSyncPush')?.addEventListener('click', async () => {
    const { code, ack } = syncKvInputsToState();
    if (!code) { showToast('請先貼上同步碼，或點「產生新同步碼」', 'warn'); return; }
    if (!ack) {
      showToast('請先勾選「我已自行備份這組同步碼」確認警語後再上傳', 'warn');
      return;
    }
    setKvButtonsBusy(true);
    try {
      const expectedUpdatedAt = appState.kvSync?.lastSyncedAt || '';
      let res = await pushToKvSync({
        syncCode: code,
        state: appState,
        expectedUpdatedAt,
        force: false,
        turnstileToken: kvTurnstileToken,
        requireTurnstile: isTurnstileEnabled()
      });
      if (res.conflict) {
        const cloudTime = formatSyncTimestamp(res.cloudUpdatedAt);
        const okOverwrite = await openConfirm(
          '偵測到雲端已有較新存檔',
          `雲端版本更新時間：${cloudTime}（共 ${res.cloudScriptCount} 部劇本）。\n直接覆蓋將會取代雲端較新進度；建議先點「取消」並按「從雲端拉回」進行智慧合併。\n\n確定仍要以本機進度強制覆蓋雲端嗎？`,
          '強制覆蓋雲端'
        );
        if (!okOverwrite) return;
        res = await pushToKvSync({
          syncCode: code,
          state: appState,
          expectedUpdatedAt,
          force: true,
          turnstileToken: kvTurnstileToken,
          requireTurnstile: isTurnstileEnabled()
        });
      }
      if (res.ok) {
        appState.kvSync.lastSyncedAt = res.updatedAt;
        saveState();
        renderCloudSyncSection();
        showToast(`已加密上傳 ${res.scriptCount} 部劇本（90 天內有效，不含 API Key）`, 'success');
      }
    } catch (err) {
      showToast(err?.message || '加密上傳雲端失敗', 'error');
    } finally {
      kvTurnstileToken = '';
      resetTurnstileWidget(kvTurnstileWidgetId);
      setKvButtonsBusy(false);
    }
  });

  $('btnKvSyncPull')?.addEventListener('click', async () => {
    const { code } = syncKvInputsToState();
    if (!code) { showToast('請先貼上同步碼再從雲端拉回', 'warn'); return; }
    setKvButtonsBusy(true);
    try {
      const pulled = await pullFromKvSync({ syncCode: code });
      const plan = planCloudMerge(appState.scripts, pulled.scripts);
      const resolutions = {};
      plan.conflicts.forEach(cf => { resolutions[cf.id] = cf.defaultChoice; });
      setPendingCloudPull({ pulled, plan, mode: 'merge', resolutions });
      renderCloudPullModal();
      openModal('modalCloudPull');
    } catch (err) {
      showToast(err?.message || '從雲端拉回失敗', 'error');
    } finally {
      setKvButtonsBusy(false);
    }
  });

  $('btnKvSyncDelete')?.addEventListener('click', async () => {
    const { code } = syncKvInputsToState();
    if (!code) { showToast('請先輸入要清除的同步碼', 'warn'); return; }
    const step1 = await openConfirm(
      '清除雲端存檔確認（1 / 3）',
      '這將永久刪除 Cloudflare 雲端上對應此同步碼的加密備份（不會刪除你目前裝置本機的劇本）。確定要繼續嗎？',
      '了解風險，繼續（1/3）'
    );
    if (!step1) return;

    const step2 = await openConfirm(
      '再次確認刪除雲端備份（2 / 3）',
      '刪除後其他裝置將無法再透過這組同步碼拉回雲端存檔，且無法復原。確定要繼續嗎？',
      '確認不需此雲端備份（2/3）'
    );
    if (!step2) return;

    const step3 = await openConfirm(
      '最後確認永久清除（3 / 3）',
      '這是最後一次確認：按下後將立刻永久刪除雲端上的加密存檔。確定執行嗎？',
      '永久清除雲端（3/3）'
    );
    if (!step3) return;
    setKvButtonsBusy(true);
    try {
      await deleteKvSync({ syncCode: code });
      appState.kvSync.lastSyncedAt = '';
      saveState();
      renderCloudSyncSection();
      showToast('已永久清除雲端加密存檔', 'success');
    } catch (err) {
      showToast(err?.message || '清除雲端存檔失敗', 'error');
    } finally {
      setKvButtonsBusy(false);
    }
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
    // In-Page Issue Report Modal (Mode A: Cloudflare Worker proxy, Mode B: automatic GitHub Issues fallback)
  const setIssueFeedback = (type, htmlMsg) => {
    const box = $('issueReportFeedback');
    if (!box) return;
    if (!htmlMsg) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    const toneCls = type === 'success'
      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
      : type === 'warn'
        ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
        : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300';
    box.className = `rounded-xl border px-3 py-2 text-xs leading-relaxed ${toneCls}`;
    box.innerHTML = htmlMsg;
  };

  let issueTurnstileToken = '';
  let issueTurnstileWidgetId = null;
  const ensureIssueTurnstileMounted = async () => {
    const wrap = $('issueTurnstileWrap');
    const slot = $('issueTurnstileWidget');
    if (!wrap || !slot) return;
    if (!isTurnstileEnabled()) {
      wrap.classList.add('hidden');
      return;
    }
    wrap.classList.remove('hidden');
    if (issueTurnstileWidgetId !== null) {
      issueTurnstileToken = '';
      resetTurnstileWidget(issueTurnstileWidgetId);
      return;
    }
    try {
      const mounted = await mountTurnstileWidget(slot, {
        theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
        onToken: (tok) => { issueTurnstileToken = tok; },
        onExpired: () => { issueTurnstileToken = ''; },
        onError: () => { issueTurnstileToken = ''; }
      });
      issueTurnstileWidgetId = mounted.widgetId;
    } catch (err) {
      setIssueFeedback('warn', escapeHtml(err?.message || '人機驗證元件載入失敗，請改用 GitHub 連結送出。'));
    }
  };

  $('btnIssueReport')?.addEventListener('click', () => {
    setIssueFeedback('', '');
    openModal('modalIssueReport');
    ensureIssueTurnstileMounted();
    setTimeout(() => $('inputIssueTitle')?.focus(), 30);
  });

  $('btnCopyIssueDiag')?.addEventListener('click', async () => {
    const diag = collectSafeDiagnostics(appState);
    const md = formatIssueMarkdown({
      category: $('inputIssueCategory')?.value || 'bug',
      description: $('inputIssueDesc')?.value || '（請補充問題說明）',
      contact: $('inputIssueContact')?.value || '',
      diagnostics: diag,
      includeDiagnostics: true
    });
    try {
      await navigator.clipboard.writeText(md);
      showToast('已複製去敏診斷資訊', 'success');
    } catch {
      showToast('複製失敗，請手動選取內容', 'warn');
    }
  });

  $('btnSubmitIssueReport')?.addEventListener('click', async () => {
    const submitBtn = $('btnSubmitIssueReport');
    if (!submitBtn || submitBtn.disabled) return;
    setIssueFeedback('', '');
    const originalText = submitBtn.textContent;
    submitBtn.disabled = true;
    submitBtn.textContent = '送出中...';
    try {
      const result = await submitIssueReport({
        category: $('inputIssueCategory')?.value || 'bug',
        title: $('inputIssueTitle')?.value || '',
        description: $('inputIssueDesc')?.value || '',
        contact: $('inputIssueContact')?.value || '',
        includeDiagnostics: Boolean($('toggleIssueDiagnostics')?.checked),
        honeypot: $('inputIssueWebsite')?.value || '',
        turnstileToken: issueTurnstileToken,
        requireTurnstile: isTurnstileEnabled(),
        state: appState
      });
      if (result.validationError) {
        setIssueFeedback('error', escapeHtml(result.validationError));
        return;
      }
      if (result.ok) {
        const numLabel = result.issueNumber ? `（#${escapeHtml(String(result.issueNumber))}）` : '';
        const linkHtml = result.issueUrl
          ? ` <a href="${escapeHtml(result.issueUrl)}" target="_blank" rel="noopener noreferrer" class="underline font-medium">查看 Issue</a>`
          : '';
        setIssueFeedback('success', `已成功送出至 GitHub Issues${numLabel}！${linkHtml}`);
        if ($('inputIssueTitle')) $('inputIssueTitle').value = '';
        if ($('inputIssueDesc')) $('inputIssueDesc').value = '';
        showToast('問題回報已送出', 'success');
      } else if (result.fallbackUrl) {
        const reasonHint = result.reason === 'no_endpoint'
          ? '尚未設定中繼端點，已為你準備好預填內容的 GitHub Issue 連結：'
          : `站內直寄暫時無法連線（${escapeHtml(result.reason || '未知錯誤')}），請改用預填連結送出：`;
        setIssueFeedback(
          'warn',
          `${reasonHint} <a href="${escapeHtml(result.fallbackUrl)}" target="_blank" rel="noopener noreferrer" class="underline font-semibold">開啟 GitHub 送出</a>`
        );
      }
    } finally {
      issueTurnstileToken = '';
      resetTurnstileWidget(issueTurnstileWidgetId);
      submitBtn.disabled = false;
      submitBtn.textContent = originalText;
    }
  });

  const closableModals = ['modalCharacter', 'modalAiSettings', 'modalScriptManager', 'modalUiSettings', 'modalQuickClue', 'modalNewAct', 'modalRenameAct', 'modalCrossActSearch', 'modalIssueReport'];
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
  $('btnConfirmCancel').addEventListener('click', () => closeConfirm(false));
  $('btnConfirmOk').addEventListener('click', () => {
    const cb = runtime.confirmCallback;
    closeConfirm(true);
    cb?.();
  });
}
export function syncViewportHeight() {
  const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  if (h && h > 0) document.documentElement.style.setProperty('--app-height', `${Math.round(h)}px`);
}
export function renderStorageErrorBanner() {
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
export function bindStorageRecoveryEvents() {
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
