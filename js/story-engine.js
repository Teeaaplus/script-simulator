// Story engine: streaming orchestrator, AI provider dispatch, and auto-summarizer
import {
  appState,
  runtime,
  getActiveScript,
  getActiveAct,
  getValidStoryMessages,
  getLatestAiMessage,
  ensureScriptSummaryPages,
  getCompiledStorySummary,
  getActiveSummaryPage,
  createSummaryPage,
  updateSummaryPageContent,
  nextDefaultSummaryPageTitle,
  normalizeBaseUrlKey,
  resolveApiKeyForConfig,
  defaultModelForBaseUrl,
  isLocalBaseUrl,
  resolveLocalTimeoutMs,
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
  applyClueUpdates,
  parseOrganizedCluesJson,
  previewClueOrganization
} from './prompt-builder.js';
import {
  insertNewCharactersBelowProtagonist,
  applyCharacterStatusUpdates,
  clearCharacterTransientHighlights,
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
import { isGroqBaseUrl, requestGroqSingleTurn } from './providers/groq.js';
import { generateMockThinkingAndReply } from './providers/mock.js';
import { createApiError, classifyApiErrorReason } from './providers/error-utils.js';
import { fetchWithTimeout, DEFAULT_AUX_TIMEOUT_MS } from './providers/stream-utils.js';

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

export const DEFAULT_SUMMARY_MESSAGE_LIMIT = 60;
export const NEW_ACT_RECOMMEND_THRESHOLD = 60;
export const NEW_ACT_REMIND_STEP = 40;

export function resolveSummaryMessageLimit(limit) {
  if (limit === 'all' || limit === 0 || limit === Infinity) return 0;
  const parsed = Number(limit);
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_SUMMARY_MESSAGE_LIMIT;
  return Math.min(500, Math.max(10, Math.floor(parsed)));
}

export function getNewActRecommendation(script, dismissedAtByKey = {}) {
  if (!script) {
    return { shouldRecommend: false, count: 0, threshold: NEW_ACT_RECOMMEND_THRESHOLD, actId: '', actTitle: '', isUrgent: false, key: '' };
  }
  const acts = Array.isArray(script.acts) && script.acts.length > 0 ? script.acts : null;
  const activeAct = acts
    ? (acts.find(a => a && a.id === script.activeActId) || acts[acts.length - 1])
    : null;
  const isLatestAct = !acts || acts[acts.length - 1]?.id === activeAct?.id;
  const actId = activeAct?.id || 'act-1';
  const actTitle = activeAct?.title || '第一幕';
  const rawMsgs = activeAct ? activeAct.messages : script.messages;
  const validMsgs = Array.isArray(rawMsgs) ? rawMsgs.filter(m => m && !m.isError) : [];
  const count = validMsgs.length;
  const totalChars = validMsgs.reduce((sum, m) => sum + String(m.content || '').trim().length, 0);
  const key = `${script.id || 'script'}:${actId}`;
  const dismissedAt = Number(dismissedAtByKey?.[key] || 0);
  const belowThreshold = count < NEW_ACT_RECOMMEND_THRESHOLD;
  const suppressedByDismiss = dismissedAt > 0 && count < dismissedAt + NEW_ACT_REMIND_STEP;
  return {
    shouldRecommend: Boolean(isLatestAct && !belowThreshold && !suppressedByDismiss),
    count,
    totalChars,
    threshold: NEW_ACT_RECOMMEND_THRESHOLD,
    actId,
    actTitle,
    isUrgent: count >= 100,
    key
  };
}

const runtimeModelContextCaps = new Map();

export function registerDiscoveredModelContextCap(modelId, contextTokens) {
  const key = String(modelId || '').trim().toLowerCase();
  const cap = Number(contextTokens);
  if (key && Number.isFinite(cap) && cap > 0) {
    runtimeModelContextCaps.set(key, Math.round(cap));
  }
}

export function formatTokenCap(tokens) {
  const n = Number(tokens);
  if (!Number.isFinite(n) || n <= 0) return '上限未知';
  if (n >= 1000000) {
    const m = n / 1000000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M tok`;
  }
  if (n >= 1000) {
    if (n === 131072) return '128K tok';
    if (n === 262144) return '256K tok';
    const k = Math.round(n / 1000);
    return `${k}K tok`;
  }
  return `${Math.round(n).toLocaleString()} tok`;
}

export function getModelTokenSpec(provider, model, baseUrl = '') {
  const p = String(provider || 'mock').toLowerCase();
  const m = String(model || '').trim().toLowerCase();
  const u = String(baseUrl || '').trim().toLowerCase();
  const isGroq = p === 'openai' && isGroqBaseUrl(u);

  if (p === 'mock') {
    return { contextTokens: null, freeTpmLimit: null, source: 'mock' };
  }

  const cachedCap = runtimeModelContextCaps.get(m);
  let contextTokens = cachedCap || null;
  let freeTpmLimit = null;
  let source = cachedCap ? 'api' : 'spec';

  if (isGroq) {
    if (!contextTokens) {
      if (/(gpt-oss|llama-3\.3|llama-3\.1|qwen|kimi|llama-4)/i.test(m)) contextTokens = 131072;
      else if (/gemma2|mixtral/i.test(m)) contextTokens = 32768;
      else contextTokens = 131072;
    }
    if (/llama-3\.1-8b-instant/i.test(m)) freeTpmLimit = 6000;
    else if (/llama-3\.3-70b/i.test(m)) freeTpmLimit = 12000;
    else if (/gpt-oss-120b|kimi-k2/i.test(m)) freeTpmLimit = 8000;
    else freeTpmLimit = 8000;
    return { contextTokens, freeTpmLimit, source };
  }

  if (!contextTokens) {
    if (p === 'gemini' || /gemini-/i.test(m)) {
      contextTokens = 1000000;
    } else if (p === 'claude' || /claude-/i.test(m)) {
      contextTokens = 200000;
    } else if (p === 'xai' || /grok-/i.test(m)) {
      contextTokens = /grok-4/i.test(m) ? 256000 : 128000;
    } else if (/gpt-6|gpt-5/i.test(m)) {
      contextTokens = 400000;
    } else if (/gpt-4\.1/i.test(m)) {
      contextTokens = 1000000;
    } else if (/gpt-4|o1|o3|o4|deepseek|qwen|mistral|muse-ember|llama-3/i.test(m)) {
      contextTokens = 128000;
    } else if (/llama-4/i.test(m)) {
      contextTokens = 1000000;
    } else {
      source = 'unknown';
    }
  }

  return { contextTokens, freeTpmLimit, source };
}

export function estimateNewActSummaryMetrics(script, limitOption = DEFAULT_SUMMARY_MESSAGE_LIMIT, aiConfig = appState.aiConfig) {
  const validMsgs = getValidStoryMessages(script);
  const totalMessages = validMsgs.length;
  const totalChars = validMsgs.reduce((sum, m) => sum + String(m.content || '').trim().length, 0);
  const totalTokens = estimateTokens(validMsgs.map(m => String(m.content || '')).join('\n'));

  const resolvedLimit = resolveSummaryMessageLimit(limitOption);
  const selectedSlice = resolvedLimit > 0 ? validMsgs.slice(-resolvedLimit) : validMsgs;
  const selectedMessages = selectedSlice.length;
  const transcript = formatRecentTranscript(validMsgs, resolvedLimit);
  const existingSummary = script ? getCompiledStorySummary(script) : '';
  const cluesText = Array.isArray(script?.clues) ? script.clues.join('；') : '';
  const selectedChars = transcript.length;
  const promptOverhead = 260;
  const estimatedPromptTokens = selectedMessages > 0
    ? estimateTokens(`${existingSummary}\n${cluesText}\n${transcript}`) + promptOverhead
    : 0;
  const coveragePct = totalMessages > 0 ? Math.round((selectedMessages / totalMessages) * 100) : 100;

  let tier = 'light';
  let tierLabel = '輕量';
  let recommendedModels = ['meta/muse-ember-1.1:free', 'Groq (gpt-oss-120b)', 'gemini-3.5-flash-lite'];
  let reason = '文字量輕巧，用免費高速模型就能快速濃縮，不易觸發速率上限。';

  if (estimatedPromptTokens >= 16000) {
    tier = 'xl';
    tierLabel = '超長文';
    recommendedModels = ['gemini-4-hydrogen / neon', 'claude-sonnet-5-5', 'gpt-6.1-sol'];
    reason = '單次輸入跨度極大，建議用旗艦長上下文模型，或將範圍縮至 80～120 則避免中段細節被稀釋。';
  } else if (estimatedPromptTokens >= 8000) {
    tier = 'long';
    tierLabel = '長文';
    recommendedModels = ['meta/muse-ember-1.1:free', 'gemini-3.8-flash', 'claude-sonnet-5-5', 'gpt-6.1-sol'];
    reason = '輸入量偏高，建議換長上下文主力模型以保住伏筆與角色細節；不建議用 Groq 免費方案。';
  } else if (estimatedPromptTokens >= 3500) {
    tier = 'medium';
    tierLabel = '中量';
    recommendedModels = ['meta/muse-ember-1.1:free', 'gemini-3.6-flash', 'gpt-6-luna', 'claude-sonnet-5-5'];
    reason = '細節密度適中，建議使用理解力穩定的主流模型，確保核心定局與人物動向不遺漏。';
  }

  const cfg = aiConfig || {};
  const provider = cfg.provider || 'mock';
  const baseUrl = (cfg.baseUrl || '').trim();
  const isGroq = provider === 'openai' && isGroqBaseUrl(baseUrl);
  const isOpenRouter = provider === 'openai' && baseUrl.toLowerCase().includes('openrouter.ai');
  const isMetaApi = provider === 'openai' && baseUrl.toLowerCase().includes('api.meta.ai');
  const providerLabel = provider === 'mock'
    ? '離線示範'
    : (isGroq ? 'Groq' : (isMetaApi ? 'Meta 官方' : (isOpenRouter ? 'OpenRouter' : ({ gemini: 'Gemini', claude: 'Claude', xai: 'xAI', openai: 'OpenAI 相容' }[provider] || provider))));
  const currentModel = provider === 'mock'
    ? 'mock'
    : (cfg.model || (provider === 'gemini'
      ? 'gemini-3.5-flash-lite'
      : (provider === 'claude'
        ? 'claude-sonnet-5-5'
        : (provider === 'xai' ? 'grok-4.3' : defaultModelForBaseUrl(baseUrl))))).trim();

  const spec = getModelTokenSpec(provider, currentModel, baseUrl);
  const modelContextTokens = spec.contextTokens;
  const modelContextLabel = formatTokenCap(modelContextTokens);
  const modelFreeTpmLimit = spec.freeTpmLimit;
  const modelUsagePct = modelContextTokens
    ? Number(((estimatedPromptTokens / modelContextTokens) * 100).toFixed(1))
    : null;
  const estStr = estimatedPromptTokens.toLocaleString();

  const isLightModel = /(flash-lite|nano|haiku|20b|8b|instant)/i.test(currentModel);
  let currentModelStatus = 'ok';
  let currentModelNote = modelContextTokens
    ? `上限 ${modelContextLabel}（本次 ~${estStr} tok，佔 ${modelUsagePct}%），可穩妥處理。`
    : `此模型上下文上限未知（本次預估輸入 ~${estStr} tok），請確認端點可承受此輸入量。`;

  if (provider === 'mock') {
    currentModelStatus = 'info';
    currentModelNote = '離線示範模式只會擷取近期開頭文字，不會呼叫 AI 濃縮。';
  } else if (modelContextTokens && estimatedPromptTokens > modelContextTokens) {
    currentModelStatus = 'warn';
    currentModelNote = `超出模型上下文上限（預估 ~${estStr} / 上限 ${modelContextLabel}，${modelUsagePct}%），請縮小濃縮範圍或更換長上下文模型。`;
  } else if (isGroq && estimatedPromptTokens >= (modelFreeTpmLimit ? Math.min(5500, Math.round(modelFreeTpmLimit * 0.7)) : 5500)) {
    currentModelStatus = 'warn';
    const tpmText = modelFreeTpmLimit ? `${modelFreeTpmLimit.toLocaleString()} tok/分` : '6,000～12,000 tok/分';
    currentModelNote = `上下文上限 ${modelContextLabel}（佔 ${modelUsagePct}%），但 Groq 免費單次 TPM 上限約 ${tpmText}，本次 ~${estStr} tok 容易 429，建議改切 Gemini 或縮小範圍。`;
  } else if (isLightModel && estimatedPromptTokens >= 8000) {
    currentModelStatus = 'warn';
    currentModelNote = modelContextTokens
      ? `上下文上限 ${modelContextLabel}（本次 ~${estStr} tok，佔 ${modelUsagePct}%，不會超限），但輕量模型處理 >8,000 tok 長文時細節保留度較低，可考慮改用主力模型。`
      : `輕量模型處理 ~${estStr} tok 長文時細節保留度較低，可考慮先切換至主力模型。`;
  } else if (!modelContextTokens) {
    currentModelStatus = 'info';
  }

  return {
    totalMessages,
    totalChars,
    totalTokens,
    selectedMessages,
    selectedChars,
    estimatedPromptTokens,
    coveragePct,
    tier,
    tierLabel,
    recommendedModels,
    reason,
    currentModel,
    providerLabel,
    modelContextTokens,
    modelContextLabel,
    modelUsagePct,
    modelFreeTpmLimit,
    currentModelStatus,
    currentModelNote
  };
}

const formatRecentTranscript = (validMsgs, limit = 25, maxChars = 220) => {
  const slice = (Number.isFinite(limit) && limit > 0) ? validMsgs.slice(-limit) : validMsgs;
  return slice.map((m, i) => {
    const roleLabel = m.role === 'ai' ? 'GM' : (m.role === 'director' ? '導演' : '玩家');
    const actPrefix = m._actTitle ? `${m._actTitle}·` : '';
    const clean = String(m.content || '').replace(/\s+/g, ' ').trim().slice(0, maxChars);
    return `${i + 1}. [${actPrefix}${roleLabel}] ${clean}`;
  }).join('\n');
};

const extractSceneHint = (scene, fallback = '現場') =>
  String(scene || fallback).split(/[・·（(]/)[0].trim().slice(0, 8) || fallback;

export function getCurrentSuggestionItems(script, mode) {
  const activeAct = getActiveAct(script);
  const lastAi = getLatestAiMessage(script);
  const key = mode === 'director' ? 'directorIdeas' : 'suggestions';
  if (lastAi && Array.isArray(lastAi[key]) && lastAi[key].length > 0) return lastAi[key];
  if (activeAct && Array.isArray(activeAct[key]) && activeAct[key].length > 0) return activeAct[key];
  return buildContextualFallbacks(script)[key];
}

const activeAuxControllers = new Map();

export function abortAuxiliaryRequests(taskKey = null) {
  if (taskKey) {
    const ctrl = activeAuxControllers.get(taskKey);
    if (ctrl) {
      ctrl.abort();
      activeAuxControllers.delete(taskKey);
      return true;
    }
    return false;
  }
  let aborted = false;
  for (const ctrl of activeAuxControllers.values()) {
    ctrl.abort();
    aborted = true;
  }
  activeAuxControllers.clear();
  return aborted;
}

function beginAuxTask(taskKey) {
  if (activeAuxControllers.has(taskKey)) {
    activeAuxControllers.get(taskKey).abort();
    activeAuxControllers.delete(taskKey);
    return null;
  }
  const controller = new AbortController();
  activeAuxControllers.set(taskKey, controller);
  return controller;
}

function endAuxTask(taskKey, controller) {
  if (activeAuxControllers.get(taskKey) === controller) {
    activeAuxControllers.delete(taskKey);
  }
}

export async function requestSingleTurnPrompt(
  prompt,
  errPrefix,
  temperature = 0.4,
  { signal, timeoutMs = DEFAULT_AUX_TIMEOUT_MS } = {}
) {
  const cfg = appState.aiConfig;
  const timeoutSec = Math.max(1, Math.round(timeoutMs / 1000));
  const timeoutMessage = `${errPrefix}請求逾時（超過 ${timeoutSec} 秒未回應），請稍後再試`;

  if (cfg.provider === 'gemini') {
    const apiKey = resolveApiKeyForConfig(cfg, { provider: 'gemini' });
    if (!apiKey) throw new Error('請先在「AI 設定」填寫 Gemini API Key');
    const model = (cfg.model || 'gemini-3.5-flash-lite').trim().replace(/^models\//, '');
    const res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature } })
      },
      { signal, timeoutMs, timeoutMessage }
    );
    if (!res.ok) throw createApiError(`Gemini ${errPrefix}失敗`, res.status, await res.text().catch(() => ''), { model });
    const parts = (await res.json())?.candidates?.[0]?.content?.parts || [];
    return parts.filter(p => !p.thought && p.text).map(p => p.text).join('').trim();
  }
  if (cfg.provider === 'claude') {
    const apiKey = resolveApiKeyForConfig(cfg, { provider: 'claude' });
    if (!apiKey) throw new Error('請先在「AI 設定」填寫 Claude API Key');
    const model = (cfg.model || 'claude-sonnet-5-5').trim();
    const res = await fetchWithTimeout(
      'https://api.anthropic.com/v1/messages',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify({ model, max_tokens: 1536, messages: [{ role: 'user', content: prompt }], stream: false })
      },
      { signal, timeoutMs, timeoutMessage }
    );
    if (!res.ok) throw createApiError(`Claude ${errPrefix}失敗`, res.status, await res.text().catch(() => ''), { model });
    const data = await res.json();
    const blocks = Array.isArray(data?.content) ? data.content : [];
    return blocks.filter(b => b?.type === 'text' && b.text).map(b => b.text).join('').trim();
  }
  const baseUrl = (cfg.provider === 'xai' ? 'https://api.x.ai/v1' : (cfg.baseUrl || 'https://api.openai.com/v1')).trim().replace(/\/+$/, '');
  const isLocal = isLocalBaseUrl(baseUrl);
  if (!baseUrl.startsWith('https://') && !isLocal) throw new Error('基於安全限制，API Base URL 必須以 https:// 開頭（本機僅限 http://localhost 或 http://127.0.0.1）');
  const apiKey = resolveApiKeyForConfig(cfg, {
    provider: cfg.provider === 'xai' ? 'xai' : 'openai',
    baseUrl
  });
  if (!apiKey && !isLocal) throw new Error('請先在「AI 設定」填寫對應的 API Key');
  const model = (cfg.model || (cfg.provider === 'xai' ? 'grok-4.3' : defaultModelForBaseUrl(baseUrl))).trim();
  if (cfg.provider !== 'xai' && isGroqBaseUrl(baseUrl)) {
    return requestGroqSingleTurn(prompt, errPrefix, temperature, { baseUrl, apiKey, model, signal, timeoutMs });
  }
  const res = await fetchWithTimeout(
    `${baseUrl}/chat/completions`,
    {
      method: 'POST',
      headers: apiKey ? { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` } : { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], temperature, stream: false })
    },
    { signal, timeoutMs: isLocal ? resolveLocalTimeoutMs(cfg) : timeoutMs, timeoutMessage }
  );
  if (!res.ok) throw createApiError(`API ${errPrefix}失敗`, res.status, await res.text().catch(() => ''), { model });
  return ((await res.json())?.choices?.[0]?.message?.content || '').trim();
}

