// Cloudflare Worker proxy for Teeaaplus/script-simulator in-page issue reporting.
// Setup:
// 1. Create a Worker in Cloudflare Dashboard and paste this entire file.
// 2. In Worker Settings -> Variables and Secrets, add:
//    - Secret GITHUB_TOKEN: GitHub Fine-grained PAT scoped ONLY to
//      Teeaaplus/script-simulator with "Issues: Read and write" permission.
//    - Secret TURNSTILE_SECRET_KEY (optional, recommended): Cloudflare Turnstile Secret Key.
//      When configured, every submission must pass Turnstile siteverify before creating an issue.
// 3. Copy the Worker URL into ISSUE_REPORT_ENDPOINT inside js/issue-report.js,
//    and paste your Turnstile Site Key into TURNSTILE_SITE_KEY inside js/turnstile.js.

const REPO_SLUG = 'Teeaaplus/script-simulator';
const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const ALLOWED_ORIGINS = [
  'https://teeaaplus.github.io',
  'http://localhost',
  'http://127.0.0.1'
];

const CATEGORY_MAP = {
  bug: { label: 'Bug 錯誤', prefix: '[Bug]', ghLabel: 'bug' },
  feature: { label: '功能建議', prefix: '[建議]', ghLabel: 'enhancement' },
  ui: { label: '介面與體驗', prefix: '[UI]', ghLabel: 'ui' },
  other: { label: '其他回饋', prefix: '[回饋]', ghLabel: 'feedback' }
};

// Best-effort in-isolate rate limit: max 5 reports per IP per 10 minutes.
const ipHits = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_HITS = 5;
const MAX_BODY_BYTES = 64 * 1024; // 64 KB

function resolveCorsOrigin(origin) {
  if (!origin) return '';
  if (ALLOWED_ORIGINS.some((prefix) => origin === prefix || origin.startsWith(`${prefix}:`))) {
    return origin;
  }
  return '';
}

function corsHeaders(origin) {
  const allowed = resolveCorsOrigin(origin);
  return {
    'Access-Control-Allow-Origin': allowed || 'https://teeaaplus.github.io',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin'
  };
}

function redactSecrets(text) {
  return String(text || '')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_KEY]')
    .replace(/\b(sk-[a-zA-Z0-9_-]{12,}|gsk_[a-zA-Z0-9_-]{12,}|xai-[a-zA-Z0-9_-]{12,}|ghp_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,})\b/g, '[REDACTED_KEY]');
}

function isRateLimited(ip) {
  const now = Date.now();
  const prev = (ipHits.get(ip) || []).filter((ts) => now - ts < WINDOW_MS);
  if (prev.length >= MAX_HITS) {
    ipHits.set(ip, prev);
    return true;
  }
  prev.push(now);
  ipHits.set(ip, prev);
  return false;
}

async function verifyTurnstileToken(secret, token, ip) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) return { ok: false, error: '請先完成人機驗證再送出回報。' };
  const form = new URLSearchParams();
  form.set('secret', secret);
  form.set('response', cleanToken);
  if (ip && ip !== 'unknown') form.set('remoteip', ip);

  const res = await fetch(TURNSTILE_VERIFY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString()
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.success) {
    return { ok: false, error: '人機驗證未通過或已過期，請重新驗證後再試。' };
  }
  return { ok: true };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const headers = { ...corsHeaders(origin), 'Content-Type': 'application/json; charset=utf-8' };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), { status: 405, headers });
    }
    if (origin && !resolveCorsOrigin(origin)) {
      return new Response(JSON.stringify({ ok: false, error: 'Origin not allowed' }), { status: 403, headers });
    }
    if (!env.GITHUB_TOKEN) {
      return new Response(JSON.stringify({ ok: false, error: 'Server missing GITHUB_TOKEN' }), { status: 500, headers });
    }

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (isRateLimited(ip)) {
      return new Response(JSON.stringify({ ok: false, error: '送出過於頻繁，請稍後再試。' }), { status: 429, headers });
    }

    const rawText = await request.text();
    if (new TextEncoder().encode(rawText).length > MAX_BODY_BYTES) {
      return new Response(JSON.stringify({ ok: false, error: '請求內容過大（上限 64 KB）' }), { status: 413, headers });
    }
    let payload;
    try {
      payload = JSON.parse(rawText);
    } catch {
      return new Response(JSON.stringify({ ok: false, error: 'Invalid JSON' }), { status: 400, headers });
    }

    // Honeypot trap for bots
    if (payload.website && String(payload.website).trim() !== '') {
      return new Response(JSON.stringify({ ok: true, issueNumber: null, issueUrl: `https://github.com/${REPO_SLUG}/issues` }), { status: 200, headers });
    }

    // Optional Turnstile verification (enforced automatically once TURNSTILE_SECRET_KEY is configured)
    if (env.TURNSTILE_SECRET_KEY) {
      const check = await verifyTurnstileToken(env.TURNSTILE_SECRET_KEY, payload.turnstileToken, ip);
      if (!check.ok) {
        return new Response(JSON.stringify({ ok: false, error: check.error }), { status: 403, headers });
      }
    }

    const cat = CATEGORY_MAP[payload.category] || CATEGORY_MAP.bug;
    const rawTitle = redactSecrets(String(payload.title || '').trim()).slice(0, 120);
    const rawDesc = redactSecrets(String(payload.description || '').trim()).slice(0, 2000);
    const rawContact = redactSecrets(String(payload.contact || '').trim()).slice(0, 80);

    if (rawTitle.length < 2 || rawDesc.length < 5) {
      return new Response(JSON.stringify({ ok: false, error: '標題或問題說明過短。' }), { status: 400, headers });
    }

    const fullTitle = rawTitle.startsWith('[') ? rawTitle : `${cat.prefix} ${rawTitle}`;
    const bodyLines = [
      '### 回報類型',
      cat.label,
      '',
      '### 問題說明',
      rawDesc
    ];
    if (rawContact) {
      bodyLines.push('', '### 聯絡方式 / 稱呼', rawContact);
    }
    if (payload.diagnostics && typeof payload.diagnostics === 'object') {
      const d = payload.diagnostics;
      bodyLines.push(
        '',
        '### 環境診斷資訊（站內自動去敏）',
        `- 主題：\`${String(d.theme || 'unknown').slice(0, 40)}\``,
        `- 引擎：\`${String(d.provider || 'mock').slice(0, 30)}\` (${String(d.endpointKind || '').slice(0, 40)})`,
        `- 模型：\`${String(d.model || 'unset').slice(0, 80)}\``,
        `- 視口：\`${String(d.viewport || 'unknown').slice(0, 30)}\``,
        `- 瀏覽器：\`${String(d.userAgent || 'unknown').slice(0, 180)}\``
      );
    }

    const ghRes = await fetch(`https://api.github.com/repos/${REPO_SLUG}/issues`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${env.GITHUB_TOKEN}`,
        'Accept': 'application/vnd.github+json',
        'User-Agent': 'script-simulator-issue-proxy',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        title: fullTitle,
        body: bodyLines.join('\n'),
        labels: [cat.ghLabel]
      })
    });

    if (!ghRes.ok) {
      const errText = await ghRes.text().catch(() => '');
      return new Response(JSON.stringify({ ok: false, error: `GitHub API 錯誤 (${ghRes.status})`, detail: errText.slice(0, 200) }), { status: 502, headers });
    }

    const created = await ghRes.json();
    return new Response(JSON.stringify({
      ok: true,
      issueNumber: created.number,
      issueUrl: created.html_url
    }), { status: 201, headers });
  }
};
