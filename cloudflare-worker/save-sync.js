// Dedicated Cloudflare Worker + KV storage for Teeaaplus/script-simulator encrypted cloud saves.
// Only opaque AES-GCM ciphertext envelopes are stored; the encryption key NEVER leaves the user's browser.
//
// Setup:
// 1. In Cloudflare Dashboard -> Storage & Databases -> KV, create a Namespace (e.g. SCRIPT_SIM_SAVES).
// 2. Create a NEW Worker (e.g. save-sync) and paste this entire file.
// 3. In Worker Settings -> Bindings, add a KV Namespace binding:
//    - Variable name: SAVES_KV
//    - KV Namespace:  SCRIPT_SIM_SAVES
// 4. (Optional, recommended) In Worker Settings -> Variables and Secrets, add Secret TURNSTILE_SECRET_KEY
//    to enforce Cloudflare Turnstile verification on every upload (PUT).
// 5. Copy the Worker URL (https://save-sync.<subdomain>.workers.dev) into KV_SYNC_ENDPOINT in js/kv-sync.js.

const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const ALLOWED_ORIGINS = [
  'https://teeaaplus.github.io',
  'http://localhost',
  'http://127.0.0.1'
];

const TTL_DAYS = 90;
const TTL_SECONDS = TTL_DAYS * 24 * 60 * 60;
const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MB
const SLOT_ID_RE = /^[A-Za-z0-9_-]{16,48}$/;

// Best-effort in-isolate rate limit: max 30 operations per IP per 10 minutes.
const ipHits = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_HITS = 30;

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
    'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin'
  };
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
  if (!cleanToken) return { ok: false, error: '請先完成人機驗證再上傳雲端存檔。' };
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

function isValidEnvelope(envObj) {
  return Boolean(
    envObj
    && typeof envObj === 'object'
    && !Array.isArray(envObj)
    && envObj.v === 1
    && envObj.alg === 'AES-GCM'
    && typeof envObj.iv === 'string' && envObj.iv.length >= 12 && envObj.iv.length <= 64
    && typeof envObj.ct === 'string' && envObj.ct.length >= 16
  );
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const headers = { ...corsHeaders(origin), 'Content-Type': 'application/json; charset=utf-8' };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }
    if (origin && !resolveCorsOrigin(origin)) {
      return new Response(JSON.stringify({ ok: false, error: 'Origin not allowed' }), { status: 403, headers });
    }
    if (!env.SAVES_KV) {
      return new Response(JSON.stringify({ ok: false, error: 'Server missing SAVES_KV binding' }), { status: 500, headers });
    }

    const url = new URL(request.url);
    const match = url.pathname.match(/^\/save\/([^/]+)$/);
    if (!match) {
      return new Response(JSON.stringify({ ok: false, error: 'Not found' }), { status: 404, headers });
    }
    const slotId = decodeURIComponent(match[1]);
    if (!SLOT_ID_RE.test(slotId)) {
      return new Response(JSON.stringify({ ok: false, error: '同步碼編號格式不正確' }), { status: 400, headers });
    }

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (isRateLimited(ip)) {
      return new Response(JSON.stringify({ ok: false, error: '請求過於頻繁，請稍後再試。' }), { status: 429, headers });
    }

    const kvKey = `save:${slotId}`;

    if (request.method === 'GET') {
      const raw = await env.SAVES_KV.get(kvKey);
      if (!raw) {
        return new Response(JSON.stringify({ ok: false, error: '找不到對應的雲端存檔' }), { status: 404, headers });
      }
      let envelope;
      try {
        envelope = JSON.parse(raw);
      } catch {
        return new Response(JSON.stringify({ ok: false, error: '雲端存檔資料異常' }), { status: 500, headers });
      }
      return new Response(JSON.stringify({ ok: true, envelope, ttlDays: TTL_DAYS }), { status: 200, headers });
    }

    if (request.method === 'DELETE') {
      await env.SAVES_KV.delete(kvKey);
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
    }

    if (request.method === 'PUT') {
      const rawText = await request.text();
      if (new TextEncoder().encode(rawText).length > MAX_BODY_BYTES) {
        return new Response(JSON.stringify({ ok: false, error: '存檔超過單筆 5 MB 上限' }), { status: 413, headers });
      }
      let payload;
      try {
        payload = JSON.parse(rawText);
      } catch {
        return new Response(JSON.stringify({ ok: false, error: 'Invalid JSON' }), { status: 400, headers });
      }

      if (env.TURNSTILE_SECRET_KEY) {
        const check = await verifyTurnstileToken(env.TURNSTILE_SECRET_KEY, payload.turnstileToken, ip);
        if (!check.ok) {
          return new Response(JSON.stringify({ ok: false, error: check.error }), { status: 403, headers });
        }
      }

      if (!isValidEnvelope(payload.envelope)) {
        return new Response(JSON.stringify({ ok: false, error: '加密存檔格式不正確' }), { status: 400, headers });
      }

      const incomingUpdatedAt = String(payload.envelope.updatedAt || new Date().toISOString()).slice(0, 40);
      const expectedUpdatedAt = String(payload.expectedUpdatedAt || '').trim();
      const force = Boolean(payload.force);

      if (!force) {
        const existingRaw = await env.SAVES_KV.get(kvKey);
        if (existingRaw) {
          try {
            const existing = JSON.parse(existingRaw);
            const cloudTs = Date.parse(existing?.updatedAt || '');
            const expectedTs = Date.parse(expectedUpdatedAt || '');
            if (Number.isFinite(cloudTs) && (!Number.isFinite(expectedTs) || cloudTs > expectedTs)) {
              return new Response(JSON.stringify({
                ok: false,
                conflict: true,
                cloudUpdatedAt: String(existing.updatedAt || ''),
                cloudScriptCount: Number(existing.scriptCount) || 0,
                error: '偵測到雲端已有較新的存檔版本，請先確認是否要覆蓋。'
              }), { status: 409, headers });
            }
          } catch { /* overwrite corrupted record */ }
        }
      }

      const record = {
        v: 1,
        alg: 'AES-GCM',
        iv: payload.envelope.iv,
        ct: payload.envelope.ct,
        updatedAt: incomingUpdatedAt,
        scriptCount: Math.max(0, Math.min(50, Number(payload.envelope.scriptCount) || 0))
      };
      if (payload.envelope.comp === 'gzip') {
        record.comp = 'gzip';
      }

      await env.SAVES_KV.put(kvKey, JSON.stringify(record), { expirationTtl: TTL_SECONDS });
      return new Response(JSON.stringify({
        ok: true,
        updatedAt: record.updatedAt,
        ttlDays: TTL_DAYS
      }), { status: 200, headers });
    }

    return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), { status: 405, headers });
  }
};