function startButtonSpinnerTimer(btn, label, { compact = false, cancellable = false } = {}) {
  if (!btn) return () => {};
  const prevHtml = btn.innerHTML;
  const prevTitle = btn.title || '';
  let elapsed = 0;
  const render = () => {
    const suffix = cancellable ? (compact ? ' · 取消' : ` (${elapsed}s · 點擊取消)`) : (compact ? '' : ` (${elapsed}s)...`);
    btn.innerHTML = `<span class="inline-flex items-center gap-1"><span class="ui-spinner"></span><span>${label}${suffix}</span></span>`;
  };
  if (cancellable) {
    btn.title = '再次點擊可取消此次 AI 請求';
  } else {
    btn.disabled = true;
  }
  render();
  const timerId = compact ? null : setInterval(() => { elapsed += 1; render(); }, 1000);
  return () => {
    if (timerId !== null) clearInterval(timerId);
    btn.disabled = false;
    btn.title = prevTitle;
    btn.innerHTML = prevHtml;
    if (typeof lucide !== 'undefined') lucide.createIcons();
  };
}

export async function handleAutoSummarize(options = {}) {
  const script = getActiveScript();
  const validMsgs = getValidStoryMessages(script);
  if (!script || validMsgs.length < 2) {
    engineHooks.showToast('有效對話紀錄至少需要 2 則才能整理摘要', 'warn');
    return false;
  }
  const pageTitle = (options && typeof options === 'object' && typeof options.pageTitle === 'string') ? options.pageTitle : '';
  const summaryLimit = resolveSummaryMessageLimit(options && typeof options === 'object' ? options.limit : undefined);
  ensureScriptSummaryPages(script);
  const existingSummary = getCompiledStorySummary(script);
  const activePage = getActiveSummaryPage(script);
  const auxController = beginAuxTask('summarize');
  if (!auxController) {
    engineHooks.showToast('已取消摘要整理', 'info');
    return false;
  }
  const stopBtnTimer = startButtonSpinnerTimer(
    typeof document !== 'undefined' ? document.getElementById('btnAutoSummarize') : null,
    '整理摘要中',
    { cancellable: true }
  );

  try {
    let summaryText = '';
    if (appState.aiConfig.provider === 'mock') {
      summaryText = validMsgs.slice(-8).map(m => {
        const roleLabel = m.role === 'ai' ? '劇情' : (m.role === 'director' ? '導演' : '行動');
        const raw = String(m.content || '');
        const firstLine = raw.split(/\n+/)[0].replace(/\s+/g, ' ').trim().slice(0, 56);
        return `• [${roleLabel}] ${firstLine}${raw.length > 56 ? '…' : ''}`;
      }).join('\n');
    } else {
      const cluesSummary = Array.isArray(script.clues) && script.clues.length > 0
        ? script.clues.map((c, i) => `${i + 1}. ${c}`).join('；')
        : '（無）';
      const prompt = existingSummary
        ? `請根據以下劇本的【已有前情提要】、關鍵線索與最新對話紀錄，僅針對「尚未記錄的新增劇情與進展」整理成繁體中文摘要（180～300 字，不要輸出任何 XML 標籤或客套語）。請嚴格避免重複抄寫已有前情提要的背景，固定分為兩段：\n【新增核心定局】（1～2 條：本段新揭露的真相、取得的重要物件、關係或立場轉變；若無則寫「無新增定局」）\n【本段劇情進展】（2～3 條：剛發生的關鍵事件、線索變化與最新未解懸念）\n\n【劇本】${script.title}\n【當前場景】${script.currentScene || '（未設定）'}\n【關鍵線索 / 劇情變數】${cluesSummary}\n【已有前情提要（將保留於舊分頁，勿重複）】\n${existingSummary}\n【近期紀錄】\n${formatRecentTranscript(validMsgs, summaryLimit)}`
        : `請將以下互動劇本的關鍵線索與對話紀錄，整理成繁體中文「分層長期記憶」（200～340 字，不要輸出任何 XML 標籤或客套語），固定分為兩段：\n【永久核心事實】（2～3 條：不可逆的真相、關鍵物件、人物秘密與關係定局）\n【近期章節進展】（2～3 條：近期行動脈絡、關鍵線索現況、剛發生的轉折與未解懸念）\n\n【劇本】${script.title}\n【當前場景】${script.currentScene || '（未設定）'}\n【關鍵線索 / 劇情變數】${cluesSummary}\n【近期紀錄】\n${formatRecentTranscript(validMsgs, summaryLimit)}`;
      summaryText = await requestSingleTurnPrompt(prompt, '摘要', 0.4, { signal: auxController.signal });
    }

    if (!summaryText) throw new Error('未能取得有效摘要內容');
    let toastMsg = '已更新「前情提要」摘要';
    if (!String(activePage?.content || '').trim()) {
      updateSummaryPageContent(script, activePage.id, summaryText);
      if (pageTitle && (activePage.title === '第 1 頁' || activePage.title === '第一幕')) {
        activePage.title = nextDefaultSummaryPageTitle(script, pageTitle);
        ensureScriptSummaryPages(script);
      }
      toastMsg = `已填入摘要分頁「${activePage.title}」`;
    } else {
      const curActTitle = getActiveAct(script)?.title || '';
      const nextTitle = nextDefaultSummaryPageTitle(script, pageTitle || curActTitle);
      const created = createSummaryPage(script, { title: nextTitle, content: summaryText, enabled: true });
      if (!created) {
        engineHooks.showToast('摘要分頁已達上限（20 頁），請先刪除舊分頁後再試', 'warn');
        return false;
      }
      toastMsg = `已新增前情提要分頁「${created.title}」（未覆蓋舊摘要）`;
    }
    saveState(true);
    engineHooks.renderPlotTab();
    engineHooks.showToast(toastMsg, 'success');
    return true;
  } catch (err) {
    if (err?.isUserAborted) {
      engineHooks.showToast('已取消摘要整理', 'info');
    } else {
      engineHooks.showToast(err.message || '摘要失敗', 'error');
    }
    return false;
  } finally {
    endAuxTask('summarize', auxController);
    stopBtnTimer();
  }
}

