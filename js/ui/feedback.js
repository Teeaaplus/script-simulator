// Toast / modal / confirm primitives and the app favicon.
// Owns the isCreatingNewAct guard (modalNewAct cannot be closed while a
// new act is being created).
import { $, focusAndSelect } from './dom.js';
import { closeModelGuidePopover } from './model-guide.js';
import { runtime, sanitizeHexColor } from '../state.js';

let creatingNewAct = false;

export function isCreatingNewAct() { return creatingNewAct; }

export function setCreatingNewAct(v) { creatingNewAct = !!v; }

export function showToast(message, type = 'info') {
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

export function openModal(id) {
  const m = $(id);
  if (m) {
    m.classList.remove('hidden');
    m.classList.add('flex');
  }
}

export function closeModal(id) {
  if (id === 'modalNewAct' && creatingNewAct) return;
  const m = $(id);
  if (m) {
    m.classList.add('hidden');
    m.classList.remove('flex');
  }
  if (id === 'modalAiSettings') closeModelGuidePopover();
}

export function openConfirm(title, message, onConfirmOrLabel) {
  if (typeof runtime.confirmCancelResolver === 'function') {
    const prevCancel = runtime.confirmCancelResolver;
    runtime.confirmCancelResolver = null;
    prevCancel();
  }
  $('confirmTitle').textContent = title;
  $('confirmMessage').textContent = message;
  const okBtn = $('btnConfirmOk');

  if (typeof onConfirmOrLabel === 'function') {
    if (okBtn) okBtn.textContent = '確認';
    runtime.confirmCallback = onConfirmOrLabel;
    runtime.confirmCancelResolver = null;
    openModal('modalConfirm');
    return;
  }

  if (okBtn) {
    okBtn.textContent = (typeof onConfirmOrLabel === 'string' && onConfirmOrLabel.trim())
      ? onConfirmOrLabel.trim()
      : '確認';
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      runtime.confirmCancelResolver = null;
      resolve(val);
    };
    runtime.confirmCallback = () => finish(true);
    runtime.confirmCancelResolver = () => finish(false);
    openModal('modalConfirm');
  });
}

// Lucide 改由 js/vendor/lucide.min.js 本地載入，不再依賴 CDN；但檔案若被刪或
// 載入失敗，裸呼叫 lucide.createIcons() 仍會拋 ReferenceError，中斷 renderAll，
// 整個 UI 停在半途。集中在這裡防呆，沒載到就跳過。
export function refreshIcons() {
  if (typeof lucide !== 'undefined' && lucide && typeof lucide.createIcons === 'function') lucide.createIcons();
}

export function closeConfirm(accepted = false) {
  closeModal('modalConfirm');
  runtime.confirmCallback = null;
  const okBtn = $('btnConfirmOk');
  if (okBtn) okBtn.textContent = '確認';
  const cancelResolver = runtime.confirmCancelResolver;
  runtime.confirmCancelResolver = null;
  if (!accepted && typeof cancelResolver === 'function') {
    cancelResolver();
  }
}

export function openQuickClueModal(initialText = '') {
  const input = $('inputQuickClueText');
  if (!input) return;
  input.value = String(initialText || '').trim().slice(0, 300);
  openModal('modalQuickClue');
  focusAndSelect(input);
}

export function updateAppFavicon(accentHex) {
  const link = $('appFavicon');
  if (!link) return;
  const color = sanitizeHexColor(accentHex, '#6366f1');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="${color}"/><g transform="translate(14 14) scale(1.5)" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z"/><path d="M16 8 2 22"/><path d="M17.5 15H9"/></g></svg>`;
  link.setAttribute('href', `data:image/svg+xml,${encodeURIComponent(svg)}`);
}
