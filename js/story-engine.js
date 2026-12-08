// Story engine: streaming orchestrator, AI provider dispatch, and auto-summarizer
import {
  appState,
  runtime,
  getActiveScript,
  getActiveAct,
  getValidStoryMessages,
  getLatestAiMessage,
  normalizeBaseUrlKey,
  defaultModelForBaseUrl,
  uid,
  nowTimeStr,
  renderFormattedStory,
  estimateTokens
} from './state.js';
import { saveState } from './storage.js';
import {
  buildSystemPrompt,
  buildContextualFallbacks,
  buildRefreshSuggestionsPrompt,
  parseRefreshedSuggestions,
  buildMockRefreshedSuggestions,
  applyClueUpdates
} from './prompt-builder.js';
import {
  insertNewCharactersBelowProtagonist,
  applyCharacterStatusUpdates,
  parseCharacterSyncJson,
  previewCharacterStateSync,
  applyCharacterStateSync,
  stripParentheticalName
} from './character-manager.js';
import { createSnapshot } from './timeline.js';
import { callRealGemini } from './providers/gemini.js';
import { callRealOpenAI } from './providers/openai.js';
import { callRealClaude } from './providers/claude.js';
import { callRealXai } from './providers/xai.js';
import { generateMockThinkingAndReply } from './providers/mock.js';
import { createApiError, classifyApiErrorReason } from './providers/error-utils.js';

const engineHooks = {
  showToast: () => {},
  openConfirm: (_t, _m, onOk) => onOk(),
  renderMessages: () => {},
  renderPlotTab: () => {},
  renderCharactersTab: () => {},
  renderInputModeButtons: () => {},
  applyThemeAndFont: () => {},
  scrollToBottom: () => {}
};

export function setEngineHooks(hooks = {}) {
  Object.assign(engineHooks, hooks);
}

async function requestSingleTurnPrompt(prompt, errPrefix, temperature = 0.4) {
  const cfg = appState.aiConfig;
  if (cfg.provider === 'gemini') {
    const apiKey = (cfg.apiKeys?.gemini || cfg.apiKey || '').trim();
    if (!apiKey) throw new Error('請先在「AI 設定」填寫 Gemini API Key');
    const model = (cfg.model || 'gemini-3.5-flash-lite').trim().replace(/^models\//, '');
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature }
      })
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw createApiError(`Gemini ${errPrefix}失敗`, res.status, errText, { model });
    }
    const data = await res.json();
    const parts = data?.candidates?.[0]?.content?.parts || [];
    return parts.filter(p => !p.thought && p.text).map(p => p.text).join('').trim();
  }
  if (cfg.provider === 'claude') {
    const apiKey = (cfg.apiKeys?.claude || cfg.apiKey || '').trim();
    if (!apiKey) throw new Error('請先在「AI 設定」填寫 Claude API Key');
    const model = (cfg.model || 'claude-sonnet-5-5').trim();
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
        max_tokens: 1536,
        messages: [{ role: 'user', content: prompt }],
        stream: false
      })
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw createApiError(`Claude ${errPrefix}失敗`, res.status, errText, { model });
    }
    const data = await res.json();
    const blocks = Array.isArray(data?.content) ? data.content : [];
    return blocks.filter(b => b?.type === 'text' && b.text).map(b => b.text).join('').trim();
  }
  const baseUrl = (cfg.provider === 'xai' ? 'https://api.x.ai/v1' : (cfg.baseUrl || 'https://api.openai.com/v1')).trim().replace(/\/+$/, '');
  if (!baseUrl.startsWith('https://')) throw new Error('基於安全限制，API Base URL 必須以 https:// 開頭');
  const apiKey = (
    cfg.provider === 'xai'
      ? (cfg.apiKeys?.xai || cfg.apiKey)
      : (cfg.apiKeysByBaseUrl?.[normalizeBaseUrlKey(baseUrl)] || cfg.apiKey)
  ).trim();
  if (!apiKey) throw new Error('請先在「AI 設定」填寫對應的 API Key');
  const model = (cfg.model || (cfg.provider === 'xai' ? 'grok-4.3' : defaultModelForBaseUrl(baseUrl))).trim();
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      temperature,
      stream: false
    })
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw createApiError(`API ${errPrefix}失敗`, res.status, errText, { model });
  }
  const data = await res.json();
  return (data?.choices?.[0]?.message?.content || '').trim();
}

