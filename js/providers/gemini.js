// Google Gemini native SSE streaming provider with dynamic discovery & failover
import { appState, runtime, resolveApiKeyForConfig, getValidStoryMessages } from '../state.js';
import { buildSystemPrompt, extractLiveStreamPreview, parseAiOutput } from '../prompt-builder.js';
import { createApiError, parseApiErrorBody, classifyApiErrorReason } from './error-utils.js';
import { createStreamGuard, readSseStream, retryDelayMs } from './stream-utils.js';

let cachedDiscoveredGeminiModels = null;
let cachedModelsKeyHash = '';

export async function discoverLatestGeminiModels(apiKey, externalSignal = null) {
  if (externalSignal?.aborted) return [];
  const keySig = `${apiKey.slice(0, 10)}:${apiKey.length}`;
  if (cachedDiscoveredGeminiModels && cachedModelsKeyHash === keySig) return cachedDiscoveredGeminiModels;

  const ctrl = new AbortController();
  const timeoutId = setTimeout(() => ctrl.abort(), 5000);
  const onAbort = () => ctrl.abort();
  externalSignal?.addEventListener('abort', onAbort, { once: true });

  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
      headers: { 'x-goog-api-key': apiKey },
      signal: ctrl.signal
    });
    if (!res.ok) return [];
    const data = await res.json();
    const excluded = /(tts|image|live|transcribe|embedding|aqa|vision|nano-banana|audio|robotics|computer-use|argon|1\.0|1\.5|2\.0|2\.5)/i;
    const score = (id) => {
      if (id === 'gemini-flash-latest') return 900;
      const m = id.match(/gemini-(\d+)(?:\.(\d+))?/i);
      let s = (m ? parseInt(m[1], 10) : 0) * 100 + (m && m[2] ? parseInt(m[2], 10) : 0) * 10;
      if (/hydrogen|flash/i.test(id)) s += 200;
      if (/carbon|neon|pro/i.test(id)) s -= 300;
      if (/lite/i.test(id)) s -= 1;
      return s;
    };
    const models = (data.models || [])
      .filter(m =>
        m.name && /^models\/gemini-/i.test(m.name) && !excluded.test(m.name) &&
        Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent')
      )
      .map(m => m.name.replace(/^models\//, ''))
      .sort((a, b) => score(b) - score(a));

    cachedDiscoveredGeminiModels = models;
    cachedModelsKeyHash = keySig;
    return models;
  } catch {
    return [];
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onAbort);
  }
}

export function normalizeGeminiContents(rawSlice, hasOlderHistory = false) {
  const merged = [];
  for (const m of rawSlice || []) {
    const role = m.role === 'ai' ? 'model' : 'user';
    const text = (m.role === 'director' ? `[導演指令] ${m.content || ''}` : String(m.content || '')).trim();
    if (!text) continue;
    if (merged.length > 0 && merged[merged.length - 1].role === role) {
      merged[merged.length - 1].parts[0].text += '\n\n' + text;
    } else {
      merged.push({ role, parts: [{ text }] });
    }
  }
  if (merged.length === 0) {
    merged.push({ role: 'user', parts: [{ text: '請根據劇本設定展開第一幕。' }] });
  } else if (merged[0].role !== 'user') {
    merged.unshift({
      role: 'user',
      parts: [{ text: hasOlderHistory ? '（接續前情提要，以下為最近對話紀錄）' : '請根據劇本設定展開故事。' }]
    });
  }
  return merged;
}

