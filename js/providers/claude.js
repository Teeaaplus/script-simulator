// Anthropic Claude native Messages API SSE streaming provider
import { appState, resolveApiKeyForConfig, getValidStoryMessages } from '../state.js';
import { buildSystemPrompt, extractLiveStreamPreview, parseAiOutput } from '../prompt-builder.js';
import { createApiError, createStreamError } from './error-utils.js';
import { createStreamGuard, readSseStream, recoverAbortedOrThrow, fetchWithRateLimitRetry } from './stream-utils.js';

export function normalizeClaudeMessages(rawSlice, hasOlderHistory = false) {
  const normalized = [];
  for (const m of rawSlice) {
    const role = m.role === 'ai' ? 'assistant' : 'user';
    const text = (m.role === 'director' ? `[導演指令] ${m.content}` : String(m.content || '')).trim();
    if (!text) continue;
    if (normalized.length > 0 && normalized[normalized.length - 1].role === role) {
      normalized[normalized.length - 1].content += `\n\n${text}`;
    } else {
      normalized.push({ role, content: text });
    }
  }
  if (normalized.length === 0) {
    return [{
      role: 'user',
      content: hasOlderHistory ? '請承接前情提要與劇本設定，繼續推進下一幕劇情。' : '請根據劇本設定展開第一幕。'
    }];
  }
  if (normalized[0].role === 'assistant') {
    normalized.unshift({
      role: 'user',
      content: hasOlderHistory
        ? '（以下為前文延續段落，請作為前文背景承接）'
        : '（以下為劇本既有開場段落，請作為前文背景承接，勿重複開場）'
    });
  }
  if (normalized[normalized.length - 1].role === 'assistant') {
    normalized.push({ role: 'user', content: '請承接上述劇情繼續自然推進下一段發展。' });
  }
  return normalized;
}

export async function callRealClaude(script, { updateStreamingDraft }) {
  const cfg = appState.aiConfig;
  const apiKey = resolveApiKeyForConfig(cfg, { provider: 'claude' });
  if (!apiKey) throw new Error('請先在右上角「AI 設定」中填寫 Anthropic Claude API Key');

  const model = (cfg.model || 'claude-sonnet-5-5').trim();
  const winSize = Math.min(60, Math.max(6, Number(cfg.memoryWindow) || 20));
  const allValid = getValidStoryMessages(script);
  const slice = allValid.slice(-winSize);
  const normalizedMsgs = normalizeClaudeMessages(slice, allValid.length > slice.length);

  updateStreamingDraft({ model, statusText: `正在連線 Claude (${model}) 進行串流推演...` });
  const guard = createStreamGuard();
  let rawContent = '';
  let reasoning = '';
  let resolvedModel = '';

  try {
    const res = await fetchWithRateLimitRetry(
      () => fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify({
          model,
          max_tokens: 4096,
          system: buildSystemPrompt(script, { targetModel: model }),
          messages: normalizedMsgs,
          stream: true
        }),
        signal: guard.signal
      }),
      {
        maxRetries: 2,
        signal: guard.signal,
        onRetry: ({ attempt, maxRetries, status, delayMs }) => {
          guard.resetTimeout();
          updateStreamingDraft({
            model,
            statusText: `Claude 暫時限流 (${status})，${(delayMs / 1000).toFixed(1)} 秒後自動重試 (${attempt}/${maxRetries})...`
          });
        }
      }
    );

    if (!res.ok) {
      throw createApiError('Claude API 錯誤', res.status, await res.text().catch(() => ''), { model });
    }

    if ((res.headers.get('content-type') || '').includes('text/event-stream') && res.body) {
      let sawMessageStop = false;
      await readSseStream(res.body, (dataStr) => {
        if (dataStr === '[DONE]') return;
        let evt;
        try { evt = JSON.parse(dataStr); } catch { return; }
        if (evt?.type === 'message_start' && evt?.message?.model) resolvedModel = String(evt.message.model).trim();
        if (evt?.type === 'error' || evt?.error) throw createStreamError('Claude 串流錯誤', evt, { model });
        if (evt?.type === 'message_delta' && evt?.delta?.stop_reason === 'refusal') {
          throw new Error('Claude 因政策限制拒絕此次推演');
        }
        if (evt?.type === 'message_stop' || (evt?.type === 'message_delta' && evt?.delta?.stop_reason)) {
          sawMessageStop = true;
        }
        if (evt?.type === 'content_block_delta' && evt.delta) {
          if (evt.delta.type === 'thinking_delta' && evt.delta.thinking) reasoning += evt.delta.thinking;
          else if (evt.delta.type === 'text_delta' && evt.delta.text) rawContent += evt.delta.text;
          const live = extractLiveStreamPreview(rawContent, reasoning);
          updateStreamingDraft({
            model,
            thinking: live.thinking,
            content: live.content,
            statusText: live.content ? '' : 'Claude 正在思考劇情...'
          });
        }
      }, { onChunk: guard.resetTimeout });

      if (!sawMessageStop) throw new Error('Claude 串流中途異常中斷，未收到完整回覆');
    } else {
      const data = await res.json();
      if (data?.model && typeof data.model === 'string') resolvedModel = data.model.trim();
      const blocks = Array.isArray(data?.content) ? data.content : [];
      for (const b of blocks) {
        if (b?.type === 'thinking' && b.thinking) reasoning += b.thinking;
        else if (b?.type === 'text' && b.text) rawContent += b.text;
      }
    }
  } catch (err) {
    return recoverAbortedOrThrow({
      err, guard, script, rawContent, reasoning, model,
      timeoutMsg: `Claude API 連線逾時（${model}）`
    });
  } finally {
    guard.cleanup();
  }

  if (!rawContent.trim()) throw new Error('Claude API 未回傳有效內容');
  const parsed = parseAiOutput(rawContent, reasoning, script);
  parsed.usedModel = resolvedModel || model;
  if (resolvedModel && resolvedModel !== model) parsed.fallbackFrom = model;
  return parsed;
}
