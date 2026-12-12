// Groq OpenAI-compatible SSE streaming provider with dynamic model discovery & 429/503 failover
import { resolveOpenaiReasoningEffort } from './openai.js';
import { appState, runtime, normalizeBaseUrlKey, getValidStoryMessages } from '../state.js';
import { buildSystemPrompt, extractLiveStreamPreview, parseAiOutput } from '../prompt-builder.js';
import { createApiError, createStreamError, parseApiErrorBody, classifyApiErrorReason } from './error-utils.js';
import { createStreamGuard, readSseStream, fetchWithTimeout, DEFAULT_AUX_TIMEOUT_MS, parseRetryAfterMs } from './stream-utils.js';

export const GROQ_CURATED_FALLBACKS = [
  'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-20b'
];

// Exclude audio, safety/guard, embeddings, decommissioned compound, legacy Llama 3.x, Scout, Gemma, Mixtral, and <15B models
const GROQ_EXCLUDED_RE = /(whisper|tts|orpheus|playai|canopylabs|guard|safeguard|shield|moderation|embed|rerank|audio|speech|transcrib|compound|allam|distill|instant|gemma2?|mixtral|llama-?3(?:\.\d)?|llama3-|scout|(?:^|[-/_])(?:[1-9]|1[0-4])b(?:$|[-/_])|(?:^|[-/_])\d+m(?:$|[-/_]))/i;

let cachedDiscoveredGroqModels = null;
let cachedGroqKeySig = '';

export function isGroqBaseUrl(url) {
  try {
    const host = new URL(normalizeBaseUrlKey(url)).hostname.toLowerCase();
    return host === 'api.groq.com' || host === 'groq.com' || host.endsWith('.groq.com');
  } catch {
    return false;
  }
}

export function isHighCapabilityGroqModel(modelId) {
  const id = String(modelId || '').trim();
  return Boolean(id) && !GROQ_EXCLUDED_RE.test(id);
}

export function scoreGroqModel(modelId) {
  const id = String(modelId || '').trim();
  const gptOss = id.match(/gpt-oss-(\d+)b/i);
  if (gptOss) {
    const size = parseInt(gptOss[1], 10);
    return size >= 100 ? 1000 + Math.min(50, size - 100) : 820;
  }
  const qwen = id.match(/qwen\/?qwen(\d+)(?:\.(\d+))?/i);
  if (qwen) {
    return parseInt(qwen[1], 10) * 100 + (qwen[2] ? parseInt(qwen[2], 10) : 0) * 10 + 600;
  }
  const kimi = id.match(/kimi-k(\d+)(?:\.(\d+))?/i);
  if (kimi) {
    const base = 940 + parseInt(kimi[1], 10) * 10 + (kimi[2] ? parseInt(kimi[2], 10) : 0);
    return /-\d{4}$/.test(id) ? base + 2 : base;
  }
  if (/deepseek/i.test(id)) return 930;
  if (/minimax/i.test(id)) return 920;
  const llama = id.match(/llama-?([4-9])/i);
  if (llama) return 850 + parseInt(llama[1], 10) * 10;

  const sizeMatch = id.match(/(?:^|[-/_])(\d+)b(?:$|[-/_])/i);
  if (sizeMatch) return 740 + Math.min(200, parseInt(sizeMatch[1], 10) * 2);
  return 780;
}

