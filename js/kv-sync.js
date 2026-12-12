// End-to-end encrypted Cloudflare Worker + KV cloud save ("Sync Code" mode).
// Dual-part sync code format: ss1.<slotId>.<secretKey>
// - slotId (128-bit base64url): sent to the Cloudflare Worker as the KV key.
// - secretKey (256-bit base64url): NEVER leaves the browser; used for local AES-GCM encryption/decryption.
// - Payloads are gzip-compressed locally before encryption to shrink text saves by ~70-85%.
// - All API keys and GitHub tokens are stripped via buildCloudPayload() before encryption.

import { buildCloudPayload, parseCloudPayload } from './cloud-sync.js';

// Deployed save-sync Cloudflare Worker URL.
export const KV_SYNC_ENDPOINT = 'https://save-sync.ragnarune-online.workers.dev';

export const KV_SYNC_TTL_DAYS = 90;
export function getKvSyncExpiryInfo(updatedAt, ttlDays = KV_SYNC_TTL_DAYS, nowMs = Date.now()) {
  const ts = Date.parse(String(updatedAt || '').trim());
  if (!Number.isFinite(ts)) return null;
  const safeTtlDays = Math.max(1, Number(ttlDays) || KV_SYNC_TTL_DAYS);
  const expiresMs = ts + safeTtlDays * 24 * 60 * 60 * 1000;
  const diffMs = expiresMs - nowMs;
  const remainingDays = diffMs <= 0 ? 0 : Math.ceil(diffMs / (24 * 60 * 60 * 1000));
  const expDate = new Date(expiresMs);
  const pad = (n) => String(n).padStart(2, '0');
  const expiresDateLabel = `${expDate.getFullYear()}/${pad(expDate.getMonth() + 1)}/${pad(expDate.getDate())}`;
  return {
    expiresAtIso: expDate.toISOString(),
    expiresDateLabel,
    remainingDays,
    isExpiringSoon: remainingDays > 0 && remainingDays <= 14,
    isExpired: remainingDays <= 0
  };
}

export const KV_SYNC_MAX_BYTES = 5 * 1024 * 1024; // 5 MB ciphertext envelope limit

const SYNC_CODE_PREFIX = 'ss1';
const SLOT_BYTES = 16;   // 128-bit random slot identifier
const KEY_BYTES = 32;    // 256-bit AES-GCM encryption key
const IV_BYTES = 12;     // 96-bit AES-GCM IV

function getCryptoApi() {
  const c = globalThis.crypto;
  if (!c || typeof c.getRandomValues !== 'function' || !c.subtle) {
    throw new Error('目前瀏覽器不支援 Web Crypto 加密功能（請使用 HTTPS 或現代瀏覽器）');
  }
  return c;
}

export function bytesToBase64Url(bytes) {
  const CHUNK = 0x8000;
  const parts = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK)));
  }
  return btoa(parts.join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(str) {
  const clean = String(str || '').trim();
  if (!clean || !/^[A-Za-z0-9_-]+$/.test(clean)) {
    throw new Error('無效的編碼格式');
  }
  const padded = clean.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (clean.length % 4)) % 4);
  const binary = atob(padded);
  const out = new globalThis.Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function concatUint8Arrays(chunks) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new globalThis.Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

async function transformWithStream(bytes, stream) {
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const writePromise = writer.write(bytes).then(() => writer.close());
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value instanceof globalThis.Uint8Array ? value : new globalThis.Uint8Array(value));
  }
  await writePromise;
  return concatUint8Arrays(chunks);
}

export async function gzipCompressBytes(bytes) {
  if (typeof globalThis.CompressionStream !== 'function') {
    return { bytes, compressed: false };
  }
  const compressed = await transformWithStream(bytes, new globalThis.CompressionStream('gzip'));
  if (compressed.length < bytes.length) {
    return { bytes: compressed, compressed: true };
  }
  return { bytes, compressed: false };
}

export async function gzipDecompressBytes(bytes) {
  if (typeof globalThis.DecompressionStream !== 'function') {
    throw new Error('目前瀏覽器不支援 gzip 解壓縮功能，請更新瀏覽器後再試');
  }
  return transformWithStream(bytes, new globalThis.DecompressionStream('gzip'));
}

