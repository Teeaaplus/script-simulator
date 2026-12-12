// OpenAI & OpenAI-compatible SSE streaming provider (OpenAI / DeepSeek / OpenRouter / Groq)
import { appState, resolveApiKeyForConfig, defaultModelForBaseUrl, isLocalBaseUrl, resolveLocalTimeoutMs, getValidStoryMessages } from '../state.js';
import { buildSystemPrompt, extractLiveStreamPreview, parseAiOutput } from '../prompt-builder.js';
import { createApiError, createStreamError } from './error-utils.js';
import { createStreamGuard, readSseStream, recoverAbortedOrThrow, fetchWithRateLimitRetry } from './stream-utils.js';
import { isGroqBaseUrl, callRealGroq } from './groq.js';

export function resolveOpenaiReasoningEffort(model, thinkingLevel, { isGroq = false } = {}) {
  const level = String(thinkingLevel || '').trim().toLowerCase();
  if (!level || level === 'auto') return null;
  const m = String(model || '').trim().toLowerCase();
  if (!m) return null;
  if (isGroq) {
    if (/(?:^|\/)gpt-oss-/i.test(m)) {
      return ['low', 'medium', 'high'].includes(level) ? level : null;
    }
    if (/(?:^|\/)qwen3/i.test(m)) {
      return level === 'low' ? null : 'default';
    }
    return null;
  }
  if (/(?:^|\/)(?:o[134](?:-|$)|gpt-5|gpt-6|gpt-oss-)/i.test(m)) {
    return ['low', 'medium', 'high'].includes(level) ? level : null;
  }
  return null;
}

export async function callRealOpenAI(script, overrides = {}, { updateStreamingDraft = () => {} } = {}) {
  const cfg = appState.aiConfig;
  const baseUrl = (overrides.baseUrl || cfg.baseUrl || 'https://api.openai.com/v1').trim().replace(/\/+$/, '');
  const isLocal = isLocalBaseUrl(baseUrl);
  if (!baseUrl.startsWith('https://') && !isLocal) {
    throw new Error('基於安全限制，API Base URL 必須以 https:// 開頭（本機僅限 http://localhost 或 http://127.0.0.1）');
  }
  const apiKey = resolveApiKeyForConfig(cfg, {
    provider: overrides.providerKey === 'xai' ? 'xai' : 'openai',
    baseUrl
  });
  if (!apiKey && !isLocal) throw new Error(`請先在右上角「AI 設定」中填寫 ${overrides.providerLabel || 'API'} 金鑰`);

  const providerLabel = overrides.providerLabel || 'OpenAI 相容';
  const model = (cfg.model || overrides.defaultModel || defaultModelForBaseUrl(baseUrl)).trim();
  if (!overrides.providerKey && isGroqBaseUrl(baseUrl)) {
    return callRealGroq(script, { baseUrl, apiKey, model, updateStreamingDraft });
  }
  const winSize = Math.min(60, Math.max(6, Number(cfg.memoryWindow) || 20));
  const msgs = [
    { role: 'system', content: buildSystemPrompt(script, { targetModel: model }) },
    ...getValidStoryMessages(script).slice(-winSize).map(m => ({
      role: m.role === 'ai' ? 'assistant' : 'user',
      content: m.role === 'director' ? `[導演指令] ${m.content}` : m.content
    }))
  ];

  updateStreamingDraft({ model, statusText: `正在連線 ${providerLabel} (${model}) 進行串流推演...` });
  const guard = createStreamGuard(isLocal ? resolveLocalTimeoutMs(cfg) : 25000);
  let rawContent = '';
  let reasoning = '';
  let resolvedModel = '';

  const reasoningEffort = !overrides.providerKey
    ? resolveOpenaiReasoningEffort(model, cfg.thinkingLevel, { isGroq: false })
    : null;
  const buildReqBody = (includeReasoning) => {
    const payload = { model, messages: msgs, temperature: Number(cfg.temperature) || 0.8, stream: true };
    if (includeReasoning && reasoningEffort) payload.reasoning_effort = reasoningEffort;
    return JSON.stringify(payload);
  };
  const sendRequest = (includeReasoning) => fetchWithRateLimitRetry(
    () => fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: apiKey ? { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` } : { 'Content-Type': 'application/json' },
      body: buildReqBody(includeReasoning),
      signal: guard.signal
    }),
    {
      maxRetries: 2,
      signal: guard.signal,
      onRetry: ({ attempt, maxRetries, status, delayMs }) => {
        guard.resetTimeout();
        updateStreamingDraft({
          model,
          statusText: `${providerLabel} 暫時限流 (${status})，${(delayMs / 1000).toFixed(1)} 秒後自動重試 (${attempt}/${maxRetries})...`
        });
      }
    }
  );

  try {
    let res = await sendRequest(true);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      if (res.status === 400 && reasoningEffort && /reasoning_effort|unsupported/i.test(errText)) {
        guard.resetTimeout();
        res = await sendRequest(false);
        if (!res.ok) {
          throw createApiError(`${providerLabel} API 錯誤`, res.status, await res.text().catch(() => ''), { model });
        }
      } else {
        throw createApiError(`${providerLabel} API 錯誤`, res.status, errText, { model });
      }
    }

    if ((res.headers.get('content-type') || '').includes('text/event-stream') && res.body) {
      let sawStreamEnd = false;
      await readSseStream(res.body, (dataStr) => {
        if (dataStr === '[DONE]') {
          sawStreamEnd = true;
          return;
        }
        let chunk;
        try { chunk = JSON.parse(dataStr); } catch { return; }
        if (chunk?.model && typeof chunk.model === 'string') resolvedModel = chunk.model.trim();
        if (chunk?.error) throw createStreamError(`${providerLabel} 串流錯誤`, chunk.error, { model });

        const choice0 = chunk?.choices?.[0];
        const delta = choice0?.delta;
        if (delta?.reasoning_content) reasoning += delta.reasoning_content;
        if (delta?.reasoning) reasoning += delta.reasoning;
        if (delta?.content) rawContent += delta.content;
        if (choice0?.finish_reason === 'content_filter') throw new Error(`${providerLabel} 因安全過濾拒絕輸出`);
        if (choice0?.finish_reason) sawStreamEnd = true;

        const live = extractLiveStreamPreview(rawContent, reasoning);
        updateStreamingDraft({
          model,
          thinking: live.thinking,
          content: live.content,
          statusText: live.content ? '' : 'AI 正在思考劇情...'
        });
      }, { onChunk: guard.resetTimeout });

      if (!sawStreamEnd) throw new Error(`${providerLabel} 串流中途異常中斷，未收到完整回覆`);
    } else {
      const data = await res.json();
      if (data?.model && typeof data.model === 'string') resolvedModel = data.model.trim();
      const choice = data?.choices?.[0]?.message;
      rawContent = choice?.content || '';
      reasoning = choice?.reasoning_content || choice?.reasoning || '';
    }
  } catch (err) {
    return recoverAbortedOrThrow({
      err, guard, script, rawContent, reasoning, model,
      timeoutMsg: `${providerLabel} API 連線逾時（${model}）`
    });
  } finally {
    guard.cleanup();
  }

  if (!rawContent.trim()) throw new Error('API 未回傳有效內容');
  const parsed = parseAiOutput(rawContent, reasoning, script);
  parsed.usedModel = resolvedModel || model;
  if (resolvedModel && resolvedModel !== model) parsed.fallbackFrom = model;
  return parsed;
}