function getRecentValidMessagesAcrossActs(script) {
  const current = getValidStoryMessages(script);
  if (current.length > 0 || !Array.isArray(script?.acts) || script.acts.length === 0) return current;
  const activeIdx = script.acts.findIndex(a => a.id === script.activeActId);
  const orderedActs = [
    ...(activeIdx > 0 ? script.acts.slice(0, activeIdx).reverse() : []),
    ...script.acts.slice(activeIdx + 1).reverse()
  ];
  for (const act of orderedActs) {
    const msgs = Array.isArray(act?.messages) ? act.messages.filter(m => m && !m.isError) : [];
    if (msgs.length > 0) return msgs;
  }
  return [];
}

export async function handleOrganizeClues() {
  const script = getActiveScript();
  if (!script || !Array.isArray(script.clues) || script.clues.length < 2) {
    engineHooks.showToast('目前線索數量少於 2 條，無需整理', 'info');
    return false;
  }

  const auxController = beginAuxTask('clues');
  if (!auxController) {
    engineHooks.showToast('已取消線索整理', 'info');
    return false;
  }
  const stopBtnTimer = startButtonSpinnerTimer(
    typeof document !== 'undefined' ? document.getElementById('btnOrganizeClues') : null,
    '整理中',
    { compact: true, cancellable: true }
  );

  try {
    let parsed;
    if (appState.aiConfig.provider === 'mock') {
      const seen = new Set();
      const keep = [];
      const removed = [];
      for (const raw of script.clues) {
        const text = String(raw || '').trim().slice(0, 200);
        if (!text) continue;
        const key = text.toLowerCase();
        if (seen.has(key)) {
          removed.push({ text, reason: '重複項目' });
          continue;
        }
        if (/已結案|已完成|已解決|已消耗|已過期/.test(text)) {
          removed.push({ text, reason: '已結案或已消耗' });
          continue;
        }
        seen.add(key);
        if (keep.length < 8) keep.push(text);
        else removed.push({ text, reason: '精簡上限裁切' });
      }
      parsed = { keep, removed };
    } else {
      const clueLines = script.clues.map((c, i) => `${i + 1}. ${c}`).join('\n');
      const recentMsgs = getRecentValidMessagesAcrossActs(script);
      const summaryText = getCompiledStorySummary(script) || '（無）';
      const prompt = `你是一位嚴謹的劇本狀態管理員，請協助精簡以下「關鍵線索 / 劇情變數」清單。

【與前情提要的分工原則】
- 「前情提要」負責記錄已發生的事件經過與歷史背景；
- 「關鍵線索 / 劇情變數」只保留**目前仍持續生效、會影響接下來劇情的即時狀態**（理想 5～10 條）：
  1. 主角或角色仍持有的關鍵道具／證物／密函／籌碼
  2. 尚未解開的謎團、未回收的伏筆
  3. 進行中的約定、威脅、倒數或關係制約
- 請**移除**以下項目：已結案／已解開的舊謎團、已消耗或失去作用的物品、與其他條目重複或可合併的項目、以及純粹敘述過去劇情經過且已寫入前情提要的條目。

請「僅輸出純 JSON 物件」（不要輸出任何解釋文字或 Markdown 標記）：
{
  "keep": ["精簡後保留或合併的條目（每條 25 字內，最多 10 條）"],
  "removed": [{"text": "建議移除的原始條目文字", "reason": "移除原因（8字內）"}]
}

【劇本】${script.title}
【當前場景】${script.currentScene || '（未設定）'}
【前情提要】
${summaryText}

【目前線索清單（共 ${script.clues.length} 條）】
${clueLines}

【近期對話紀錄】
${recentMsgs.length > 0 ? formatRecentTranscript(recentMsgs, 25) : '（暫無近期對話）'}`;
      parsed = parseOrganizedCluesJson(await requestSingleTurnPrompt(prompt, '整理線索', 0.3, { signal: auxController.signal }));
    }

    const preview = previewClueOrganization(script.clues, parsed);
    if (!preview.changed) {
      engineHooks.showToast('目前線索清單已很精簡，無需調整', 'info');
      return false;
    }

    const lines = [
      `條數變化：${script.clues.length} 條 → ${preview.keep.length} 條`,
      '',
      '【保留／合併後】',
      ...(preview.keep.length > 0 ? preview.keep.map(c => `• ${c}`) : ['（清空）'])
    ];
    if (preview.removedItems.length > 0) {
      lines.push('', `【將移除（${preview.removedItems.length} 條）】`);
      preview.removedItems.slice(0, 12).forEach(r => {
        lines.push(`• ${r.text}${r.reason ? `（${r.reason}）` : ''}`);
      });
      if (preview.removedItems.length > 12) {
        lines.push(`…其餘 ${preview.removedItems.length - 12} 條一併移除`);
      }
    }

    engineHooks.openConfirm('確認套用精簡後的線索清單？', lines.join('\n'), () => {
      script.clues = preview.keep;
      saveState(true);
      engineHooks.renderPlotTab();
      engineHooks.showToast(`已精簡線索清單（剩餘 ${preview.keep.length} 條核心變數）`, 'success');
    });
    return true;
  } catch (err) {
    if (err?.isUserAborted) {
      engineHooks.showToast('已取消線索整理', 'info');
    } else {
      engineHooks.showToast(err.message || '整理線索失敗', 'error');
    }
    return false;
  } finally {
    endAuxTask('clues', auxController);
    stopBtnTimer();
  }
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
    const prevScene = script.currentScene || '（未設定）';
    const targetScene = String(nextScene || script.currentScene || '').trim() || '（未設定）';
    let updates;

    if (appState.aiConfig.provider === 'mock') {
      const recentText = validMsgs.slice(-4).map(m => String(m.content || '')).join('\n');
      const sceneHint = extractSceneHint(targetScene, '新場景');
      updates = script.characters.map((c, idx) => {
        const isActive = idx === 0 ? true : isCharacterMentionedInText(c, recentText);
        return {
          name: c.name,
          status: (isActive ? `前往「${sceneHint}」展開新一幕` : (c.status || '暫離現場')).slice(0, 15),
          active: isActive,
          motivationNote: ''
        };
      });
    } else {
      const charLines = script.characters.map((c, idx) =>
        `- ${c.name}${idx === 0 ? '（主角）' : ''}（${c.role || '未定'}）| 目前狀態：${c.status || '未設定'} | 目前位置：${c.location || '未設定'} | 目前服裝：${c.outfit || '未設定'} | 目前在場：${c.active !== false ? 'true' : 'false'}`
      ).join('\n');
      const prompt = `劇本即將從上一幕切換至新一幕，請根據上一幕尾聲對話與新一幕初始場景，推斷每位現有角色在新一幕開場時是否在場（active）、最新狀態（status，15字內）與最新服裝（outfit，僅在劇情中曾換裝、淋濕、破損、配戴新物件或目前空白有據可填時填寫，無變化請留空字串）。主角原則上保持 active: true（除非劇情明確離開或昏迷失蹤）；若劇情以第一人稱「我」描寫主角換裝或狀態變化，也請使用主角角色名一併更新；已在上一幕離開或未隨行前往新場景的角色請設為 active: false。請「僅輸出純 JSON 陣列」（不要輸出任何解釋文字或 Markdown 標記）：
[
  {
    "name": "現有角色姓名",
    "active": true,
    "status": "新一幕開場狀態（15字內）",
    "outfit": "新一幕最新服裝（無變化請留空字串）",
    "location": "新一幕開場站位或所在位置（15字內，無變化請留空字串）"
  }
]

【劇本】${script.title}
【上一幕最終場景】${prevScene}
【新一幕初始場景】${targetScene}
【前情提要】${getCompiledStorySummary(script) || '（無）'}
【現有角色清單】
${charLines}

【上一幕近期對話】
${formatRecentTranscript(validMsgs, 25)}`;
      updates = parseCharacterSyncJson(await requestSingleTurnPrompt(prompt, '同步新一幕在場人物', 0.3));
    }

    const changes = applyCharacterStateSync(script, updates, { respectLock: true });
    if (changes.length > 0) saveState(true);
    return changes.length;
  } catch {
    return 0;
  }
}