function startButtonSpinnerTimer(btn, label, { compact = false } = {}) {
  if (!btn) return () => {};
  const prevHtml = btn.innerHTML;
  let elapsed = 0;
  const render = () => {
    btn.innerHTML = compact
      ? `<span class="inline-flex items-center gap-1"><span class="ui-spinner"></span><span>${label}</span></span>`
      : `<span class="inline-flex items-center gap-1"><span class="ui-spinner"></span><span>${label} (${elapsed}s)...</span></span>`;
  };
  btn.disabled = true;
  render();
  const timerId = compact ? null : setInterval(() => {
    elapsed += 1;
    render();
  }, 1000);
  return () => {
    if (timerId !== null) clearInterval(timerId);
    btn.disabled = false;
    btn.innerHTML = prevHtml;
    if (typeof lucide !== 'undefined') lucide.createIcons();
  };
}

export async function handleAutoSummarize() {
  const script = getActiveScript();
  const validMsgs = getValidStoryMessages(script);
  if (!script || validMsgs.length < 2) {
    engineHooks.showToast('有效對話紀錄至少需要 2 則才能整理摘要', 'warn');
    return false;
  }
  const stopBtnTimer = startButtonSpinnerTimer(document.getElementById('btnAutoSummarize'), '整理摘要中');

  try {
    const cfg = appState.aiConfig;
    const recentTranscript = validMsgs.slice(-40).map((m, i) => {
      const roleLabel = m.role === 'ai' ? 'GM' : (m.role === 'director' ? '導演' : '玩家');
      const clean = String(m.content || '').replace(/\s+/g, ' ').trim().slice(0, 220);
      return `${i + 1}. [${roleLabel}] ${clean}`;
    }).join('\n');

    let summaryText = '';
    if (cfg.provider === 'mock') {
      const bullets = validMsgs.slice(-8).map(m => {
        const roleLabel = m.role === 'ai' ? '劇情' : (m.role === 'director' ? '導演' : '行動');
        const firstLine = String(m.content || '').split(/\n+/)[0].replace(/\s+/g, ' ').trim().slice(0, 56);
        return `• [${roleLabel}] ${firstLine}${String(m.content || '').length > 56 ? '…' : ''}`;
      });
      summaryText = bullets.join('\n');
    } else {
      const cluesSummary = Array.isArray(script.clues) && script.clues.length > 0
        ? script.clues.map((c, i) => `${i + 1}. ${c}`).join('；')
        : '（無）';
      const prompt = `請將以下互動劇本的既有前情提要、關鍵線索與對話紀錄，整理成繁體中文「分層長期記憶」（200～340 字，不要輸出任何 XML 標籤或客套語），固定分為兩段：\n【永久核心事實】（2～3 條：不可逆的真相、關鍵物件、人物秘密與關係定局）\n【近期章節進展】（2～3 條：近期行動脈絡、關鍵線索現況、剛發生的轉折與未解懸念）\n\n【劇本】${script.title}\n【當前場景】${script.currentScene || '（未設定）'}\n【關鍵線索 / 劇情變數】${cluesSummary}\n【既有摘要】${script.storySummary || '（無）'}\n【近期紀錄】\n${recentTranscript}`;
      summaryText = await requestSingleTurnPrompt(prompt, '摘要', 0.4);
    }

    if (!summaryText) throw new Error('未能取得有效摘要內容');
    script.storySummary = summaryText.slice(0, 8000);
    saveState(true);
    engineHooks.renderPlotTab();
    engineHooks.showToast('已更新「前情提要」摘要', 'success');
    return true;
  } catch (err) {
    engineHooks.showToast(err.message || '摘要失敗', 'error');
    return false;
  } finally {
    stopBtnTimer();
  }
}

