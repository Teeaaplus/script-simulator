// Shared on-demand Cloudflare Turnstile helper for Issue Reporting and Cloud Sync.
// Setup:
// 1. In Cloudflare Dashboard -> Turnstile -> Add widget (Managed mode recommended).
//    Add hostnames: teeaaplus.github.io (and localhost if testing locally).
// 2. Paste the public Site Key below. Leave empty ('') to keep Turnstile disabled.
export const TURNSTILE_SITE_KEY = '0x4AAAAAAGr7VdyIPRgrogQw';

const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let scriptLoadPromise = null;

export function isTurnstileEnabled(siteKey = TURNSTILE_SITE_KEY) {
  return String(siteKey || '').trim().length > 0;
}

export function loadTurnstileScript({ doc = (typeof document !== 'undefined' ? document : null), win = (typeof window !== 'undefined' ? window : null) } = {}) {
  if (win?.turnstile && typeof win.turnstile.render === 'function') {
    return Promise.resolve(win.turnstile);
  }
  if (!doc || !win) {
    return Promise.reject(new Error('目前環境不支援載入 Turnstile 驗證腳本'));
  }
  if (scriptLoadPromise) return scriptLoadPromise;

  scriptLoadPromise = new Promise((resolve, reject) => {
    const existing = doc.querySelector(`script[src^="${TURNSTILE_SCRIPT_SRC.split('?')[0]}"]`);
    if (existing) {
      if (win.turnstile && typeof win.turnstile.render === 'function') {
        resolve(win.turnstile);
        return;
      }
      existing.addEventListener('load', () => resolve(win.turnstile), { once: true });
      existing.addEventListener('error', () => {
        scriptLoadPromise = null;
        reject(new Error('無法載入 Cloudflare Turnstile 驗證元件，請檢查網路連線或內容封鎖設定'));
      }, { once: true });
      return;
    }

    const script = doc.createElement('script');
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (win.turnstile && typeof win.turnstile.render === 'function') {
        resolve(win.turnstile);
      } else {
        scriptLoadPromise = null;
        reject(new Error('Cloudflare Turnstile 初始化失敗'));
      }
    };
    script.onerror = () => {
      scriptLoadPromise = null;
      reject(new Error('無法載入 Cloudflare Turnstile 驗證元件，請檢查網路連線或內容封鎖設定'));
    };
    doc.head.appendChild(script);
  });

  return scriptLoadPromise;
}

export async function mountTurnstileWidget(containerEl, {
  siteKey = TURNSTILE_SITE_KEY,
  theme = 'auto',
  onToken = null,
  onExpired = null,
  onError = null
} = {}) {
  const cleanKey = String(siteKey || '').trim();
  if (!cleanKey || !containerEl) {
    return { enabled: false, widgetId: null };
  }
  const api = await loadTurnstileScript();
  containerEl.innerHTML = '';
  const widgetId = api.render(containerEl, {
    sitekey: cleanKey,
    theme,
    callback: (token) => { if (typeof onToken === 'function') onToken(String(token || '')); },
    'expired-callback': () => { if (typeof onExpired === 'function') onExpired(); },
    'error-callback': () => { if (typeof onError === 'function') onError(); }
  });
  return { enabled: true, widgetId };
}

export function resetTurnstileWidget(widgetId, win = (typeof window !== 'undefined' ? window : null)) {
  if (widgetId === null || widgetId === undefined) return;
  try {
    win?.turnstile?.reset?.(widgetId);
  } catch { /* ignore */ }
}

export function removeTurnstileWidget(widgetId, win = (typeof window !== 'undefined' ? window : null)) {
  if (widgetId === null || widgetId === undefined) return;
  try {
    win?.turnstile?.remove?.(widgetId);
  } catch { /* ignore */ }
}
