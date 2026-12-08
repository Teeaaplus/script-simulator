// Google Gemini native SSE streaming provider with dynamic discovery & failover
import { appState, runtime, getValidStoryMessages } from '../state.js';
import { buildSystemPrompt, extractLiveStreamPreview, parseAiOutput } from '../prompt-builder.js';
import { createApiError, parseApiErrorBody, classifyApiErrorReason } from './error-utils.js';

let cachedDiscoveredGeminiModels = null;
let cachedModelsKeyHash = '';

export async function discoverLatestGeminiModels(apiKey, externalSignal = null) {
  if (externalSignal?.aborted) return [];
  const keySig = apiKey.slice(0, 10) + ':' + apiKey.length;
  if (cachedDiscoveredGeminiModels && cachedModelsKeyHash === keySig) {
    return cachedDiscoveredGeminiModels;
  }
  const ctrl = new AbortController();
  const timeoutId = setTimeout(() => ctrl.abort(), 5000);
  const onAbort = () => ctrl.abort();
  if (externalSignal) {
    externalSignal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
      headers: { 'x-goog-api-key': apiKey },
      signal: ctrl.signal
    });
    if (!res.ok) return [];
    const data = await res.json();
    const excluded = /(tts|image|live|transcribe|embedding|aqa|vision|nano-banana|audio|robotics|computer-use|argon|1\.0|1\.5|2\.0|2\.5)/i;
    const models = (data.models || [])
      .filter(m =>
        m.name &&
        /^models\/gemini-/i.test(m.name) &&
        !excluded.test(m.name) &&
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent')
      )
      .map(m => m.name.replace(/^models\//, ''));

    // Prioritize Free-Tier friendly Flash / Hydrogen models ahead of paid-only Pro / Carbon / Neon models
    models.sort((a, b) => {
      const score = (id) => {
        if (id === 'gemini-flash-latest') return 900;
        const m = id.match(/gemini-(\d+)(?:\.(\d+))?/i);
        const major = m ? parseInt(m[1], 10) : 0;
        const minor = m && m[2] ? parseInt(m[2], 10) : 0;
        let s = major * 100 + minor * 10;
        if (/hydrogen|flash/i.test(id)) s += 200;
        if (/carbon|neon|pro/i.test(id)) s -= 300;
        if (/lite/i.test(id)) s -= 1;
        return s;
      };
      return score(b) - score(a);
    });

    cachedDiscoveredGeminiModels = models;
    cachedModelsKeyHash = keySig;
    return models;
  } catch (e) {
    return [];
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onAbort);
    }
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
  const apiKey = (cfg.apiKeys?.gemini || (cfg.provider === 'gemini' ? cfg.apiKey : '') || '').trim();
  if (!apiKey) throw new Error('請先在右上角「AI 設定」中填寫 Gemini API Key');

  const winSize = Math.min(60, Math.max(6, Number(cfg.memoryWindow) || 20));
  const validMsgs = getValidStoryMessages(script);
  const slice = validMsgs.slice(-winSize);
  const historyContents = normalizeGeminiContents(slice, validMsgs.length > slice.length);

  const buildGeminiPayload = (model, useThinkingConfig) => {
    const systemPrompt = buildSystemPrompt(script, {
      targetModel: model,
      isFallback: model !== primaryModel
    });
    const generationConfig = {
      temperature: Number(cfg.temperature) || 0.8
    };
    const sentThinking = Boolean(
      useThinkingConfig &&
      cfg.thinkingLevel &&
      cfg.thinkingLevel !== 'auto' &&
      /^gemini-(?:[3-9]|flash-latest)/i.test(model)
    );
    if (sentThinking) {
      generationConfig.thinkingConfig = { thinkingLevel: cfg.thinkingLevel };
    }
    return {
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: historyContents,
        generationConfig
      }),
      sentThinking
    };
  };

  // Start with primary model only; run lazy discovery & build fallback queue only if primary fails
  const curatedFallbacks = [
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-4-hydrogen',
    'gemini-flash-latest'
  ];
  const modelsToTry = [primaryModel];
  let fallbacksLoaded = false;
  const failureSummary = [];
  const failureDetails = [];
  const failureReasons = [];

  for (let modelIdx = 0; modelIdx < modelsToTry.length; modelIdx++) {
    const model = modelsToTry[modelIdx];
    if (runtime.activeAbortController && runtime.activeAbortController.signal.aborted) {
      throw new Error('已手動停止推演');
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
    const attemptsForThisModel = cfg.autoFallback === false ? 3 : 2;
    let useThinkingConfig = true;

    for (let attempt = 0; attempt < attemptsForThisModel; attempt++) {
      if (runtime.activeAbortController && runtime.activeAbortController.signal.aborted) {
        throw new Error('已手動停止推演');
      }
      const statusMsg = model !== primaryModel
        ? `主模型暫不可用，已自動切換至 ${model}（已同步關鍵線索與劇情脈絡）...`
        : `正在連線 ${model} 進行串流推演...`;
      updateStreamingDraft({ model, statusText: statusMsg });

      const reqController = new AbortController();
      let userAborted = false;
      const onUserAbort = () => {
        userAborted = true;
        reqController.abort();
      };
      if (runtime.activeAbortController) {
        runtime.activeAbortController.signal.addEventListener('abort', onUserAbort, { once: true });
      }
      let timedOut = false;
      let timeoutId = null;
      const resetChunkTimeout = () => {
        if (timeoutId) clearTimeout(timeoutId);
        timeoutId = setTimeout(() => {
          timedOut = true;
          reqController.abort();
        }, 25000);
      };
      resetChunkTimeout();

      const { body: payloadBody, sentThinking } = buildGeminiPayload(model, useThinkingConfig);
      let res;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey
          },
          body: payloadBody,
          signal: reqController.signal
        });
      } catch (netErr) {
        if (timeoutId) clearTimeout(timeoutId);
        if (userAborted) {
          throw new Error('已手動停止推演');
        }
        if (timedOut) {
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
        if (netErr?.message) {
          failureDetails.push(`Network Error · Model: ${model}\n${netErr.message}`);
        }
        break;
      }

      if (res.ok) {
        let thoughtText = '';
        let mainText = '';
        let usage = null;
        let sawFinish = false;
        let fatalStreamReason = '';
        const processLine = (rawLine) => {
          const trimmed = rawLine.trim();
          if (!trimmed.startsWith('data:')) return;
          const dataStr = trimmed.slice(5).trim();
          if (!dataStr || dataStr === '[DONE]') return;
          let chunk;
          try {
            chunk = JSON.parse(dataStr);
          } catch (parseErr) {
            return;
          }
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
            const outTok = typeof candTok === 'number' && candTok > 0
              ? candTok
              : Math.max(0, (chunk.usageMetadata.totalTokenCount || 0) - promptTok);
            usage = {
              inputTokens: promptTok,
              outputTokens: outTok,
              estimated: false
            };
          }
          const cand = chunk?.candidates?.[0];
          const parts = cand?.content?.parts || [];
          for (const p of parts) {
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
        };

        try {
          const reader = res.body.getReader();
          const decoder = new TextDecoder('utf-8');
          let buffer = '';

          while (true) {
            resetChunkTimeout();
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';
            for (const line of lines) {
              processLine(line);
              if (fatalStreamReason) break;
            }
            if (fatalStreamReason) break;
          }
          buffer += decoder.decode();
          if (!fatalStreamReason && buffer.trim()) {
            for (const line of buffer.split('\n')) {
              processLine(line);
              if (fatalStreamReason) break;
            }
          }
        } catch (streamErr) {
          if (timeoutId) clearTimeout(timeoutId);
          if (userAborted && appState.activeScriptId === script.id && mainText.trim()) {
            const partial = parseAiOutput(mainText, thoughtText.trim(), script);
            partial.usedModel = model;
            return partial;
          }
          if (userAborted) {
            throw new Error('已手動停止推演');
          }
          failureSummary.push(timedOut ? `${model}(串流逾時)` : `${model}(串流中斷)`);
          failureReasons.push(classifyApiErrorReason(null, timedOut ? '逾時' : '串流中斷'));
          break;
        } finally {
          if (timeoutId) clearTimeout(timeoutId);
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
          parsed.usedModel = model;
          if (usage) parsed.usage = usage;
          return parsed;
        }
        failureSummary.push(`${model}(空回覆)`);
        failureReasons.push(classifyApiErrorReason(null, '空回覆'));
        break;
      }

      if (timeoutId) clearTimeout(timeoutId);
      // Auth/Key/Payment errors: stop immediately, switching models won't help
      if (res.status === 401 || res.status === 402 || res.status === 403) {
        const errText = await res.text().catch(() => '');
        throw createApiError('Gemini API 錯誤', res.status, errText, { model });
      }

      // Inspect 400 body: stop immediately on invalid key/location/context errors; only retry if thinkingConfig caused it
      if (res.status === 400) {
        const errText = await res.text().catch(() => '');
        if (/api[_ ]?key|API_KEY_|BILLING_DISABLED|location is not supported|not available in your country/i.test(errText)) {
          throw createApiError('Gemini API 錯誤', 400, errText, { model });
        }
        if (/token|context[_ ]?length|too large|exceeds the maximum/i.test(errText)) {
          throw createApiError('Gemini API 錯誤', 400, errText, { model });
        }
        if (sentThinking && useThinkingConfig && /thinking|unknown name|invalid json payload|unsupported/i.test(errText)) {
          useThinkingConfig = false;
          attempt--;
          continue;
        }
        const parsed = parseApiErrorBody(errText, res.status);
        if (parsed.rawDetail) {
          failureDetails.push(`HTTP ${res.status} · Model: ${model}\n${parsed.rawDetail}`);
        }
        failureSummary.push(parsed.summary && parsed.summary !== '無詳細錯誤訊息' ? `${model}(400：${parsed.summary})` : `${model}(400)`);
        failureReasons.push(classifyApiErrorReason(400, `${parsed.summary} ${errText}`));
        break;
      }

      if (res.status === 404) {
        const errText = await res.text().catch(() => '');
        const parsed = parseApiErrorBody(errText, res.status);
        if (parsed.rawDetail) {
          failureDetails.push(`HTTP ${res.status} · Model: ${model}\n${parsed.rawDetail}`);
        }
        failureSummary.push(parsed.summary && parsed.summary !== '無詳細錯誤訊息' ? `${model}(404：${parsed.summary})` : `${model}(404)`);
        failureReasons.push(classifyApiErrorReason(404, `${parsed.summary} ${errText}`));
        break;
      }

      if ((res.status === 503 || res.status === 429 || res.status >= 500) && attempt < attemptsForThisModel - 1) {
        const delayMs = 1200 * Math.pow(2, attempt);
        updateStreamingDraft({ model, statusText: `${model} 忙碌中 (${res.status})，${(delayMs / 1000).toFixed(1)} 秒後重試...` });
        await new Promise(r => setTimeout(r, delayMs));
        continue;
      }

      const errText = await res.text().catch(() => '');
      const parsed = parseApiErrorBody(errText, res.status);
      if (parsed.rawDetail) {
        failureDetails.push(`HTTP ${res.status} · Model: ${model}\n${parsed.rawDetail}`);
      }
      failureSummary.push(parsed.summary && parsed.summary !== '無詳細錯誤訊息' ? `${model}(${res.status}：${parsed.summary})` : `${model}(${res.status})`);
      failureReasons.push(classifyApiErrorReason(res.status, `${parsed.summary} ${errText}`));
      break;
    }

    if (modelIdx === 0 && cfg.autoFallback !== false && !fallbacksLoaded) {
      fallbacksLoaded = true;
      if (runtime.activeAbortController && runtime.activeAbortController.signal.aborted) {
        throw new Error('已手動停止推演');
      }
      const discovered = await discoverLatestGeminiModels(apiKey, runtime.activeAbortController?.signal);
      if (runtime.activeAbortController && runtime.activeAbortController.signal.aborted) {
        throw new Error('已手動停止推演');
      }
      const novelDiscovered = discovered.filter(m => m && m !== primaryModel && !curatedFallbacks.includes(m)).slice(0, 2);
      const topDiscovered = discovered.filter(m => m && m !== primaryModel && !novelDiscovered.includes(m)).slice(0, 1);
      for (const m of [...novelDiscovered, ...topDiscovered, ...curatedFallbacks]) {
        if (m && !modelsToTry.includes(m) && modelsToTry.length < 6) {
          modelsToTry.push(m);
        }
      }
    }
  }

  const uniqueReasons = [];
  const seenLabels = new Set();
  for (const r of failureReasons) {
    if (r && !seenLabels.has(r.label)) {
      seenLabels.add(r.label);
      uniqueReasons.push(r);
    }
  }
  let finalMsg;
  if (uniqueReasons.length === 1) {
    finalMsg = cfg.autoFallback === false
      ? `${uniqueReasons[0].message}（模型 ${primaryModel}）`
      : `${uniqueReasons[0].message}（已自動嘗試 ${modelsToTry.length} 個備援模型）`;
  } else if (uniqueReasons.length > 1) {
    finalMsg = `無法輸出：${uniqueReasons.slice(0, 3).map(r => r.label).join('、')}（已嘗試 ${modelsToTry.length} 個模型），請稍後再試或切換其他引擎`;
  } else {
    finalMsg = '模型暫時無法輸出，請稍後再試';
  }
  const finalErr = new Error(finalMsg);
  finalErr.reasonLabel = uniqueReasons[0]?.label || '暫時無法輸出';
  const debugSections = [];
  if (failureSummary.length > 0) {
    debugSections.push(`嘗試紀錄：${failureSummary.join(' → ')}`);
  }
  if (failureDetails.length > 0) {
    debugSections.push(...failureDetails);
  }
  if (debugSections.length > 0) {
    finalErr.debugDetail = debugSections.join('\n\n---\n\n');
  }
  throw finalErr;
}



export function resetGeminiModelCache() {
  cachedDiscoveredGeminiModels = null;
  cachedModelsKeyHash = '';
}