function getRecentValidMessagesAcrossActs(script) {
  const current = getValidStoryMessages(script);
  if (current.length > 0 || !Array.isArray(script?.acts) || script.acts.length === 0) {
    return current;
  }
  const activeIdx = script.acts.findIndex(a => a.id === script.activeActId);
  const orderedActs = [];
  for (let i = activeIdx - 1; i >= 0; i--) orderedActs.push(script.acts[i]);
  for (let i = script.acts.length - 1; i > activeIdx; i--) orderedActs.push(script.acts[i]);
  for (const act of orderedActs) {
    const msgs = Array.isArray(act?.messages) ? act.messages.filter(m => m && !m.isError) : [];
    if (msgs.length > 0) return msgs;
  }
  return [];
}

function isCharacterMentionedInText(charObj, text) {
  const lowerText = String(text || '').toLowerCase();
  const full = String(charObj?.name || '').trim().toLowerCase();
  if (full && lowerText.includes(full)) return true;
  const base = stripParentheticalName(charObj?.name);
  return Boolean(base && base.length >= 2 && lowerText.includes(base));
}

export async function syncCharactersForNewAct({ nextScene = '' } = {}) {
  const script = getActiveScript();
  if (!script || !Array.isArray(script.characters) || script.characters.length === 0) return 0;
  const validMsgs = getValidStoryMessages(script);
  if (validMsgs.length === 0) return 0;

  try {
    const cfg = appState.aiConfig;
    const prevScene = script.currentScene || '（未設定）';
    const targetScene = String(nextScene || script.currentScene || '').trim() || '（未設定）';
    let updates;

    if (cfg.provider === 'mock') {
      const recentText = validMsgs.slice(-4).map(m => String(m.content || '')).join('\n');
      const sceneHint = targetScene.split(/[・·（(]/)[0].trim().slice(0, 8) || '新場景';
      updates = script.characters.map((c, idx) => {
        const mentioned = isCharacterMentionedInText(c, recentText);
        const isActive = idx === 0 ? true : mentioned;
        const nextStatus = isActive ? `前往「${sceneHint}」展開新一幕` : (c.status || '暫離現場');
        return {
          name: c.name,
          status: nextStatus.slice(0, 15),
          active: isActive,
          motivationNote: ''
        };
      });
    } else {
      const recentTranscript = validMsgs.slice(-25).map((m, i) => {
        const roleLabel = m.role === 'ai' ? 'GM' : (m.role === 'director' ? '導演' : '玩家');
        const clean = String(m.content || '').replace(/\s+/g, ' ').trim().slice(0, 220);
        return `${i + 1}. [${roleLabel}] ${clean}`;
      }).join('\n');
      const charLines = script.characters.map((c, idx) =>
        `- ${c.name}${idx === 0 ? '（主角）' : ''}（${c.role || '未定'}）| 目前狀態：${c.status || '未設定'} | 目前在場：${c.active !== false ? 'true' : 'false'}`
      ).join('\n');
      const prompt = `劇本即將從上一幕切換至新一幕，請根據上一幕尾聲對話與新一幕初始場景，推斷每位現有角色在新一幕開場時是否在場（active）以及最新狀態（status，15字內）。主角原則上保持 active: true（除非劇情明確離開或昏迷失蹤）；已在上一幕離開或未隨行前往新場景的角色請設為 active: false。請「僅輸出純 JSON 陣列」（不要輸出任何解釋文字或 Markdown 標記）：
[
  {
    "name": "現有角色姓名",
    "active": true,
    "status": "新一幕開場狀態（15字內）"
  }
]

【劇本】${script.title}
【上一幕最終場景】${prevScene}
【新一幕初始場景】${targetScene}
【前情提要】${script.storySummary || '（無）'}
【現有角色清單】
${charLines}

【上一幕近期對話】
${recentTranscript}`;
      const rawReply = await requestSingleTurnPrompt(prompt, '同步新一幕在場人物', 0.3);
      updates = parseCharacterSyncJson(rawReply);
    }

    const changes = applyCharacterStateSync(script, updates, { respectLock: true });
    if (changes.length > 0) saveState(true);
    return changes.length;
  } catch (err) {
    return 0;
  }
}

function formatCharacterSyncPreviewLines(changes) {
  return changes.map(ch => {
    const parts = [`• ${ch.name}`];
    if (ch.statusChanged) parts.push(`  狀態：「${ch.prevStatus || '未設定'}」→「${ch.nextStatus}」`);
    if (ch.outfitChanged) parts.push(`  服裝：「${ch.prevOutfit || '未設定'}」→「${ch.nextOutfit}」`);
    if (ch.activeChanged) parts.push(`  出場：${ch.prevActive ? '在場' : '離場'} → ${ch.nextActive ? '在場' : '離場'}`);
    if (ch.motivationChanged) parts.push(`  動機補充：${ch.motivationNote}`);
    return parts.join('\n');
  }).join('\n');
}

export async function handleSyncCharacterStatus() {
  const script = getActiveScript();
  if (!script || !Array.isArray(script.characters) || script.characters.length === 0) {
    engineHooks.showToast('目前尚無人物可整理', 'warn');
    return;
  }
  const validMsgs = getRecentValidMessagesAcrossActs(script);
  if (validMsgs.length === 0) {
    engineHooks.showToast('目前尚無對話紀錄可供推斷人物狀態', 'warn');
    return;
  }

  const stopBtnTimer = startButtonSpinnerTimer(document.getElementById('btnSyncCharStatus'), '整理中');

  try {
    const cfg = appState.aiConfig;
    let updates;
    if (cfg.provider === 'mock') {
      const recentText = validMsgs.slice(-4).map(m => String(m.content || '')).join('\n');
      const sceneHint = (script.currentScene || '現場').split(/[・·（(]/)[0].trim().slice(0, 8) || '現場';
      updates = script.characters.map((c, idx) => {
        const mentioned = isCharacterMentionedInText(c, recentText);
        const isActive = idx === 0 ? true : mentioned;
        const nextStatus = mentioned
          ? `剛參與「${sceneHint}」關鍵互動`
          : (isActive ? `於「${sceneHint}」戒備觀望` : c.status || '暫離現場待命');
        return {
          name: c.name,
          status: nextStatus.slice(0, 15),
          active: isActive,
          motivationNote: ''
        };
      });
    } else {
      const recentTranscript = validMsgs.slice(-25).map((m, i) => {
        const roleLabel = m.role === 'ai' ? 'GM' : (m.role === 'director' ? '導演' : '玩家');
        const clean = String(m.content || '').replace(/\s+/g, ' ').trim().slice(0, 220);
        return `${i + 1}. [${roleLabel}] ${clean}`;
      }).join('\n');
      const charLines = script.characters.map(c =>
        `- ${c.name}（${c.role || '未定'}）| 目前狀態：${c.status || '未設定'} | 目前在場：${c.active !== false ? 'true' : 'false'} | 動機：${c.motivation || '無'}`
      ).join('\n');
      const prompt = `請根據以下劇本最近對話紀錄，推斷現有全部角色此刻的最新狀態，並「僅輸出純 JSON 陣列」（不要輸出任何解釋文字或 Markdown 標記）：
[
  {
    "name": "現有角色姓名",
    "status": "最新狀態與情緒（15字內）",
    "active": true,
    "motivationNote": "僅在角色立場或目標有重大轉折時填寫，否則留空字串"
  }
]

【劇本】${script.title}
【當前場景】${script.currentScene || '（未設定）'}
【現有角色清單】
${charLines}

【近期對話紀錄】
${recentTranscript}`;
      const rawReply = await requestSingleTurnPrompt(prompt, '人物狀態整理', 0.3);
      updates = parseCharacterSyncJson(rawReply);
    }

    const changes = previewCharacterStateSync(script, updates);
    if (changes.length === 0) {
      engineHooks.showToast('所有人物狀態皆與最新劇情一致，無需變更', 'info');
      return;
    }

    const previewLines = formatCharacterSyncPreviewLines(changes);

    engineHooks.openConfirm(
      `確認套用 ${changes.length} 位人物的最新狀態？`,
      previewLines,
      () => {
        applyCharacterStateSync(script, updates);
        saveState(true);
        engineHooks.renderCharactersTab();
        engineHooks.showToast(`已同步更新 ${changes.length} 位人物狀態`, 'success');
      }
    );
  } catch (err) {
    engineHooks.showToast(err.message || '整理人物狀態失敗', 'error');
  } finally {
    stopBtnTimer();
  }
}

export async function handleSyncSingleCharacterStatus(charId, triggerBtn = null) {
  const script = getActiveScript();
  const targetChar = script?.characters?.find(c => c.id === charId);
  if (!targetChar) return;
  const validMsgs = getRecentValidMessagesAcrossActs(script);
  if (validMsgs.length === 0) {
    engineHooks.showToast('目前尚無對話紀錄可供推斷人物狀態', 'warn');
    return;
  }

  const stopBtn = startButtonSpinnerTimer(triggerBtn, '整理中', { compact: true });

  try {
    const cfg = appState.aiConfig;
    const isProtag = script.characters[0]?.id === targetChar.id;
    let updates;

    if (cfg.provider === 'mock') {
      const recentText = validMsgs.slice(-4).map(m => String(m.content || '')).join('\n');
      const mentioned = isCharacterMentionedInText(targetChar, recentText);
      const isActive = isProtag ? true : mentioned;
      const sceneHint = (script.currentScene || '現場').split(/[・·（(]/)[0].trim().slice(0, 8) || '現場';
      const nextStatus = mentioned
        ? `於「${sceneHint}」剛完成互動`
        : (isActive ? `於「${sceneHint}」留意局勢` : '暫離現場待命');
      updates = [{
        name: targetChar.name,
        status: nextStatus.slice(0, 24),
        outfit: '',
        active: isActive,
        motivationNote: ''
      }];
    } else {
      const recentTranscript = validMsgs.slice(-25).map((m, i) => {
        const roleLabel = m.role === 'ai' ? 'GM' : (m.role === 'director' ? '導演' : '玩家');
        const clean = String(m.content || '').replace(/\s+/g, ' ').trim().slice(0, 220);
        return `${i + 1}. [${roleLabel}] ${clean}`;
      }).join('\n');
      const prompt = `請根據以下劇本最近對話紀錄，專門推斷角色「${targetChar.name}」此刻的最新個人狀態，並「僅輸出純 JSON 物件」（不要輸出任何解釋文字或 Markdown 標記）：
{
  "name": "${targetChar.name}",
  "status": "最新狀態、姿勢與情緒（24字內）",
  "outfit": "若近期劇情中服裝或穿戴有變化請填最新服裝，若無變化請留空字串",
  "active": true,
  "motivationNote": "僅在該角色對主角的態度、立場或目標有重大轉折時填寫，否則留空字串"
}

【劇本】${script.title}
【當前場景】${script.currentScene || '（未設定）'}
【目標角色現況】
- 姓名：${targetChar.name}${isProtag ? '（主角）' : ''}（${targetChar.role || '未定'}）
- 目前在場：${targetChar.active !== false ? 'true' : 'false'}
- 目前狀態：${targetChar.status || '未設定'}
- 目前服裝：${targetChar.outfit || '未設定'}
- 性格與動機：${[targetChar.traits, targetChar.motivation].filter(Boolean).join('｜') || '無'}

【近期對話紀錄】
${recentTranscript}`;
      const rawReply = await requestSingleTurnPrompt(prompt, `整理「${targetChar.name}」狀態`, 0.3);
      const parsedList = parseCharacterSyncJson(rawReply);
      const item = parsedList[0] && typeof parsedList[0] === 'object' ? { ...parsedList[0], name: targetChar.name } : null;
      updates = item ? [item] : [];
    }

    const changes = previewCharacterStateSync(script, updates);
    if (changes.length === 0) {
      engineHooks.showToast(`「${targetChar.name}」目前狀態已與最新劇情一致，無需變更`, 'info');
      return;
    }

    const previewLines = formatCharacterSyncPreviewLines(changes);
    engineHooks.openConfirm(
      `確認更新「${targetChar.name}」的最新狀態？`,
      previewLines,
      () => {
        applyCharacterStateSync(script, updates);
        saveState(true);
        engineHooks.renderCharactersTab();
        engineHooks.showToast(`已更新「${targetChar.name}」的最新狀態`, 'success');
      }
    );
  } catch (err) {
    engineHooks.showToast(err.message || '整理人物狀態失敗', 'error');
  } finally {
    stopBtn();
  }
}


export function updateStreamingDraft(patch) {
  if (!runtime.streamingDraft) {
    runtime.streamingDraft = { thinking: '', content: '', model: '', statusText: 'AI 思考推演中...' };
  }
  runtime.streamingDraft = { ...runtime.streamingDraft, ...patch };
  const card = document.getElementById('streamingCard');
  if (!card) {
    engineHooks.renderMessages();
    engineHooks.scrollToBottom();
    return;
  }
  const statusEl = document.getElementById('streamingStatusText');
  const thinkWrap = document.getElementById('streamingThinkWrap');
  const thinkBody = document.getElementById('streamingThinkBody');
  const bodyEl = document.getElementById('streamingBody');
  const modelEl = document.getElementById('streamingModelTag');

  if (modelEl && runtime.streamingDraft.model) modelEl.textContent = `· ${runtime.streamingDraft.model}`;
  if (statusEl) {
    statusEl.textContent = runtime.streamingDraft.statusText || '';
    statusEl.classList.toggle('hidden', !runtime.streamingDraft.statusText);
  }
  if (thinkWrap && thinkBody) {
    const showThink = appState.aiConfig.showThinking && Boolean(runtime.streamingDraft.thinking);
    thinkWrap.classList.toggle('hidden', !showThink);
    if (showThink) thinkBody.textContent = runtime.streamingDraft.thinking;
  }
  if (bodyEl) {
    bodyEl.innerHTML = runtime.streamingDraft.content
      ? renderFormattedStory(runtime.streamingDraft.content) + '<span class="inline-block w-1.5 h-4 ml-0.5 align-middle bg-indigo-500 animate-pulse rounded-sm"></span>'
      : '';
  }
  const stream = document.getElementById('storyStream');
  if (stream && (stream.scrollHeight - stream.scrollTop - stream.clientHeight < 140)) {
    stream.scrollTop = stream.scrollHeight;
  }
}

export function updateSendButtonState() {
  const btn = document.getElementById('btnSend');
  if (!btn) return;
  if (runtime.isGenerating) {
    btn.disabled = false;
    btn.className = 'h-10 px-3 sm:px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 transition shadow-sm shrink-0';
    btn.innerHTML = '<i data-lucide="square" class="w-3.5 h-3.5 fill-current"></i><span class="hidden sm:inline">停止</span>';
    btn.setAttribute('aria-label', '停止生成');
  } else {
    btn.disabled = false;
    btn.className = 'btn-accent h-10 px-3 sm:px-4 rounded-xl disabled:opacity-50 disabled:cursor-not-allowed text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 transition shadow-sm shrink-0';
    btn.innerHTML = '<i data-lucide="send" class="w-4 h-4"></i><span class="hidden sm:inline">推演</span>';
    btn.setAttribute('aria-label', '送出推演');
  }
  lucide.createIcons();
}

export async function triggerAiResponse() {
  if (runtime.isGenerating) return;
  const script = getActiveScript();
  const originActId = script.activeActId;
  runtime.isGenerating = true;
  runtime.activeAbortController = new AbortController();
  runtime.streamingDraft = { thinking: '', content: '', model: '', statusText: 'AI 正在結合劇本設定與人物動機進行思考推演...' };
  engineHooks.renderMessages();
  engineHooks.renderInputModeButtons();
  updateSendButtonState();
  engineHooks.scrollToBottom();

  try {
    const lastUserMsg = [...getValidStoryMessages(script)].reverse().find(m => m.role !== 'ai');
    let result;
    if (appState.aiConfig.provider === 'gemini') {
      result = await callRealGemini(script, { updateStreamingDraft });
    } else if (appState.aiConfig.provider === 'claude') {
      result = await callRealClaude(script, { updateStreamingDraft });
    } else if (appState.aiConfig.provider === 'xai') {
      result = await callRealXai(script, { updateStreamingDraft });
    } else if (appState.aiConfig.provider === 'openai') {
      result = await callRealOpenAI(script, {}, { updateStreamingDraft });
    } else {
      result = await generateMockThinkingAndReply(script, lastUserMsg, { updateStreamingDraft });
    }

    if (runtime.activeAbortController && runtime.activeAbortController.signal.aborted && (appState.activeScriptId !== script.id || script.activeActId !== originActId)) {
      return;
    }
    const computedUsage = result.usage || {
      inputTokens: estimateTokens(buildSystemPrompt(script) + script.messages.slice(-12).map(m => m.content).join('')),
      outputTokens: estimateTokens((result.thinking || '') + (result.content || '')),
      estimated: true
    };
    script.messages.push({
      id: uid('m'),
      role: 'ai',
      thinking: result.thinking,
      content: result.content,
      suggestions: result.suggestions,
      directorIdeas: result.directorIdeas,
      usedModel: result.usedModel || '',
      usage: computedUsage,
      timestamp: nowTimeStr()
    });
    const addedChars = insertNewCharactersBelowProtagonist(script, result.newCharacters);
    let updatedChars = [];
    if (appState.aiConfig.autoUpdateCharacterStatus !== false) {
      updatedChars = applyCharacterStatusUpdates(script, result.characterUpdates);
    } else {
      script.characters.forEach(c => {
        delete c.statusUpdated;
        delete c.outfitUpdated;
      });
    }
    if (addedChars.length > 0 || updatedChars.length > 0) {
      engineHooks.renderCharactersTab();
    }
    if (addedChars.length > 0) {
      engineHooks.showToast(`✨ 新角色「${addedChars.map(c => c.name).join('、')}」已自動加入人物檔案（主角下方）`, 'success');
    }
    if (appState.aiConfig.autoUpdateClues !== false) {
      const clueRes = applyClueUpdates(script, result.clueUpdates);
      const totalClueChanges = clueRes.added.length + clueRes.updated.length;
      if (totalClueChanges > 0) {
        engineHooks.renderPlotTab();
        if (totalClueChanges === 1 && clueRes.added.length === 1) {
          const preview = clueRes.added[0].text.slice(0, 24);
          engineHooks.showToast(`🔍 已自動收錄線索：${preview}${clueRes.added[0].text.length > 24 ? '…' : ''}`, 'success');
        } else {
          engineHooks.showToast(`🔍 已隨劇情更新 ${totalClueChanges} 項關鍵線索／變數`, 'success');
        }
      }
    }
    saveState();
  } catch (err) {
    if (err && err.message === '已手動停止推演') {
      engineHooks.showToast('已停止本次推演', 'info');
    } else {
      let friendlyMsg = err?.message || '無法連線至指定 API';
      let debugDetail = err?.debugDetail || '';
      if (!err?.reasonLabel && !debugDetail && err?.message && !/[\u4e00-\u9fff]/.test(err.message)) {
        const classified = classifyApiErrorReason(err?.status ?? null, err.message);
        friendlyMsg = classified.message;
        debugDetail = err.message;
      }
      engineHooks.showToast(friendlyMsg, 'error');
      if (runtime.activeAbortController && runtime.activeAbortController.signal.aborted && (appState.activeScriptId !== script.id || script.activeActId !== originActId)) {
        return;
      }
      script.messages.push({
        id: uid('m'),
        role: 'ai',
        isError: true,
        errorDetail: debugDetail,
        thinking: '',
        content: `⚠️ **無法輸出**：${friendlyMsg}\n\n您可以點擊右上角「重新生成」重試，或至「AI 設定」切換模型／檢查額度。`,
        suggestions: ['點擊此訊息右上角的「重新生成」重試'],
        directorIdeas: buildContextualFallbacks(script).directorIdeas,
        timestamp: nowTimeStr()
      });
    }
  } finally {
    runtime.isGenerating = false;
    runtime.activeAbortController = null;
    runtime.streamingDraft = null;
    engineHooks.renderMessages();
    engineHooks.renderInputModeButtons();
    updateSendButtonState();
    engineHooks.scrollToBottom();
  }
}

export async function handleSendMessage(overrideText = null, overrideMode = null) {
  if (runtime.isGenerating) return;
  const inputEl = document.getElementById('userInput');
  const text = (overrideText !== null ? overrideText : inputEl.value).trim();
  const mode = overrideMode || appState.inputMode;
  const script = getActiveScript();

  if (text) {
    script.messages.push({
      id: uid('m'),
      role: mode === 'director' ? 'director' : 'user',
      content: text,
      timestamp: nowTimeStr()
    });
    if (overrideText === null) inputEl.value = '';
    saveState();
    engineHooks.renderMessages();
    engineHooks.scrollToBottom();
  }

  await triggerAiResponse();
}

export function abortActiveGeneration() {
  if (runtime.isGenerating && runtime.activeAbortController) {
    runtime.activeAbortController.abort();
  }
}


export async function regenerateMessage(msgId) {
  if (runtime.isGenerating) return;
  const script = getActiveScript();
  const idx = script.messages.findIndex(m => m.id === msgId);
  if (idx === -1) return;
  if (!script.messages[idx]?.isError) {
    createSnapshot(`重生成前備份（第 ${idx + 1} 則）`);
  }
  script.messages = script.messages.slice(0, idx);
  saveState();
  await triggerAiResponse();
}

export async function handleRefreshSuggestions(mode = appState.inputMode) {
  const targetMode = mode === 'director' ? 'director' : 'action';
  if (runtime.isGenerating) {
    engineHooks.showToast('劇情推演中，請稍後再刷新選項', 'info');
    return false;
  }
  if (runtime.refreshingSuggestionsMode) {
    return false;
  }

  appState.inputMode = targetMode;
  if (!appState.uiPrefs.showSuggestions) {
    appState.uiPrefs.showSuggestions = true;
    engineHooks.applyThemeAndFont();
  }

  const script = getActiveScript();
  if (!script) return false;
  const originScriptId = script.id;
  const originActId = script.activeActId;
  const activeAct = getActiveAct(script);
  const lastAi = getLatestAiMessage(script);
  const lastAiId = lastAi?.id || null;
  const key = targetMode === 'director' ? 'directorIdeas' : 'suggestions';
  const fb = buildContextualFallbacks(script);
  const currentOptions = (lastAi && Array.isArray(lastAi[key]) && lastAi[key].length > 0)
    ? lastAi[key]
    : ((activeAct && Array.isArray(activeAct[key]) && activeAct[key].length > 0)
        ? activeAct[key]
        : fb[key]);

  runtime.refreshingSuggestionsMode = targetMode;
  engineHooks.renderInputModeButtons();

  try {
    let nextItems = [];
    if (appState.aiConfig.provider === 'mock') {
      await new Promise(resolve => setTimeout(resolve, 240));
      nextItems = buildMockRefreshedSuggestions(script, targetMode, currentOptions);
    } else {
      const recentMsgs = getRecentValidMessagesAcrossActs(script);
      const prompt = buildRefreshSuggestionsPrompt(script, targetMode, currentOptions, recentMsgs);
      const temp = Math.min(1, Math.max(0.85, Number(appState.aiConfig.temperature) || 0.9));
      const errLabel = targetMode === 'director' ? '刷新導演靈感' : '刷新行動選項';
      const rawReply = await requestSingleTurnPrompt(prompt, errLabel, temp);
      nextItems = parseRefreshedSuggestions(rawReply, targetMode);
    }

    if (nextItems.length === 0) {
      throw new Error('未能解析到新的選項，請再試一次');
    }
    if (nextItems.length < 3) {
      const padPool = buildMockRefreshedSuggestions(script, targetMode, [...currentOptions, ...nextItems]);
      for (const item of padPool) {
        if (!nextItems.includes(item)) {
          nextItems.push(item);
          if (nextItems.length >= 3) break;
        }
      }
    }

    const originScript = appState.scripts.find(sc => sc.id === originScriptId);
    const originAct = originScript?.acts?.find(a => a.id === originActId);
    if (originAct) {
      if (lastAiId) {
        const latestInAct = getLatestAiMessage(originAct);
        if (latestInAct && latestInAct.id === lastAiId) {
          latestInAct[key] = nextItems;
        }
      } else {
        const latestInAct = getLatestAiMessage(originAct);
        if (latestInAct === null) {
          originAct[key] = nextItems;
        }
      }
    }

    saveState(true);
    engineHooks.showToast(
      targetMode === 'director' ? '已刷新導演指令選項' : '已刷新行動 / 對話選項',
      'success'
    );
    return true;
  } catch (err) {
    engineHooks.showToast(err?.message || '刷新選項失敗', 'error');
    return false;
  } finally {
    runtime.refreshingSuggestionsMode = null;
    engineHooks.renderInputModeButtons();
  }
}

