// OpenAI & OpenAI-compatible SSE streaming provider (OpenAI / DeepSeek / OpenRouter / Groq)
import { appState, runtime, normalizeBaseUrlKey, defaultModelForBaseUrl, getValidStoryMessages } from '../state.js';
import { buildSystemPrompt, extractLiveStreamPreview, parseAiOutput } from '../prompt-builder.js';
import { createApiError } from './error-utils.js';

export async function callRealOpenAI(script, overrides = {}, { updateStreamingDraft = () => {} } = {}) {
  const cfg = appState.aiConfig;
  const baseUrl = (overrides.baseUrl || cfg.baseUrl || 'https://api.openai.com/v1').trim().replace(/\/+$/, '');
  if (!baseUrl.startsWith('https://')) {
    throw new Error('基於安全限制，API Base URL 必須以 https:// 開頭');
  }
  const apiKey = (
    overrides.providerKey === 'xai'
      ? (cfg.apiKeys?.xai || (cfg.provider === 'xai' ? cfg.apiKey : ''))
      : (cfg.apiKeysByBaseUrl?.[normalizeBaseUrlKey(baseUrl)] || (cfg.provider === 'openai' ? cfg.apiKey : ''))
  ).trim();
  if (!apiKey) throw new Error(`請先在右上角「AI 設定」中填寫 ${overrides.providerLabel || 'API'} 金鑰`);

  const defaultModel = overrides.defaultModel || defaultModelForBaseUrl(baseUrl);
  const providerLabel = overrides.providerLabel || 'OpenAI 相容';
  const model = (cfg.model || defaultModel).trim();
  const systemPrompt = buildSystemPrompt(script, { targetModel: model });
  const winSize = Math.min(60, Math.max(6, Number(cfg.memoryWindow) || 20));
  const validMsgs = getValidStoryMessages(script);
  const msgs = [
    { role: 'system', content: systemPrompt },
    ...validMsgs.slice(-winSize).map(m => ({
      role: m.role === 'ai' ? 'assistant' : 'user',
      content: m.role === 'director' ? `[導演指令] ${m.content}` : m.content
    }))
  ];

  updateStreamingDraft({ model, statusText: `正在連線 ${providerLabel} (${model}) 進行串流推演...` });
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

  let rawContent = '';
  let reasoning = '';
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages: msgs,
        temperature: Number(cfg.temperature) || 0.8,
        stream: true
      }),
      signal: reqController.signal
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw createApiError(`${providerLabel} API 錯誤`, res.status, errText, { model });
    }

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('text/event-stream') && res.body) {
      let sawStreamEnd = false;
      const processLine = (rawLine) => {
        const trimmed = rawLine.trim();
        if (!trimmed.startsWith('data:')) return;
        const dataStr = trimmed.slice(5).trim();
        if (!dataStr) return;
        if (dataStr === '[DONE]') {
          sawStreamEnd = true;
          return;
        }
        let chunk;
        try {
          chunk = JSON.parse(dataStr);
        } catch (parseErr) {
          return;
        }
        if (chunk?.error) {
          const streamErr = new Error(`${providerLabel} 錯誤：${chunk.error.message || JSON.stringify(chunk.error)}`);
          streamErr.debugDetail = `Stream Error · Model: ${model}\n${JSON.stringify(chunk.error, null, 2)}`;
          throw streamErr;
        }
        const choice0 = chunk?.choices?.[0];
        const delta = choice0?.delta;
        if (delta?.reasoning_content) reasoning += delta.reasoning_content;
        if (delta?.reasoning) reasoning += delta.reasoning;
        if (delta?.content) rawContent += delta.content;
        if (choice0?.finish_reason === 'content_filter') {
          throw new Error(`${providerLabel} 因安全過濾拒絕輸出`);
        }
        if (choice0?.finish_reason) {
          sawStreamEnd = true;
        }
        const live = extractLiveStreamPreview(rawContent, reasoning);
        updateStreamingDraft({
          model,
          thinking: live.thinking,
          content: live.content,
          statusText: live.content ? '' : 'AI 正在思考劇情...'
        });
      };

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
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        for (const line of buffer.split('\n')) {
          processLine(line);
        }
      }
      if (!sawStreamEnd) {
        throw new Error(`${providerLabel} 串流中途異常中斷，未收到完整回覆`);
      }
    } else {
      const data = await res.json();
      const choice = data?.choices?.[0]?.message;
      rawContent = choice?.content || '';
      reasoning = choice?.reasoning_content || choice?.reasoning || '';
    }
  } catch (err) {
    if (userAborted) {
      if (appState.activeScriptId === script.id && rawContent.trim()) {
        const partial = parseAiOutput(rawContent, reasoning, script);
        partial.usedModel = model;
        return partial;
      }
      throw new Error('已手動停止推演');
    }
    if (timedOut) {
      throw new Error(`${providerLabel} API 連線逾時（${model}）`);
    }
    throw err;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }

  if (!rawContent.trim()) throw new Error('API 未回傳有效內容');
  const parsed = parseAiOutput(rawContent, reasoning, script);
  parsed.usedModel = model;
  return parsed;
}