export async function callRealGemini(script, { updateStreamingDraft }) {
  const cfg = appState.aiConfig;
  const primaryModel = (cfg.model || 'gemini-3.5-flash-lite').trim().replace(/^models\//, '');
  const apiKey = resolveApiKeyForConfig(cfg, { provider: 'gemini' });
  if (!apiKey) throw new Error('請先在右上角「AI 設定」中填寫 Gemini API Key');

  const winSize = Math.min(60, Math.max(6, Number(cfg.memoryWindow) || 20));
  const validMsgs = getValidStoryMessages(script);
  const slice = validMsgs.slice(-winSize);
  const historyContents = normalizeGeminiContents(slice, validMsgs.length > slice.length);

  const buildGeminiPayload = (model, useThinkingConfig) => {
    const generationConfig = { temperature: Number(cfg.temperature) || 0.8 };
    const sentThinking = Boolean(
      useThinkingConfig && cfg.thinkingLevel && cfg.thinkingLevel !== 'auto' && /^gemini-(?:[3-9]|flash-latest)/i.test(model)
    );
    if (sentThinking) generationConfig.thinkingConfig = { thinkingLevel: cfg.thinkingLevel };
    return {
      body: JSON.stringify({
        system_instruction: { parts: [{ text: buildSystemPrompt(script, { targetModel: model, isFallback: model !== primaryModel }) }] },
        contents: historyContents,
        generationConfig
      }),
      sentThinking
    };
  };

  const curatedFallbacks = [
    'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash',
    'gemini-3.6-flash', 'gemini-4-hydrogen', 'gemini-flash-latest'
  ];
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
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
    const attemptsForThisModel = cfg.autoFallback === false ? 3 : 2;
    let useThinkingConfig = true;

    for (let attempt = 0; attempt < attemptsForThisModel; attempt++) {
      checkUserAborted();
      updateStreamingDraft({
        model,
        statusText: model !== primaryModel
          ? `主模型暫不可用，已自動切換至 ${model}（已同步關鍵線索與劇情脈絡）...`
          : `正在連線 ${model} 進行串流推演...`
      });

      const guard = createStreamGuard();
      const { body: payloadBody, sentThinking } = buildGeminiPayload(model, useThinkingConfig);
      let res;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: payloadBody,
          signal: guard.signal
        });
      } catch (netErr) {
        guard.cleanup();
        if (guard.isUserAborted()) throw new Error('已手動停止推演');
        if (guard.isTimedOut()) {
          failureSummary.push(`${model}(逾時)`);
          failureReasons.push(classifyApiErrorReason(null, '逾時'));
          break;
        }
        if (attempt < attemptsForThisModel - 1) {
          await new Promise(r => setTimeout(r, 900));
          continue;
        }
        failureSummary.push(`${model}(網路錯誤)`);
        failureReasons.push(classifyApiErrorReason(null, '網路錯誤'));
        if (netErr?.message) failureDetails.push(`Network Error · Model: ${model}\n${netErr.message}`);
        break;
      }

      if (res.ok) {
        let thoughtText = '';
        let mainText = '';
        let usage = null;
        let sawFinish = false;
        let fatalStreamReason = '';
        let resolvedModel = '';

        try {
          await readSseStream(res.body, (dataStr) => {
            if (dataStr === '[DONE]') return;
            let chunk;
            try { chunk = JSON.parse(dataStr); } catch { return; }
            if (chunk?.modelVersion && typeof chunk.modelVersion === 'string') resolvedModel = chunk.modelVersion.trim();
            if (chunk?.error) {
              const errMsg = chunk.error.message ? String(chunk.error.message) : JSON.stringify(chunk.error);
              fatalStreamReason = `${model}(${errMsg})`;
              failureReasons.push(classifyApiErrorReason(null, errMsg));
              failureDetails.push(`Stream Error · Model: ${model}\n${JSON.stringify(chunk.error, null, 2)}`);
              return;
            }
            if (chunk?.usageMetadata) {
              const promptTok = chunk.usageMetadata.promptTokenCount || 0;
              const candTok = chunk.usageMetadata.candidatesTokenCount;
              usage = {
                inputTokens: promptTok,
                outputTokens: typeof candTok === 'number' && candTok > 0 ? candTok : Math.max(0, (chunk.usageMetadata.totalTokenCount || 0) - promptTok),
                estimated: false
              };
            }
            const cand = chunk?.candidates?.[0];
            for (const p of cand?.content?.parts || []) {
              if (p.thought && p.text) thoughtText += p.text;
              else if (p.text) mainText += p.text;
            }
            if (cand?.finishReason) {
              if (/^(SAFETY|RECITATION|PROHIBITED_CONTENT|BLOCKLIST|SPII)$/i.test(cand.finishReason)) {
                fatalStreamReason = `${model}(${cand.finishReason})`;
                failureReasons.push(classifyApiErrorReason(null, cand.finishReason));
              } else {
                sawFinish = true;
              }
            }
            const live = extractLiveStreamPreview(mainText, thoughtText);
            updateStreamingDraft({
              model,
              thinking: live.thinking,
              content: live.content,
              statusText: live.content ? '' : 'AI 正在思考劇情...'
            });
          }, { onChunk: guard.resetTimeout, shouldStop: () => Boolean(fatalStreamReason) });
        } catch {
          guard.cleanup();
          if (guard.isUserAborted()) {
            if (appState.activeScriptId === script.id && mainText.trim()) {
              const partial = parseAiOutput(mainText, thoughtText.trim(), script);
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
        if (!sawFinish) {
          failureSummary.push(`${model}(串流未完整結束)`);
          failureReasons.push(classifyApiErrorReason(null, '串流未完整結束'));
          break;
        }
        if (mainText.trim()) {
          const parsed = parseAiOutput(mainText, thoughtText.trim(), script);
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
        throw createApiError('Gemini API 錯誤', res.status, await res.text().catch(() => ''), { model });
      }
      if (res.status === 400) {
        const errText = await res.text().catch(() => '');
        if (/api[_ ]?key|API_KEY_|BILLING_DISABLED|location is not supported|not available in your country|token|context[_ ]?length|too large|exceeds the maximum/i.test(errText)) {
          throw createApiError('Gemini API 錯誤', 400, errText, { model });
        }
        if (sentThinking && useThinkingConfig && /thinking|unknown name|invalid json payload|unsupported/i.test(errText)) {
          useThinkingConfig = false;
          attempt--;
          continue;
        }
        recordHttpFailure(model, 400, errText);
        break;
      }
      if ((res.status === 503 || res.status === 429 || res.status >= 500) && attempt < attemptsForThisModel - 1) {
        const delayMs = retryDelayMs(res, attempt);
        updateStreamingDraft({ model, statusText: `${model} 忙碌中 (${res.status})，${(delayMs / 1000).toFixed(1)} 秒後重試...` });
        await new Promise(r => setTimeout(r, delayMs));
        continue;
      }

      recordHttpFailure(model, res.status, await res.text().catch(() => ''));
      break;
    }

    if (modelIdx === 0 && cfg.autoFallback !== false && !fallbacksLoaded) {
      fallbacksLoaded = true;
      checkUserAborted();
      const discovered = await discoverLatestGeminiModels(apiKey, runtime.activeAbortController?.signal);
      checkUserAborted();
      const novelDiscovered = discovered.filter(m => m && m !== primaryModel && !curatedFallbacks.includes(m)).slice(0, 2);
      const topDiscovered = discovered.filter(m => m && m !== primaryModel && !novelDiscovered.includes(m)).slice(0, 1);
      for (const m of [...novelDiscovered, ...topDiscovered, ...curatedFallbacks]) {
        if (m && !modelsToTry.includes(m) && modelsToTry.length < 6) modelsToTry.push(m);
      }
    }
  }

  const seenLabels = new Set();
  const uniqueReasons = failureReasons.filter(r => r && !seenLabels.has(r.label) && seenLabels.add(r.label));
  let finalMsg = '模型暫時無法輸出，請稍後再試';
  if (uniqueReasons.length === 1) {
    finalMsg = cfg.autoFallback === false
      ? `${uniqueReasons[0].message}（模型 ${primaryModel}）`
      : `${uniqueReasons[0].message}（已自動嘗試 ${modelsToTry.length} 個備援模型）`;
  } else if (uniqueReasons.length > 1) {
    finalMsg = `無法輸出：${uniqueReasons.slice(0, 3).map(r => r.label).join('、')}（已嘗試 ${modelsToTry.length} 個模型），請稍後再試或切換其他引擎`;
  }
  const finalErr = new Error(finalMsg);
  finalErr.reasonLabel = uniqueReasons[0]?.label || '暫時無法輸出';
  const debugSections = [
    ...(failureSummary.length ? [`嘗試紀錄：${failureSummary.join(' → ')}`] : []),
    ...failureDetails
  ];
  if (debugSections.length) finalErr.debugDetail = debugSections.join('\n\n---\n\n');
  throw finalErr;
}

export function resetGeminiModelCache() {
  cachedDiscoveredGeminiModels = null;
  cachedModelsKeyHash = '';
}