function collectCharacterRelevantMessages(script, targetChar, { maxTotal = 20, maxRecent = 12 } = {}) {
  const acts = Array.isArray(script?.acts) && script.acts.length > 0
    ? script.acts
    : [{ id: 'act-1', title: '第一幕', messages: Array.isArray(script?.messages) ? script.messages : [] }];
  const multiAct = acts.length > 1;
  const isProtag = script?.characters?.[0]?.id === targetChar?.id;

  const allEntries = [];
  acts.forEach((act) => {
    const msgs = Array.isArray(act?.messages) ? act.messages : [];
    msgs.forEach((m) => {
      if (!m || m.isError || !String(m.content || '').trim()) return;
      allEntries.push({
        msg: multiAct ? { ...m, _actTitle: act.title || '' } : m,
        actId: act.id
      });
    });
  });
  if (allEntries.length === 0) return [];

  const activeEntries = allEntries.filter(e => e.actId === script.activeActId);
  const recentSource = activeEntries.length > 0 ? activeEntries : allEntries;
  const recentSet = new Set(recentSource.slice(-maxRecent));

  const earlierCap = Math.max(0, maxTotal - recentSet.size);
  const earlierMatches = [];
  for (let i = allEntries.length - 1; i >= 0 && earlierMatches.length < earlierCap; i--) {
    const entry = allEntries[i];
    if (recentSet.has(entry)) continue;
    const hit = isCharacterMentionedInText(targetChar, entry.msg.content) || (isProtag && entry.msg.role === 'ai');
    if (hit) earlierMatches.push(entry);
  }
  const pickedSet = new Set([...earlierMatches, ...recentSet]);
  return allEntries.filter(e => pickedSet.has(e)).map(e => e.msg);
}

