// Shared SSE streaming reader and abort/timeout guard for AI providers
import { appState, runtime } from '../state.js';
import { parseAiOutput } from '../prompt-builder.js';

export function createStreamGuard(timeoutMs = 25000) {
  const controller = new AbortController();
  let userAborted = false;
  let timedOut = false;
  let timeoutId = null;

  const onUserAbort = () => {
    userAborted = true;
    controller.abort();
  };
  const activeSignal = runtime.activeAbortController?.signal;
  if (activeSignal) {
    if (activeSignal.aborted) onUserAbort();
    else activeSignal.addEventListener('abort', onUserAbort, { once: true });
  }

  const resetTimeout = () => {
    if (timeoutId) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    if (timeoutMs > 0) {
      timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
    }
  };

  const cleanup = () => {
    if (timeoutId) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    if (activeSignal) activeSignal.removeEventListener('abort', onUserAbort);
  };

  resetTimeout();
  return {
    signal: controller.signal,
    resetTimeout,
    cleanup,
    isUserAborted: () => userAborted,
    isTimedOut: () => timedOut
  };
}

export const DEFAULT_AUX_TIMEOUT_MS = 45000;

// 429/503/5xx 重試共用：讀 Retry-After（秒或 HTTP 日期），否則回 fallback。
// 傳 Response 會先讀 retry-after 標頭；傳字串則直接解析該值。
// 與 groq.js 的 parseRetryAfterMs 同一規則，抽到這裡讓 OpenAI 相容路徑、Claude 與 fetchWithRateLimitRetry 共用。
export function parseRetryAfterMs(resOrHeader, fallbackMs = null) {
  const raw = typeof resOrHeader === 'string' ? resOrHeader : resOrHeader?.headers?.get?.('retry-after');
  if (!raw) return fallbackMs;
  const trimmed = String(raw).trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(15000, Math.max(500, Math.round(seconds * 1000)));
  const targetMs = Date.parse(trimmed);
  if (Number.isFinite(targetMs)) {
    const diff = targetMs - Date.now();
    if (diff > 0) return Math.min(15000, Math.max(500, diff));
  }
  return fallbackMs;
}

export function isRetryableApiStatus(status) {
  return status === 429 || status === 503 || status >= 500;
}

export function retryDelayMs(res, attempt) {
  return Math.min(15000, parseRetryAfterMs(res) || 1200 * Math.pow(2, attempt));
}

export async function fetchWithTimeout(
  url,
  options = {},
  {
    timeoutMs = DEFAULT_AUX_TIMEOUT_MS,
    signal,
    timeoutMessage = 'AI 請求逾時未回應，請稍後再試'
  } = {}
) {
  const controller = new AbortController();
  let timedOut = false;
  let userAborted = false;
  let timeoutId = null;

  const onExternalAbort = () => {
    userAborted = true;
    controller.abort();
  };

  if (signal) {
    if (signal.aborted) {
      onExternalAbort();
    } else {
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  if (timeoutMs > 0) {
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  }

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (userAborted || signal?.aborted) {
      const abortErr = new Error('已取消此次 AI 請求');
      abortErr.name = 'AbortError';
      abortErr.isUserAborted = true;
      throw abortErr;
    }
    if (timedOut) {
      const timeoutErr = new Error(timeoutMessage);
      timeoutErr.name = 'TimeoutError';
      timeoutErr.isTimeout = true;
      throw timeoutErr;
    }
    throw err;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }
}

export async function readSseStream(body, onData, { onChunk, shouldStop } = {}) {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let stoppedEarly = false;

  const processLine = (rawLine) => {
    const trimmed = rawLine.trim();
    if (!trimmed.startsWith('data:')) return;
    const dataStr = trimmed.slice(5).trim();
    if (dataStr) onData(dataStr);
  };

  try {
    while (true) {
      onChunk?.();
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        processLine(line);
        if (shouldStop?.()) {
          stoppedEarly = true;
          return;
        }
      }
    }
    buffer += decoder.decode();
    if (!shouldStop?.() && buffer.trim()) {
      for (const line of buffer.split('\n')) {
        processLine(line);
        if (shouldStop?.()) {
          stoppedEarly = true;
          return;
        }
      }
    }
  } finally {
    if (stoppedEarly) {
      await reader.cancel().catch(() => {});
    }
    try {
      reader.releaseLock();
    } catch {
      // Ignore if lock already released
    }
  }
}

export function recoverAbortedOrThrow({ err, guard, script, rawContent, reasoning, model, timeoutMsg }) {
  if (guard.isUserAborted()) {
    if (appState.activeScriptId === script.id && rawContent.trim()) {
      const partial = parseAiOutput(rawContent, reasoning, script);
      partial.usedModel = model;
      return partial;
    }
    throw new Error('已手動停止推演');
  }
  if (guard.isTimedOut()) throw new Error(timeoutMsg);
  throw err;
}

export function sleepWithAbort(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error('已取消此次 AI 請求');
      err.name = 'AbortError';
      err.isUserAborted = true;
      reject(err);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error('已取消此次 AI 請求');
      err.name = 'AbortError';
      err.isUserAborted = true;
      reject(err);
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function fetchWithRateLimitRetry(fetchFn, { maxRetries = 2, baseDelayMs = 1500, signal, onRetry } = {}) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetchFn();
    if ((res.status === 429 || res.status === 503) && attempt < maxRetries) {
      const fallbackMs = baseDelayMs * Math.pow(2, attempt);
      const retryAfter = res.headers?.get?.('retry-after');
      const delayMs = parseRetryAfterMs(retryAfter, fallbackMs);
      // Drain body quietly if possible to free connection
      try { await res.text(); } catch {}
      onRetry?.({ attempt: attempt + 1, maxRetries, status: res.status, delayMs });
      await sleepWithAbort(delayMs, signal);
      continue;
    }
    return res;
  }
}
