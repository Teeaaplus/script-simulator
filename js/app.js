// App entry point: imports the UI modules and wires the bootstrap.
// Rendering lives in js/ui/render.js, event bindings in js/ui/bindings.js,
// modals in js/ui/feedback.js / model-guide.js / avatar-picker.js /
// ai-settings.js, shared DOM helpers in js/ui/dom.js.
import { setStorageHooks, loadState, flushPendingSave } from './storage.js';
import { setExportHooks } from './export.js';
import { setTimelineHooks } from './timeline.js';
import { setEngineHooks, abortActiveGeneration } from './story-engine.js';
import { showToast, openConfirm } from './ui/feedback.js';
import {
  renderMessages,
  renderSnapshots,
  renderAll,
  renderPlotTab,
  renderCharactersTab,
  renderInputModeButtons,
  applyThemeAndFont,
  scrollToBottom
} from './ui/render.js';
import {
  bindEvents,
  syncViewportHeight,
  renderStorageErrorBanner,
  bindStorageRecoveryEvents
} from './ui/bindings.js';

// =========================================================
// BOOTSTRAP
// =========================================================

window.addEventListener('resize', syncViewportHeight);
window.addEventListener('orientationchange', () => setTimeout(syncViewportHeight, 120));
window.visualViewport?.addEventListener('resize', syncViewportHeight);



window.addEventListener('DOMContentLoaded', () => {
  // 關閉分頁前把 debounce 中未寫出的儲存立即寫出，避免最後幾字遺失。
  // pagehide 是主要路徑（行動版也可靠），beforeunload 當備援；兩者都呼叫
  // flushPendingSave，第二次是 no-op。
  window.addEventListener('pagehide', () => flushPendingSave());
  window.addEventListener('beforeunload', () => flushPendingSave());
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