function confirmAndApplyCharacterSync(script, updates, { emptyMsg, confirmTitle, successMsg, syncOptions = {} }) {
  const changes = previewCharacterStateSync(script, updates, syncOptions);
  if (changes.length === 0) {
    engineHooks.showToast(emptyMsg, 'info');
    return;
  }
  const previewLines = changes.map(ch => {
    const parts = [`• ${ch.name}`];
    if (ch.roleChanged) parts.push(`  身分：「${ch.prevRole || '未設定'}」→「${ch.nextRole}」`);
    if (ch.activeChanged) parts.push(`  出場：${ch.prevActive ? '在場' : '離場'} → ${ch.nextActive ? '在場' : '離場'}`);
    if (ch.statusChanged) parts.push(`  狀態：「${ch.prevStatus || '未設定'}」→「${ch.nextStatus}」`);
    if (ch.locationChanged) parts.push(`  位置：「${ch.prevLocation || '未設定'}」→「${ch.nextLocation}」`);
    if (ch.outfitChanged) parts.push(`  服裝：「${ch.prevOutfit || '未設定'}」→「${ch.nextOutfit}」`);
    if (ch.appearanceChanged) parts.push(`  外表：「${ch.prevAppearance || '未設定'}」→「${ch.nextAppearance}」`);
    if (ch.physiqueChanged) parts.push(`  身材：「${ch.prevPhysique || '未設定'}」→「${ch.nextPhysique}」`);
    if (ch.traitsChanged) parts.push(`  性格：「${ch.prevTraits || '未設定'}」→「${ch.nextTraits}」`);
    if (ch.motivationChanged) {
      parts.push(ch.motivationNote
        ? `  動機補充：${ch.motivationNote}`
        : `  動機：「${ch.prevMotivation || '未設定'}」→「${ch.nextMotivation}」`);
    }
    return parts.join('\n');
  }).join('\n');

  engineHooks.openConfirm(confirmTitle(changes.length), previewLines, () => {
    applyCharacterStateSync(script, updates, syncOptions);
    saveState(true);
    engineHooks.renderCharactersTab();
    engineHooks.showToast(successMsg(changes.length), 'success');
  });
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

  const auxController = beginAuxTask('charSync');
  if (!auxController) {
    engineHooks.showToast('已取消人物狀態整理', 'info');
    return;
  }
  const stopBtnTimer = startButtonSpinnerTimer(
    typeof document !== 'undefined' ? document.getElementById('btnSyncCharStatus') : null,
    '整理中',
    { cancellable: true }
  );
  try {
    let updates;
    if (appState.aiConfig.provider === 'mock') {
      const recentText = validMsgs.slice(-4).map(m => String(m.content || '')).join('\n');
      const sceneHint = extractSceneHint(script.currentScene);
      updates = script.characters.map((c, idx) => {
        const mentioned = isCharacterMentionedInText(c, recentText);
        const isActive = idx === 0 ? true : mentioned;
        const nextStatus = mentioned
          ? `剛參與「${sceneHint}」關鍵互動`
          : (isActive ? `於「${sceneHint}」戒備觀望` : c.status || '暫離現場待命');
        return { name: c.name, status: nextStatus.slice(0, 15), active: isActive, motivationNote: '' };
      });
    } else {
      const charLines = script.characters.map((c, idx) =>
        `- ${c.name}${idx === 0 ? '（主角）' : ''}（${c.role || '未定'}）| 目前狀態：${c.status || '未設定'} | 目前服裝：${c.outfit || '未設定'} | 目前在場：${c.active !== false ? 'true' : 'false'} | 動機：${c.motivation || '無'}`
      ).join('\n');
      const prompt = `請根據以下劇本最近對話紀錄，推斷現有全部角色此刻的最新狀態、服裝與在場情形，並「僅輸出純 JSON 陣列」（不要輸出任何解釋文字或 Markdown 標記）。若劇情以第一人稱「我」描寫主角換裝或狀態變化，也請使用主角角色名一併更新：
[
  {
    "name": "現有角色姓名",
    "status": "最新狀態與情緒（15字內）",
    "outfit": "若近期劇情中服裝、配飾或衣物狀態有變化或目前空白有據可填請填最新服裝，無變化請留空字串",
    "location": "角色此刻的精確站位或相對位置（15字內，無變化請留空字串）",
    "active": true,
    "motivationNote": "僅在角色立場或目標有重大轉折時填寫，否則留空字串"
  }
]

【劇本】${script.title}
【當前場景】${script.currentScene || '（未設定）'}
【現有角色清單】
${charLines}

【近期對話紀錄】
${formatRecentTranscript(validMsgs, 25)}`;
      updates = parseCharacterSyncJson(await requestSingleTurnPrompt(prompt, '人物狀態整理', 0.3, { signal: auxController.signal }));
    }

    confirmAndApplyCharacterSync(script, updates, {
      emptyMsg: '所有人物狀態皆與最新劇情一致，無需變更',
      confirmTitle: n => `確認套用 ${n} 位人物的最新狀態？`,
      successMsg: n => `已同步更新 ${n} 位人物狀態`
    });
  } catch (err) {
    if (err?.isUserAborted) {
      engineHooks.showToast('已取消人物狀態整理', 'info');
    } else {
      engineHooks.showToast(err.message || '整理人物狀態失敗', 'error');
    }
  } finally {
    endAuxTask('charSync', auxController);
    stopBtnTimer();
  }
}