function isGzipBytes(bytes) {
  return Boolean(bytes && bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b);
}

export function generateSyncCode() {
  const c = getCryptoApi();
  const slot = new globalThis.Uint8Array(SLOT_BYTES);
  const key = new globalThis.Uint8Array(KEY_BYTES);
  c.getRandomValues(slot);
  c.getRandomValues(key);
  return `${SYNC_CODE_PREFIX}.${bytesToBase64Url(slot)}.${bytesToBase64Url(key)}`;
}

export function parseSyncCode(raw) {
  const cleaned = String(raw || '').trim().replace(/\s+/g, '');
  const parts = cleaned.split('.');
  if (parts.length !== 3 || parts[0] !== SYNC_CODE_PREFIX) {
    throw new Error('同步碼格式不正確，應為 ss1.xxx.xxx 格式');
  }
  const slotId = parts[1];
  const secretPart = parts[2];
  if (!/^[A-Za-z0-9_-]{16,48}$/.test(slotId)) {
    throw new Error('同步碼編號區段格式不正確');
  }
  let keyBytes;
  try {
    keyBytes = base64UrlToBytes(secretPart);
  } catch {
    throw new Error('同步碼金鑰區段格式不正確');
  }
  if (keyBytes.length !== KEY_BYTES) {
    throw new Error('同步碼金鑰長度不符，請確認是否完整複製');
  }
  return {
    slotId,
    keyBytes,
    normalized: `${SYNC_CODE_PREFIX}.${slotId}.${secretPart}`
  };
}

export async function encryptSyncPayload(payloadObj, keyBytes) {
  const c = getCryptoApi();
  const iv = new globalThis.Uint8Array(IV_BYTES);
  c.getRandomValues(iv);
  const cryptoKey = await c.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt']);
  const rawBytes = new TextEncoder().encode(JSON.stringify(payloadObj));
  const { bytes: payloadBytes, compressed } = await gzipCompressBytes(rawBytes);
  const cipherBuf = await c.subtle.encrypt({ name: 'AES-GCM', iv }, cryptoKey, payloadBytes);
  const envelope = {
    v: 1,
    alg: 'AES-GCM',
    iv: bytesToBase64Url(iv),
    ct: bytesToBase64Url(new globalThis.Uint8Array(cipherBuf)),
    updatedAt: String(payloadObj?.updatedAt || new Date().toISOString()),
    scriptCount: Array.isArray(payloadObj?.scripts) ? payloadObj.scripts.length : 0
  };
  if (compressed) {
    envelope.comp = 'gzip';
  }
  return envelope;
}

export async function decryptSyncPayload(envelope, keyBytes) {
  if (!envelope || typeof envelope !== 'object' || envelope.v !== 1 || envelope.alg !== 'AES-GCM' || !envelope.iv || !envelope.ct) {
    throw new Error('雲端存檔格式不符或已損毀');
  }
  const c = getCryptoApi();
  const iv = base64UrlToBytes(envelope.iv);
  const ct = base64UrlToBytes(envelope.ct);
  const cryptoKey = await c.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['decrypt']);
  let plainBuf;
  try {
    plainBuf = await c.subtle.decrypt({ name: 'AES-GCM', iv }, cryptoKey, ct);
  } catch {
    throw new Error('解密失敗：同步碼金鑰不正確，或雲端資料已損毀');
  }
  let plainBytes = new globalThis.Uint8Array(plainBuf);
  if (envelope.comp === 'gzip' || isGzipBytes(plainBytes)) {
    try {
      plainBytes = await gzipDecompressBytes(plainBytes);
    } catch {
      throw new Error('雲端存檔解壓縮失敗，資料可能已損毀');
    }
  }
  return new TextDecoder().decode(plainBytes);
}

function resolveEndpoint(endpoint) {
  const clean = String(endpoint || '').trim().replace(/\/+$/, '');
  if (!clean || !/^https?:\/\//i.test(clean)) {
    throw new Error('尚未設定雲端存檔 Worker 網址（請先部署 save-sync Worker 並填入 js/kv-sync.js 的 KV_SYNC_ENDPOINT）');
  }
  return clean;
}