export async function discoverGroqModels(
  apiKey,
  baseUrl = 'https://api.groq.com/openai/v1',
  externalSignal = null,
  { forceRefresh = false, throwOnError = false } = {}
) {
  if (externalSignal?.aborted) return [];
  const cleanBase = String(baseUrl || 'https://api.groq.com/openai/v1').trim().replace(/\/+$/, '');
  const keySig = `${cleanBase}|${apiKey.slice(0, 10)}:${apiKey.length}`;
  if (!forceRefresh && cachedDiscoveredGroqModels && cachedGroqKeySig === keySig) {
    return cachedDiscoveredGroqModels;
  }

  const ctrl = new AbortController();
  const timeoutId = setTimeout(() => ctrl.abort(), 5000);
  const onAbort = () => ctrl.abort();
  externalSignal?.addEventListener('abort', onAbort, { once: true });

  try {
    const res = await fetch(`${cleanBase}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: ctrl.signal
    });
    if (!res.ok) {
      if (throwOnError) {
        throw createApiError('Groq 模型查詢失敗', res.status, await res.text().catch(() => ''));
      }
      return [];
    }
    const data = await res.json();
    const seen = new Set();
    const models = (Array.isArray(data?.data) ? data.data : [])
      .filter(m => m && typeof m.id === 'string' && m.active !== false && isHighCapabilityGroqModel(m.id))
      .map(m => m.id.trim())
      .filter(id => id && !seen.has(id) && seen.add(id))
      .sort((a, b) => scoreGroqModel(b) - scoreGroqModel(a));

    cachedDiscoveredGroqModels = models;
    cachedGroqKeySig = keySig;
    return models;
  } catch (err) {
    if (throwOnError && !externalSignal?.aborted) {
      throw err?.reasonLabel ? err : new Error(err?.message || '查詢 Groq 可用模型失敗');
    }
    return [];
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onAbort);
  }
}

export function resetGroqModelCache() {
  cachedDiscoveredGroqModels = null;
  cachedGroqKeySig = '';
}

function buildGroqFallbackQueue(primaryModel, discovered, maxModels = 6) {
  const queue = [primaryModel];
  const source = Array.isArray(discovered) && discovered.length > 0 ? discovered : GROQ_CURATED_FALLBACKS;
  for (const m of source) {
    if (m && !queue.includes(m) && queue.length < maxModels) {
      queue.push(m);
    }
  }
  return queue;
}

function isGroqDailyQuotaError(errText) {
  return /tokens per day|requests per day|\bTPD\b|\bRPD\b|daily/i.test(String(errText || ''));
}

function isFatalGroq400(errText) {
  const txt = String(errText || '');
  if (/tokens per minute|\bTPM\b|rate[_ ]?limit/i.test(txt)) return false;
  return /api[_ ]?key|invalid.*key|unauthorized|context[_ ]?length|maximum context|input.*too long/i.test(txt);
}

function extractUsage(obj) {
  const u = obj?.usage || obj?.x_groq?.usage;
  if (!u || typeof u !== 'object') return null;
  const inputTokens = Number(u.prompt_tokens) || 0;
  const outputTokens = Number(u.completion_tokens) || 0;
  if (!inputTokens && !outputTokens) return null;
  return { inputTokens, outputTokens, estimated: false };
}

function buildAggregatedError(modelsToTry, primaryModel, autoFallback, failureReasons, failureSummary, failureDetails) {
  const seenLabels = new Set();
  const uniqueReasons = failureReasons.filter(r => r && !seenLabels.has(r.label) && seenLabels.add(r.label));
  let finalMsg = 'Groq 模型暫時無法輸出，請稍後再試';
  if (uniqueReasons.length === 1) {
    finalMsg = autoFallback === false
      ? `${uniqueReasons[0].message}（模型 ${primaryModel}）`
      : `${uniqueReasons[0].message}（已自動嘗試 ${modelsToTry.length} 個 Groq 備援模型）`;
  } else if (uniqueReasons.length > 1) {
    finalMsg = `無法輸出：${uniqueReasons.slice(0, 3).map(r => r.label).join('、')}（已嘗試 ${modelsToTry.length} 個 Groq 模型），請稍後再試或切換其他引擎`;
  }
  const finalErr = new Error(finalMsg);
  finalErr.reasonLabel = uniqueReasons[0]?.label || '暫時無法輸出';
  const debugSections = [
    ...(failureSummary.length ? [`嘗試紀錄：${failureSummary.join(' → ')}`] : []),
    ...failureDetails
  ];
  if (debugSections.length) finalErr.debugDetail = debugSections.join('\n\n---\n\n');
  return finalErr;
}

export async function callRealGroq(
  script,
  {
    baseUrl = 'https://api.groq.com/openai/v1',
    apiKey,
    model: primaryModelArg,
    updateStreamingDraft = () => {},
    sleep = (ms) => new Promise(r => setTimeout(r, ms))
  } = {}
) {
  const cfg = appState.aiConfig;
  const primaryModel = (primaryModelArg || 'openai/gpt-oss-120b').trim();
  const winSize = Math.min(60, Math.max(6, Number(cfg.memoryWindow) || 20));
  const historyMsgs = getValidStoryMessages(script).slice(-winSize).map(m => ({
    role: m.role === 'ai' ? 'assistant' : 'user',
    content: m.role === 'director' ? `[導演指令] ${m.content}` : m.content
  }));

  const modelsToTry = [primaryModel];
  let fallbacksLoaded = false;
  const failureSummary = [];
  const failureDetails = [];
  const failureReasons = [];

  const checkUserAborted = () => {
    if (runtime.activeAbortController?.signal.aborted) throw new Error('已手動停止推演');
  };
  const recordHttpFailure = (model, status, errText) => {
    const parsed = parseApiErrorBody(errText, status);
    if (parsed.rawDetail) failureDetails.push(`HTTP ${status} · Model: ${model}\n${parsed.rawDetail}`);
    failureSummary.push(parsed.summary && parsed.summary !== '無詳細錯誤訊息' ? `${model}(${status}：${parsed.summary})` : `${model}(${status})`);
    failureReasons.push(classifyApiErrorReason(status, `${parsed.summary} ${errText}`));
  };

  for (let modelIdx = 0; modelIdx < modelsToTry.length; modelIdx++) {
    const model = modelsToTry[modelIdx];
    checkUserAborted();
    const attemptsForThisModel = cfg.autoFallback === false ? 3 : 2;
    const msgs = [
      { role: 'system', content: buildSystemPrompt(script, { targetModel: model, isFallback: model !== primaryModel }) },
      ...historyMsgs
    ];

    for (let attempt = 0; attempt < attemptsForThisModel; attempt++) {
      checkUserAborted();
      updateStreamingDraft({
        model,
        statusText: model !== primaryModel
          ? `主模型暫不可用，已自動切換至 Groq ${model}（已同步關鍵線索與劇情脈絡）...`
          : `正在連線 Groq (${model}) 進行串流推演...`
      });

      const guard = createStreamGuard();
      const groqReasoningEffort = resolveOpenaiReasoningEffort(model, cfg.thinkingLevel, { isGroq: true });
      const makeGroqBody = (includeReasoning) => {
        const payload = { model, messages: msgs, temperature: Number(cfg.temperature) || 0.8, stream: true };
        if (includeReasoning && groqReasoningEffort) payload.reasoning_effort = groqReasoningEffort;
        return JSON.stringify(payload);
      };
      let res;
      try {
        res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: makeGroqBody(true),
          signal: guard.signal
        });
        if (!res.ok && res.status === 400 && groqReasoningEffort) {
          const probeErr = await res.clone().text().catch(() => '');
          if (/reasoning_effort|unsupported/i.test(probeErr)) {
            guard.resetTimeout();
            res = await fetch(`${baseUrl}/chat/completions`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
              body: makeGroqBody(false),
              signal: guard.signal
            });
          }
        }
      } catch (netErr) {
        guard.cleanup();
        if (guard.isUserAborted()) throw new Error('已手動停止推演');
        if (guard.isTimedOut()) {
          failureSummary.push(`${model}(逾時)`);
          failureReasons.push(classifyApiErrorReason(null, '逾時'));
          break;
        }
        if (attempt < attemptsForThisModel - 1) {
          await sleep(900);
          continue;
        }
        failureSummary.push(`${model}(網路錯誤)`);
        failureReasons.push(classifyApiErrorReason(null, '網路錯誤'));
        if (netErr?.message) failureDetails.push(`Network Error · Model: ${model}\n${netErr.message}`);
        break;
      }

      if (res.ok) {
        let rawContent = '';
        let reasoning = '';
        let usage = null;
        let sawStreamEnd = false;
        let fatalStreamReason = '';
        let resolvedModel = '';

        try {
          if ((res.headers.get('content-type') || '').includes('text/event-stream') && res.body) {
            await readSseStream(res.body, (dataStr) => {
              if (dataStr === '[DONE]') {
                sawStreamEnd = true;
                return;
              }
              let chunk;
              try { chunk = JSON.parse(dataStr); } catch { return; }
              if (chunk?.model && typeof chunk.model === 'string') resolvedModel = chunk.model.trim();
              if (chunk?.error) {
                const errObj = createStreamError('Groq 串流錯誤', chunk.error, { model });
                fatalStreamReason = `${model}(${errObj.reasonLabel})`;
                failureReasons.push({ label: errObj.reasonLabel, message: errObj.message });
                failureDetails.push(errObj.debugDetail);
                return;
              }
              const chunkUsage = extractUsage(chunk);
              if (chunkUsage) usage = chunkUsage;

              const choice0 = chunk?.choices?.[0];
              const delta = choice0?.delta;
              if (delta?.reasoning_content) reasoning += delta.reasoning_content;
              if (delta?.reasoning) reasoning += delta.reasoning;
              if (delta?.content) rawContent += delta.content;
              if (choice0?.finish_reason === 'content_filter') {
                fatalStreamReason = `${model}(安全過濾攔截)`;
                failureReasons.push(classifyApiErrorReason(null, 'content_filter'));
                return;
              }
              if (choice0?.finish_reason) sawStreamEnd = true;

              const live = extractLiveStreamPreview(rawContent, reasoning);
              updateStreamingDraft({
                model,
                thinking: live.thinking,
                content: live.content,
                statusText: live.content ? '' : 'AI 正在思考劇情...'
              });
            }, { onChunk: guard.resetTimeout, shouldStop: () => Boolean(fatalStreamReason) });
          } else {
            const data = await res.json();
            const choice = data?.choices?.[0]?.message;
            rawContent = choice?.content || '';
            reasoning = choice?.reasoning_content || choice?.reasoning || '';
            usage = extractUsage(data);
            sawStreamEnd = true;
          }
        } catch {
          guard.cleanup();
          if (guard.isUserAborted()) {
            if (appState.activeScriptId === script.id && rawContent.trim()) {
              const partial = parseAiOutput(rawContent, reasoning, script);
              partial.usedModel = resolvedModel || model;
              if (modelIdx > 0 && primaryModel && partial.usedModel !== primaryModel) partial.fallbackFrom = primaryModel;
              return partial;
            }
            throw new Error('已手動停止推演');
          }
          failureSummary.push(guard.isTimedOut() ? `${model}(串流逾時)` : `${model}(串流中斷)`);
          failureReasons.push(classifyApiErrorReason(null, guard.isTimedOut() ? '逾時' : '串流中斷'));
          break;
        } finally {
          guard.cleanup();
        }

        if (fatalStreamReason) {
          failureSummary.push(fatalStreamReason);
          break;
        }
        if (!sawStreamEnd) {
          failureSummary.push(`${model}(串流未完整結束)`);
          failureReasons.push(classifyApiErrorReason(null, '串流未完整結束'));
          break;
        }
        if (rawContent.trim()) {
          const parsed = parseAiOutput(rawContent, reasoning, script);
          parsed.usedModel = resolvedModel || model;
          if (modelIdx > 0 && primaryModel && parsed.usedModel !== primaryModel) parsed.fallbackFrom = primaryModel;
          if (usage) parsed.usage = usage;
          return parsed;
        }
        failureSummary.push(`${model}(空回覆)`);
        failureReasons.push(classifyApiErrorReason(null, '空回覆'));
        break;
      }

      guard.cleanup();
      if (res.status === 401 || res.status === 402 || res.status === 403) {
        throw createApiError('Groq API 錯誤', res.status, await res.text().catch(() => ''), { model });
      }
      if (res.status === 400) {
        const errText = await res.text().catch(() => '');
        if (isFatalGroq400(errText)) {
          throw createApiError('Groq API 錯誤', 400, errText, { model });
        }
        recordHttpFailure(model, 400, errText);
        break;
      }
      if (res.status === 413) {
        const errText = await res.text().catch(() => '');
        if (/tokens per minute|\bTPM\b|rate[_ ]?limit/i.test(errText)) {
          recordHttpFailure(model, 413, errText);
          break;
        }
        throw createApiError('Groq API 錯誤', 413, errText, { model });
      }
      if (res.status === 404) {
        recordHttpFailure(model, 404, await res.text().catch(() => ''));
        break;
      }
      if (res.status === 429 || res.status === 503 || res.status >= 500) {
        const errText = await res.text().catch(() => '');
        const retryAfterMs = parseRetryAfterMs(res);
        const skipRetry = cfg.autoFallback !== false && res.status === 429 &&
          (isGroqDailyQuotaError(errText) || (retryAfterMs ?? 0) > 5000);
        if (!skipRetry && attempt < attemptsForThisModel - 1) {
          const delayMs = Math.min(3000, retryAfterMs || (1200 * Math.pow(2, attempt)));
          updateStreamingDraft({
            model,
            statusText: `Groq ${model} 忙碌/限流 (${res.status})，${(delayMs / 1000).toFixed(1)} 秒後重試...`
          });
          await sleep(delayMs);
          continue;
        }
        recordHttpFailure(model, res.status, errText);
        break;
      }

      recordHttpFailure(model, res.status, await res.text().catch(() => ''));
      break;
    }

    if (modelIdx === 0 && cfg.autoFallback !== false && !fallbacksLoaded) {
      fallbacksLoaded = true;
      checkUserAborted();
      const discovered = await discoverGroqModels(apiKey, baseUrl, runtime.activeAbortController?.signal);
      checkUserAborted();
      const nextQueue = buildGroqFallbackQueue(primaryModel, discovered);
      for (const m of nextQueue) {
        if (!modelsToTry.includes(m)) modelsToTry.push(m);
      }
    }
  }

  throw buildAggregatedError(
    modelsToTry,
    primaryModel,
    cfg.autoFallback,
    failureReasons,
    failureSummary,
    failureDetails
  );
}

export async function requestGroqSingleTurn(
  prompt,
  errPrefix,
  temperature = 0.4,
  {
    baseUrl = 'https://api.groq.com/openai/v1',
    apiKey,
    model: primaryModelArg,
    signal,
    timeoutMs = DEFAULT_AUX_TIMEOUT_MS,
    sleep = (ms) => new Promise(r => setTimeout(r, ms))
  } = {}
) {
  const cfg = appState.aiConfig;
  const primaryModel = (primaryModelArg || 'openai/gpt-oss-120b').trim();
  const modelsToTry = [primaryModel];
  let fallbacksLoaded = false;
  const failureSummary = [];
  const failureDetails = [];
  const failureReasons = [];

  const recordHttpFailure = (model, status, errText) => {
    const parsed = parseApiErrorBody(errText, status);
    if (parsed.rawDetail) failureDetails.push(`HTTP ${status} · Model: ${model}\n${parsed.rawDetail}`);
    failureSummary.push(parsed.summary && parsed.summary !== '無詳細錯誤訊息' ? `${model}(${status}：${parsed.summary})` : `${model}(${status})`);
    failureReasons.push(classifyApiErrorReason(status, `${parsed.summary} ${errText}`));
  };

  for (let modelIdx = 0; modelIdx < modelsToTry.length; modelIdx++) {
    const model = modelsToTry[modelIdx];
    const attemptsForThisModel = cfg.autoFallback === false ? 2 : 1;

    for (let attempt = 0; attempt < attemptsForThisModel; attempt++) {
      let res;
      try {
        res = await fetchWithTimeout(
          `${baseUrl}/chat/completions`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], temperature, stream: false })
          },
          {
            signal,
            timeoutMs,
            timeoutMessage: `Groq ${errPrefix}逾時（超過 ${Math.max(1, Math.round(timeoutMs / 1000))} 秒未回應）`
          }
        );
      } catch (netErr) {
        if (netErr?.isUserAborted || signal?.aborted) {
          throw netErr;
        }
        if (attempt < attemptsForThisModel - 1) {
          await sleep(800);
          continue;
        }
        const reasonTag = netErr?.isTimeout ? '請求逾時' : '網路錯誤';
        failureSummary.push(`${model}(${reasonTag})`);
        failureReasons.push(classifyApiErrorReason(null, reasonTag));
        if (netErr?.message) failureDetails.push(`${reasonTag} · Model: ${model}\n${netErr.message}`);
        break;
      }

      if (res.ok) {
        const text = ((await res.json())?.choices?.[0]?.message?.content || '').trim();
        if (text) return text;
        failureSummary.push(`${model}(空回覆)`);
        failureReasons.push(classifyApiErrorReason(null, '空回覆'));
        break;
      }

      if (res.status === 401 || res.status === 402 || res.status === 403) {
        throw createApiError(`Groq ${errPrefix}失敗`, res.status, await res.text().catch(() => ''), { model });
      }
      if (res.status === 400) {
        const errText = await res.text().catch(() => '');
        if (isFatalGroq400(errText)) throw createApiError(`Groq ${errPrefix}失敗`, 400, errText, { model });
        recordHttpFailure(model, 400, errText);
        break;
      }
      if (res.status === 413) {
        const errText = await res.text().catch(() => '');
        if (/tokens per minute|\bTPM\b|rate[_ ]?limit/i.test(errText)) {
          recordHttpFailure(model, 413, errText);
          break;
        }
        throw createApiError(`Groq ${errPrefix}失敗`, 413, errText, { model });
      }
      if ((res.status === 429 || res.status === 503 || res.status >= 500) && attempt < attemptsForThisModel - 1) {
        await sleep(Math.min(2500, parseRetryAfterMs(res) || 1000));
        continue;
      }
      recordHttpFailure(model, res.status, await res.text().catch(() => ''));
      break;
    }

    if (modelIdx === 0 && cfg.autoFallback !== false && !fallbacksLoaded) {
      fallbacksLoaded = true;
      const discovered = await discoverGroqModels(apiKey, baseUrl);
      const nextQueue = buildGroqFallbackQueue(primaryModel, discovered);
      for (const m of nextQueue) {
        if (!modelsToTry.includes(m)) modelsToTry.push(m);
      }
    }
  }

  throw buildAggregatedError(
    modelsToTry,
    primaryModel,
    cfg.autoFallback,
    failureReasons,
    failureSummary,
    failureDetails
  );
}