export async function handleSyncSingleCharacterStatus(charId, triggerBtn = null) {
  const script = getActiveScript();
  const targetChar = script?.characters?.find(c => c.id === charId);
  if (!targetChar) return;
  const summaryText = getCompiledStorySummary(script);
  const relevantMsgs = collectCharacterRelevantMessages(script, targetChar);
  if (relevantMsgs.length === 0 && !summaryText) {
    engineHooks.showToast('目前尚無對話紀錄或前情提要可供整理人物檔案', 'warn');
    return;
  }

  const auxKey = `charSingle:${charId}`;
  const auxController = beginAuxTask(auxKey);
  if (!auxController) {
    engineHooks.showToast(`已取消整理「${targetChar.name}」檔案`, 'info');
    return;
  }
  const stopBtn = startButtonSpinnerTimer(triggerBtn, '整理中', { compact: true, cancellable: true });
  try {
    const isProtag = script.characters[0]?.id === targetChar.id;
    let updates;

    if (appState.aiConfig.provider === 'mock') {
      const recentText = relevantMsgs.slice(-4).map(m => String(m.content || '')).join('\n');
      const mentioned = isCharacterMentionedInText(targetChar, recentText);
      const isActive = isProtag ? true : mentioned;
      const sceneHint = extractSceneHint(script.currentScene);
      const nextStatus = mentioned
        ? `於「${sceneHint}」剛完成互動`
        : (isActive ? `於「${sceneHint}」留意局勢` : '暫離現場待命');
      updates = [{ name: targetChar.name, status: nextStatus.slice(0, 24), outfit: '', active: isActive, motivation: '' }];
    } else {
      const cluesBlock = Array.isArray(script.clues) && script.clues.length > 0
        ? script.clues.map((c, i) => `${i + 1}. ${c}`).join('；')
        : '（無）';
      const transcriptBlock = relevantMsgs.length > 0
        ? formatRecentTranscript(relevantMsgs, 20, 550)
        : '（暫無對話紀錄，請依前情提要推斷）';

      const prompt = `請根據以下劇本的【前情提要】、【關鍵線索】與【相關劇情對話】，專門為角色「${targetChar.name}」進行完整個人檔案整理與同步，並「僅輸出純 JSON 物件」（不要輸出任何解釋文字或 Markdown 標記）：
{
  "name": "${targetChar.name}",
  "role": "若劇情揭露了新身分或目前定位有空白可補充請填寫，無變化請留空字串",
  "appearance": "若欄位空白且劇情曾描寫外表特徵，或近期外貌有明顯變化（如受傷、變裝）請整理填寫，無變化請留空字串",
  "physique": "若欄位空白且劇情曾描寫身材體態請補全，無變化請留空字串",
  "outfit": "若近期劇情中服裝、配飾或衣物狀態（換裝、破損、淋濕等）有變化或目前空白有據可填，請填最新服裝，無變化請留空字串",
  "location": "角色此刻的站位或所在位置（15字內，無變化請留空字串）",
  "status": "最新即時狀態、位置與情緒（25字內；無變化請留空字串）",
  "traits": "若劇情展現了新性格側面或目前空白請補全整合，無變化請留空字串",
  "motivation": "若角色對主角態度、關係親疏、秘密或目標有進展或轉折，請整併舊動機寫出完整新版（80字內），無變化請留空字串",
  "active": true
}

【重要規則】
1. 僅依據提供的劇情與摘要事實填寫，嚴禁憑空捏造劇情沒提到的設定。
2. 某欄位若與「目標角色現況」完全一致、沒有新細節或轉折，請務必輸出空字串 ""（不要原封不動照抄舊文字）。
3. 若舊設定已有完整細節、劇情只是補充新進展（如關係深化、秘密揭露），請在保留重要舊脈絡的前提下整併改寫，不要洗掉關鍵設定。

【劇本】${script.title}
【當前場景】${script.currentScene || '（未設定）'}
【前情提要】
${summaryText || '（無）'}
【關鍵線索 / 劇情變數】${cluesBlock}

【目標角色現況】
- 姓名：${targetChar.name}${isProtag ? '（主角）' : ''}
- 身分 / 定位：${targetChar.role || '（空白）'}
- 目前在場：${targetChar.active !== false ? 'true' : 'false'}
- 目前狀態：${targetChar.status || '（空白）'}
- 目前位置：${targetChar.location || '（空白）'}
- 目前服裝：${targetChar.outfit || '（空白）'}
- 外表特徵：${targetChar.appearance || '（空白）'}
- 身材體態：${targetChar.physique || '（空白）'}
- 性格特徵：${targetChar.traits || '（空白）'}
- 動機與關係：${targetChar.motivation || '（空白）'}

【相關劇情與近期對話】
${transcriptBlock}`;
      const parsedList = parseCharacterSyncJson(await requestSingleTurnPrompt(prompt, `整理「${targetChar.name}」檔案`, 0.3, { signal: auxController.signal }));
      updates = parsedList[0] && typeof parsedList[0] === 'object' ? [{ ...parsedList[0], name: targetChar.name }] : [];
    }

    confirmAndApplyCharacterSync(script, updates, {
      emptyMsg: `「${targetChar.name}」的個人檔案已與最新劇情一致，無需變更`,
      confirmTitle: () => `確認更新「${targetChar.name}」的個人檔案？`,
      successMsg: () => `已更新「${targetChar.name}」的個人檔案`,
      syncOptions: { includeProfile: true }
    });
  } catch (err) {
    if (err?.isUserAborted) {
      engineHooks.showToast(`已取消整理「${targetChar.name}」檔案`, 'info');
    } else {
      engineHooks.showToast(err.message || '整理人物檔案失敗', 'error');
    }
  } finally {
    endAuxTask(auxKey, auxController);
    stopBtn();
  }
}