export async function pushToKvSync({
  syncCode,
  state,
  expectedUpdatedAt = '',
  force = false,
  turnstileToken = '',
  requireTurnstile = false,
  endpoint = KV_SYNC_ENDPOINT,
  fetchImpl = (typeof fetch === 'function' ? fetch : null),
  timeoutMs = 20000
} = {}) {
  const baseUrl = resolveEndpoint(endpoint);
  if (typeof fetchImpl !== 'function') {
    throw new Error('目前環境不支援網路連線');
  }
  if (requireTurnstile && !String(turnstileToken || '').trim()) {
    throw new Error('請先完成人機驗證再上傳雲端存檔');
  }
  const { slotId, keyBytes } = parseSyncCode(syncCode);
  const payload = buildCloudPayload(state);
  const envelope = await encryptSyncPayload(payload, keyBytes);
  const bodyStr = JSON.stringify({
    envelope,
    expectedUpdatedAt: String(expectedUpdatedAt || '').trim(),
    force: Boolean(force),
    turnstileToken: String(turnstileToken || '').trim()
  });

  const byteSize = new TextEncoder().encode(bodyStr).length;
  if (byteSize > KV_SYNC_MAX_BYTES) {
    throw new Error(`壓縮加密後存檔大小（${Math.round(byteSize / 1024)} KB）超過上限（${Math.round(KV_SYNC_MAX_BYTES / 1024)} KB），建議先匯出舊劇本備份並清理歷史存檔點`);
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(`${baseUrl}/save/${encodeURIComponent(slotId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: bodyStr,
      signal: controller?.signal
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 409 && data?.conflict) {
      return {
        ok: false,
        conflict: true,
        cloudUpdatedAt: String(data.cloudUpdatedAt || ''),
        cloudScriptCount: Number(data.cloudScriptCount) || 0,
        error: data.error || '雲端已有較新的存檔版本'
      };
    }
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || `雲端存檔上傳失敗（HTTP ${res.status}）`);
    }
    return {
      ok: true,
      conflict: false,
      updatedAt: String(data.updatedAt || payload.updatedAt),
      scriptCount: payload.scripts.length,
      ttlDays: Number(data.ttlDays) || KV_SYNC_TTL_DAYS
    };
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error('雲端存檔上傳逾時，請稍後再試');
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function pullFromKvSync({
  syncCode,
  endpoint = KV_SYNC_ENDPOINT,
  fetchImpl = (typeof fetch === 'function' ? fetch : null),
  timeoutMs = 20000
} = {}) {
  const baseUrl = resolveEndpoint(endpoint);
  if (typeof fetchImpl !== 'function') {
    throw new Error('目前環境不支援網路連線');
  }
  const { slotId, keyBytes } = parseSyncCode(syncCode);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(`${baseUrl}/save/${encodeURIComponent(slotId)}`, {
      method: 'GET',
      signal: controller?.signal
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 404) {
      throw new Error('找不到此同步碼對應的雲端存檔（可能尚未上傳、同步碼貼錯，或已超過 90 天自動清除）');
    }
    if (!res.ok || !data?.ok || !data?.envelope) {
      throw new Error(data?.error || `從雲端拉回失敗（HTTP ${res.status}）`);
    }
    const rawJson = await decryptSyncPayload(data.envelope, keyBytes);
    const parsed = parseCloudPayload(rawJson);
    return {
      ...parsed,
      source: 'kv',
      updatedAt: parsed.updatedAt || String(data.envelope.updatedAt || '')
    };
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error('從雲端拉回逾時，請稍後再試');
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function deleteKvSync({
  syncCode,
  endpoint = KV_SYNC_ENDPOINT,
  fetchImpl = (typeof fetch === 'function' ? fetch : null),
  timeoutMs = 15000
} = {}) {
  const baseUrl = resolveEndpoint(endpoint);
  if (typeof fetchImpl !== 'function') {
    throw new Error('目前環境不支援網路連線');
  }
  const { slotId } = parseSyncCode(syncCode);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(`${baseUrl}/save/${encodeURIComponent(slotId)}`, {
      method: 'DELETE',
      signal: controller?.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || `清除雲端存檔失敗（HTTP ${res.status}）`);
    }
    return { ok: true };
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error('清除雲端存檔逾時，請稍後再試');
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
