// In-page issue reporting with Cloudflare Worker proxy (Mode A)
// and automatic fallback to pre-filled GitHub Issues URL (Mode B).

export const GITHUB_REPO_SLUG = 'Teeaaplus/script-simulator';

// Paste your deployed Cloudflare Worker URL here (e.g. 'https://script-sim-issues.your-name.workers.dev').
// Leave empty ('') to automatically fall back to opening a pre-filled GitHub Issue page (Mode B).
export const ISSUE_REPORT_ENDPOINT = 'https://issue-proxy.ragnarune-online.workers.dev';

export const ISSUE_CATEGORIES = {
  bug: { label: 'Bug 錯誤', prefix: '[Bug]', githubLabel: 'bug' },
  feature: { label: '功能建議', prefix: '[建議]', githubLabel: 'enhancement' },
  ui: { label: '介面與體驗', prefix: '[UI]', githubLabel: 'ui' },
  other: { label: '其他回饋', prefix: '[回饋]', githubLabel: 'feedback' }
};

export function redactPotentialSecrets(text) {
  return String(text || '')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_KEY]')
    .replace(/\b(sk-[a-zA-Z0-9_-]{12,}|gsk_[a-zA-Z0-9_-]{12,}|xai-[a-zA-Z0-9_-]{12,}|ghp_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,})\b/g, '[REDACTED_KEY]');
}

export function collectSafeDiagnostics(state, env = {}) {
  const cfg = state?.aiConfig || {};
  const prefs = state?.uiPrefs || {};
  const baseUrl = String(cfg.baseUrl || '').trim();
  const isLocal = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(baseUrl);
  const endpointKind = cfg.provider === 'openai'
    ? (isLocal ? 'local' : 'cloud-openai-compatible')
    : (cfg.provider || 'mock');

  const nav = env.navigator || (typeof navigator !== 'undefined' ? navigator : null);
  const win = env.window || (typeof window !== 'undefined' ? window : null);

  return {
    theme: prefs.surfacePreset || state?.theme || 'unknown',
    provider: cfg.provider || 'mock',
    endpointKind,
    model: cfg.provider === 'mock' ? 'mock' : (cfg.model || 'unset'),
    viewport: win ? `${win.innerWidth || 0}x${win.innerHeight || 0}` : 'unknown',
    userAgent: nav?.userAgent ? String(nav.userAgent).slice(0, 180) : 'unknown',
    timestamp: new Date().toISOString()
  };
}

export function formatIssueMarkdown({ category = 'bug', description = '', contact = '', diagnostics = null, includeDiagnostics = true }) {
  const cat = ISSUE_CATEGORIES[category] || ISSUE_CATEGORIES.bug;
  const lines = [
    `### 回報類型`,
    cat.label,
    '',
    `### 問題說明`,
    redactPotentialSecrets(String(description || '').trim())
  ];

  const safeContact = redactPotentialSecrets(String(contact || '').trim()).slice(0, 80);
  if (safeContact) {
    lines.push('', '### 聯絡方式 / 稱呼', safeContact);
  }

  if (includeDiagnostics && diagnostics) {
    lines.push(
      '',
      '### 環境診斷資訊（已自動去敏，不含金鑰與劇本內容）',
      `- 主題：\`${diagnostics.theme}\``,
      `- 引擎：\`${diagnostics.provider}\` (${diagnostics.endpointKind})`,
      `- 模型：\`${diagnostics.model}\``,
      `- 視口：\`${diagnostics.viewport}\``,
      `- 瀏覽器：\`${diagnostics.userAgent}\``,
      `- 時間：\`${diagnostics.timestamp}\``
    );
  }

  return lines.join('\n');
}

export function buildPrefilledGithubIssueUrl({ category = 'bug', title = '', description = '', contact = '', diagnostics = null, includeDiagnostics = true }) {
  const cat = ISSUE_CATEGORIES[category] || ISSUE_CATEGORIES.bug;
  const cleanTitle = redactPotentialSecrets(String(title || '').trim()).slice(0, 120);
  const fullTitle = cleanTitle.startsWith('[') ? cleanTitle : `${cat.prefix} ${cleanTitle}`.trim();
  const body = formatIssueMarkdown({ category, description, contact, diagnostics, includeDiagnostics });
  const params = new URLSearchParams({
    title: fullTitle,
    body,
    labels: cat.githubLabel
  });
  return `https://github.com/${GITHUB_REPO_SLUG}/issues/new?${params.toString()}`;
}

export async function submitIssueReport({
  category = 'bug',
  title = '',
  description = '',
  contact = '',
  includeDiagnostics = true,
  honeypot = '',
  turnstileToken = '',
  requireTurnstile = false,
  state = null,
  fetchImpl = (typeof fetch === 'function' ? fetch : null),
  endpoint = ISSUE_REPORT_ENDPOINT,
  timeoutMs = 15000
} = {}) {
  const cleanTitle = String(title || '').trim();
  const cleanDesc = String(description || '').trim();
  if (cleanTitle.length < 2) {
    return { ok: false, validationError: '請填寫簡短的問題標題（至少 2 個字）。' };
  }
  if (cleanDesc.length < 5) {
    return { ok: false, validationError: '請補充問題說明或重現步驟（至少 5 個字）。' };
  }
  const cleanTurnstile = String(turnstileToken || '').trim();
  if (requireTurnstile && !cleanTurnstile) {
    return { ok: false, validationError: '請先完成人機驗證再送出回報。' };
  }

  const diagnostics = includeDiagnostics ? collectSafeDiagnostics(state) : null;
  const fallbackUrl = buildPrefilledGithubIssueUrl({
    category,
    title: cleanTitle,
    description: cleanDesc,
    contact,
    diagnostics,
    includeDiagnostics
  });

  const targetEndpoint = String(endpoint || '').trim();
  if (!targetEndpoint || !/^https?:\/\//i.test(targetEndpoint) || typeof fetchImpl !== 'function') {
    return { ok: false, mode: 'fallback', reason: 'no_endpoint', fallbackUrl, diagnostics };
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(targetEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category,
        title: redactPotentialSecrets(cleanTitle).slice(0, 120),
        description: redactPotentialSecrets(cleanDesc).slice(0, 2000),
        contact: redactPotentialSecrets(String(contact || '').trim()).slice(0, 80),
        diagnostics,
        website: String(honeypot || ''),
        turnstileToken: cleanTurnstile
      }),
      signal: controller?.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        mode: 'fallback',
        reason: data?.error || `HTTP ${res.status}`,
        fallbackUrl,
        diagnostics
      };
    }
    return {
      ok: true,
      mode: 'worker',
      issueNumber: data.issueNumber || null,
      issueUrl: data.issueUrl || `https://github.com/${GITHUB_REPO_SLUG}/issues`
    };
  } catch (err) {
    return {
      ok: false,
      mode: 'fallback',
      reason: err?.name === 'AbortError' ? '連線逾時' : (err?.message || '網路連線失敗'),
      fallbackUrl,
      diagnostics
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