export function updateStreamingDraft(patch) {
  if (typeof document === 'undefined') return;
  if (!runtime.streamingDraft) {
    runtime.streamingDraft = { thinking: '', content: '', model: '', statusText: 'AI 思考推演中...' };
  }
  runtime.streamingDraft = { ...runtime.streamingDraft, ...patch };
  if (!document.getElementById('streamingCard')) {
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
  if (typeof document === 'undefined') return;
  const btn = document.getElementById('btnSend');
  if (!btn) return;
  btn.disabled = false;
  if (runtime.isGenerating) {
    btn.className = 'h-10 px-3 sm:px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 transition shadow-sm shrink-0';
    btn.innerHTML = '<i data-lucide="square" class="w-3.5 h-3.5 fill-current"></i><span class="hidden sm:inline">停止</span>';
    btn.setAttribute('aria-label', '停止生成');
  } else {
    btn.className = 'btn-accent h-10 px-3 sm:px-4 rounded-xl disabled:opacity-50 disabled:cursor-not-allowed text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 transition shadow-sm shrink-0';
    btn.innerHTML = '<i data-lucide="send" class="w-4 h-4"></i><span class="hidden sm:inline">推演</span>';
    btn.setAttribute('aria-label', '送出推演');
  }
  if (typeof lucide !== 'undefined') lucide.createIcons();
}

const PROVIDER_RUNNERS = {
  gemini: (script) => callRealGemini(script, { updateStreamingDraft }),
  claude: (script) => callRealClaude(script, { updateStreamingDraft }),
  xai: (script) => callRealXai(script, { updateStreamingDraft }),
  openai: (script) => callRealOpenAI(script, {}, { updateStreamingDraft })
};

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

  const switchedAway = () =>
    runtime.activeAbortController?.signal.aborted && (appState.activeScriptId !== script.id || script.activeActId !== originActId);

  try {
    const runner = PROVIDER_RUNNERS[appState.aiConfig.provider];
    const result = runner
      ? await runner(script)
      : await generateMockThinkingAndReply(
          script,
          [...getValidStoryMessages(script)].reverse().find(m => m.role !== 'ai'),
          { updateStreamingDraft }
        );

    if (switchedAway()) return;
    const computedUsage = result.usage || {
      inputTokens: estimateTokens(buildSystemPrompt(script) + script.messages.slice(-12).map(m => m.content).join('')),
      outputTokens: estimateTokens((result.thinking || '') + (result.content || '')),
      estimated: true
    };
    const preTurnState = {
      characters: JSON.parse(JSON.stringify(script.characters || [])),
      clues: JSON.parse(JSON.stringify(script.clues || []))
    };
    script.messages.push({
      id: uid('m'),
      role: 'ai',
      thinking: result.thinking,
      content: result.content,
      suggestions: result.suggestions,
      directorIdeas: result.directorIdeas,
      usedModel: result.usedModel || '',
      ...(result.fallbackFrom ? { fallbackFrom: result.fallbackFrom } : {}),
      usage: computedUsage,
      preTurnState,
      timestamp: nowTimeStr()
    });
    const hadPrevHighlights = clearCharacterTransientHighlights(script);
    const addedChars = insertNewCharactersBelowProtagonist(script, result.newCharacters);
    let updatedChars = [];
    if (appState.aiConfig.autoUpdateCharacterStatus !== false) {
      updatedChars = applyCharacterStatusUpdates(script, result.characterUpdates);
    }
    if (hadPrevHighlights || addedChars.length > 0 || updatedChars.length > 0) engineHooks.renderCharactersTab();
    if (addedChars.length > 0) {
      engineHooks.showToast(`✨ 新角色「${addedChars.map(c => c.name).join('、')}」已自動加入人物檔案（主角下方）`, 'success');
    }
    if (appState.aiConfig.autoUpdateClues !== false) {
      const clueRes = applyClueUpdates(script, result.clueUpdates);
      const removedCount = clueRes.removed?.length || 0;
      const totalClueChanges = clueRes.added.length + clueRes.updated.length + removedCount;
      if (totalClueChanges > 0) {
        engineHooks.renderPlotTab();
        if (totalClueChanges === 1 && clueRes.added.length === 1) {
          const t = clueRes.added[0].text;
          engineHooks.showToast(`🔍 已自動收錄線索：${t.slice(0, 24)}${t.length > 24 ? '…' : ''}`, 'success');
        } else if (removedCount > 0 && clueRes.added.length === 0 && clueRes.updated.length === 0) {
          engineHooks.showToast(`🧹 已自動結案移除 ${removedCount} 項過期線索`, 'info');
        } else {
          const parts = [
            clueRes.added.length ? `新增 ${clueRes.added.length}` : '',
            clueRes.updated.length ? `更新 ${clueRes.updated.length}` : '',
            removedCount ? `結案移除 ${removedCount}` : ''
          ].filter(Boolean).join('／');
          engineHooks.showToast(`🔍 已隨劇情同步線索（${parts}）`, 'success');
        }
      }
    }
    saveState();
  } catch (err) {
    if (err?.message === '已手動停止推演') {
      engineHooks.showToast('已停止本次推演', 'info');
    } else {
      let friendlyMsg = err?.message || '無法連線至指定 API';
      let debugDetail = err?.debugDetail || '';
      if (!err?.reasonLabel && !debugDetail && err?.message && !/[\u4e00-\u9fff]/.test(err.message)) {
        friendlyMsg = classifyApiErrorReason(err?.status ?? null, err.message).message;
        debugDetail = err.message;
      }
      engineHooks.showToast(friendlyMsg, 'error');
      if (switchedAway()) return;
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
  if (!script.messages[idx]?.isError) createSnapshot(`重生成前備份（第 ${idx + 1} 則）`);
  script.messages = script.messages.slice(0, idx);
  saveState();
  await triggerAiResponse();
}

export async function saveEditedMessageAndGenerate(msgId, newContent) {
  if (runtime.isGenerating) {
    engineHooks.showToast('目前正在推演中，請稍候再試', 'warn');
    return false;
  }
  const script = getActiveScript();
  const idx = script.messages.findIndex(m => m.id === msgId);
  if (idx === -1) return false;
  const trimmed = String(newContent ?? '').trim();
  if (!trimmed) {
    engineHooks.showToast('請先輸入要推演的內容', 'warn');
    return false;
  }
  const hasFollowing = idx < script.messages.length - 1;
  if (hasFollowing) {
    createSnapshot(`編輯重推前備份（第 ${idx + 1} 則）`);
  }
  script.messages[idx].content = trimmed;
  if (hasFollowing) {
    script.messages = script.messages.slice(0, idx + 1);
  }
  runtime.editingMessageId = null;
  saveState();
  engineHooks.renderMessages();
  await triggerAiResponse();
  return true;
}

export async function handleRefreshSuggestions(mode = appState.inputMode) {
  const targetMode = mode === 'director' ? 'director' : 'action';
  if (runtime.isGenerating) {
    engineHooks.showToast('劇情推演中，請稍後再刷新選項', 'info');
    return false;
  }
  if (runtime.refreshingSuggestionsMode) {
    if (abortAuxiliaryRequests('refresh')) {
      engineHooks.showToast('已取消刷新選項', 'info');
    }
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
  const lastAiId = getLatestAiMessage(script)?.id || null;
  const key = targetMode === 'director' ? 'directorIdeas' : 'suggestions';
  const currentOptions = getCurrentSuggestionItems(script, targetMode);

  const auxController = beginAuxTask('refresh');
  if (!auxController) return false;

  runtime.refreshingSuggestionsMode = targetMode;
  engineHooks.renderInputModeButtons();

  try {
    let nextItems = [];
    if (appState.aiConfig.provider === 'mock') {
      await new Promise(resolve => setTimeout(resolve, 240));
      nextItems = buildMockRefreshedSuggestions(script, targetMode, currentOptions);
    } else {
      const prompt = buildRefreshSuggestionsPrompt(script, targetMode, currentOptions, getRecentValidMessagesAcrossActs(script));
      const temp = Math.min(1, Math.max(0.85, Number(appState.aiConfig.temperature) || 0.9));
      const rawReply = await requestSingleTurnPrompt(prompt, targetMode === 'director' ? '刷新導演靈感' : '刷新行動選項', temp, { signal: auxController.signal });
      nextItems = parseRefreshedSuggestions(rawReply, targetMode);
    }

    if (nextItems.length === 0) throw new Error('未能解析到新的選項，請再試一次');
    if (nextItems.length < 3) {
      for (const item of buildMockRefreshedSuggestions(script, targetMode, [...currentOptions, ...nextItems])) {
        if (!nextItems.includes(item) && nextItems.push(item) >= 3) break;
      }
    }

    const originAct = appState.scripts.find(sc => sc.id === originScriptId)?.acts?.find(a => a.id === originActId);
    if (originAct) {
      const latestInAct = getLatestAiMessage(originAct);
      if (lastAiId && latestInAct?.id === lastAiId) latestInAct[key] = nextItems;
      else if (!lastAiId && latestInAct === null) originAct[key] = nextItems;
    }

    saveState(true);
    engineHooks.showToast(targetMode === 'director' ? '已刷新導演指令選項' : '已刷新行動 / 對話選項', 'success');
    return true;
  } catch (err) {
    if (err?.isUserAborted) {
      engineHooks.showToast('已取消刷新選項', 'info');
    } else {
      engineHooks.showToast(err?.message || '刷新選項失敗', 'error');
    }
    return false;
  } finally {
    endAuxTask('refresh', auxController);
    runtime.refreshingSuggestionsMode = null;
    engineHooks.renderInputModeButtons();
  }
}
