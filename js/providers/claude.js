// Anthropic Claude native Messages API SSE streaming provider
import { appState, runtime, getValidStoryMessages } from '../state.js';
import { buildSystemPrompt, extractLiveStreamPreview, parseAiOutput } from '../prompt-builder.js';
import { createApiError } from './error-utils.js';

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
    if (hasOlderHistory && normalized.length > 1) {
      normalized.shift();
    } else {
      normalized.unshift({
        role: 'user',
        content: '（以下為劇本既有開場段落，請作為前文背景承接，勿重複開場）'
      });
    }
  }
  if (normalized[normalized.length - 1].role === 'assistant') {
    normalized.push({ role: 'user', content: '請承接上述劇情繼續自然推進下一段發展。' });
  }
  return normalized;
}

export async function callRealClaude(script, { updateStreamingDraft }) {
  const cfg = appState.aiConfig;
  const apiKey = (cfg.apiKeys?.claude || (cfg.provider === 'claude' ? cfg.apiKey : '') || '').trim();
  if (!apiKey) throw new Error('請先在右上角「AI 設定」中填寫 Anthropic Claude API Key');

  const model = (cfg.model || 'claude-sonnet-5-5').trim();
  const systemPrompt = buildSystemPrompt(script, { targetModel: model });
  const winSize = Math.min(60, Math.max(6, Number(cfg.memoryWindow) || 20));
  const allValid = getValidStoryMessages(script);
  const slice = allValid.slice(-winSize);
  const normalizedMsgs = normalizeClaudeMessages(slice, allValid.length > slice.length);

  updateStreamingDraft({ model, statusText: `正在連線 Claude (${model}) 進行串流推演...` });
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
    const res = await fetch('https://api.anthropic.com/v1/messages', {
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
        system: systemPrompt,
        messages: normalizedMsgs,
        stream: true
      }),
      signal: reqController.signal
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw createApiError('Claude API 錯誤', res.status, errText, { model });
    }

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('text/event-stream') && res.body) {
      let sawMessageStop = false;
      const processLine = (rawLine) => {
        const trimmed = rawLine.trim();
        if (!trimmed.startsWith('data:')) return;
        const dataStr = trimmed.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') return;
        let evt;
        try {
          evt = JSON.parse(dataStr);
        } catch (parseErr) {
          return;
        }
        if (evt?.type === 'error' || evt?.error) {
          const streamErr = new Error(`Claude 串流錯誤：${evt?.error?.message || evt?.message || JSON.stringify(evt)}`);
          streamErr.debugDetail = `Stream Error · Model: ${model}\n${JSON.stringify(evt, null, 2)}`;
          throw streamErr;
        }
        if (evt?.type === 'message_delta' && evt?.delta?.stop_reason === 'refusal') {
          throw new Error('Claude 因政策限制拒絕此次推演');
        }
        if (evt?.type === 'message_stop' || (evt?.type === 'message_delta' && evt?.delta?.stop_reason)) {
          sawMessageStop = true;
        }
        if (evt?.type === 'content_block_delta' && evt.delta) {
          if (evt.delta.type === 'thinking_delta' && evt.delta.thinking) {
            reasoning += evt.delta.thinking;
          } else if (evt.delta.type === 'text_delta' && evt.delta.text) {
            rawContent += evt.delta.text;
          }
          const live = extractLiveStreamPreview(rawContent, reasoning);
          updateStreamingDraft({
            model,
            thinking: live.thinking,
            content: live.content,
            statusText: live.content ? '' : 'Claude 正在思考劇情...'
          });
        }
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
      if (!sawMessageStop) {
        throw new Error('Claude 串流中途異常中斷，未收到完整回覆');
      }
    } else {
      const data = await res.json();
      const blocks = Array.isArray(data?.content) ? data.content : [];
      for (const b of blocks) {
        if (b?.type === 'thinking' && b.thinking) reasoning += b.thinking;
        else if (b?.type === 'text' && b.text) rawContent += b.text;
      }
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
      throw new Error(`Claude API 連線逾時（${model}）`);
    }
    throw err;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }

  if (!rawContent.trim()) throw new Error('Claude API 未回傳有效內容');
  const parsed = parseAiOutput(rawContent, reasoning, script);
  parsed.usedModel = model;
  return parsed;
}

