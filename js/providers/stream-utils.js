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
    if (timeoutId) clearTimeout(timeoutId);
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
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
