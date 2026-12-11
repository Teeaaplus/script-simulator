// AI settings modal (provider / key / model / endpoint). Owns the draft
// state edited inside the modal (aiDraft); the modal writes it back to
// appState.aiConfig on save (see the save handler in bindEvents).
import { $ } from './dom.js';
import { openModal } from './feedback.js';
import { refreshGuidePopoverIfOpen } from './model-guide.js';
import {
  PROVIDER_DEFAULT_MODELS,
  appState,
  defaultModelForBaseUrl,
  defaultModelForProvider,
  escapeHtml,
  maskApiKeyPreview,
  normalizeBaseUrlKey,
  normalizeBaseUrlMap,
  isValidBaseUrl,
  sanitizeModelForBaseUrl
} from '../state.js';
import { GROQ_CURATED_FALLBACKS, isGroqBaseUrl } from '../providers/groq.js';

export const aiDraft = {
  provider: 'mock',
  apiKeys: { gemini: '', openai: '', claude: '', xai: '' },
  apiKeysByBaseUrl: {},
  openaiBaseUrl: 'https://api.openai.com/v1',
  modelsByProvider: { ...PROVIDER_DEFAULT_MODELS },
  modelsByBaseUrl: {}
};

export const PROVIDER_META = {
  gemini: {
    dot: 'bg-indigo-500',
    pillPrefix: 'Gemini',
    keyLabel: 'Gemini API Key（支援 AIza / AQ.，各引擎金鑰獨立儲存）',
    keyPlaceholder: '貼上 Gemini API Key（AIza... 或 AQ....）'
  },
  claude: {
    dot: 'bg-orange-500',
    pillPrefix: 'Claude',
    keyLabel: 'Anthropic Claude API Key（sk-ant-...，各引擎金鑰獨立儲存）',
    keyPlaceholder: '貼上 Anthropic API Key（sk-ant-...）'
  },
  xai: {
    dot: 'bg-sky-500',
    pillPrefix: 'xAI',
    keyLabel: 'xAI Grok API Key（xai-...，各引擎金鑰獨立儲存）',
    keyPlaceholder: '貼上 xAI API Key（xai-...）'
  },
  openai: {
    dot: 'bg-violet-500',
    pillPrefix: 'GPT/API',
    keyLabel: 'API Key（依 Base URL 獨立儲存，切換站點不會混用）',
    keyPlaceholder: '貼上目前 Base URL 對應的 API Key（sk-... / gsk_...）'
  }
};

export function renderGroqQuickModelPills(models = GROQ_CURATED_FALLBACKS) {
  const wrap = $('groqQuickModelPills');
  if (!wrap) return;
  const list = Array.isArray(models) && models.length > 0 ? models : GROQ_CURATED_FALLBACKS;
  wrap.innerHTML = list.slice(0, 6).map((m, i) => `
    <button type="button" data-pick-model="${escapeHtml(m)}" class="px-2 py-0.5 rounded-md text-[11px] font-mono ${
      i === 0
        ? 'bg-amber-50 dark:bg-amber-500/15 hover:bg-amber-100 dark:hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-500/35'
        : 'bg-slate-100 dark:bg-slate-800 hover:bg-indigo-500/20 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
    } transition">${escapeHtml(m)}</button>
  `).join('');
}

const OPENAI_ENDPOINT_QUICK_MODELS = {
  openai: {
    label: 'OpenAI 推薦模型：',
    models: [
      { id: 'gpt-6-luna', tone: 'tone-emerald', tag: '主力' },
      { id: 'gpt-6.1-sol', tone: '' },
      { id: 'gpt-6.2-sol', tone: '' }
    ]
  },
  deepseek: {
    label: 'DeepSeek 推薦模型：',
    models: [
      { id: 'deepseek-flash', tone: 'tone-sky', tag: '主力' },
      { id: 'deepseek-reasoner', tone: '' }
    ]
  },
  openrouter: {
    label: 'OpenRouter 推薦模型：',
    models: [
      { id: 'meta/muse-ember-1.1:free', tone: 'tone-fuchsia', tag: '免費' },
      { id: 'anthropic/claude-sonnet-5.5', tone: 'tone-violet' },
      { id: 'deepseek/deepseek-v4.1-flash', tone: '' },
      { id: 'openai/gpt-oss-120b', tone: '' },
      { id: 'meta/muse-ember-1.1', tone: '' }
    ]
  },
  meta: {
    label: 'Meta 官方模型：',
    models: [
      { id: 'muse-ember-1.1', tone: 'tone-blue', tag: '1M' },
      { id: 'muse-spark-1.3', tone: '' },
      { id: 'muse-wonder-1.0', tone: '' }
    ]
  },
  custom: {
    label: '常用相容模型：',
    models: [
      { id: 'gpt-6-luna', tone: 'tone-emerald' },
      { id: 'deepseek-flash', tone: 'tone-sky' },
      { id: 'meta/muse-ember-1.1:free', tone: 'tone-fuchsia', url: 'https://openrouter.ai/api/v1' },
      { id: 'muse-ember-1.1', tone: 'tone-blue', url: 'https://api.meta.ai/v1' }
    ]
  }
};

function detectOpenaiEndpointKey(urlStr) {
  const u = String(urlStr || '').toLowerCase();
  if (isGroqBaseUrl(u)) return 'groq';
  if (u.includes('api.meta.ai')) return 'meta';
  if (u.includes('openrouter.ai')) return 'openrouter';
  if (u.includes('deepseek.com')) return 'deepseek';
  if (u.includes('api.openai.com')) return 'openai';
  return 'custom';
}

export function renderOpenaiQuickModelPills(endpointKey) {
  const wrap = $('openaiQuickModelPills');
  const labelEl = $('openaiQuickModelsLabel');
  if (!wrap) return;
  const spec = OPENAI_ENDPOINT_QUICK_MODELS[endpointKey] || OPENAI_ENDPOINT_QUICK_MODELS.custom;
  if (labelEl) labelEl.textContent = spec.label;
  const curModel = ($('inputApiModel')?.value || '').trim();
  wrap.innerHTML = spec.models.map(item => `
    <button type="button" data-pick-model="${escapeHtml(item.id)}"${item.url ? ` data-pick-url="${escapeHtml(item.url)}"` : ''} class="ai-quick-pill ${item.tone || ''} ${curModel === item.id ? 'is-selected' : ''}">
      <span>${escapeHtml(item.id)}</span>${item.tag ? `<span class="ai-pill-tag"><span>${escapeHtml(item.tag)}</span></span>` : ''}
    </button>
  `).join('');
}

export function renderApiKeyStatusBadge() {
  const badge = $('apiKeyStatusBadge');
  const keyInput = $('inputApiKey');
  if (!badge || !keyInput) return;
  const val = keyInput.value.trim();
  if (val) {
    badge.textContent = `專屬金鑰：${maskApiKeyPreview(val)}`;
    badge.className = 'text-[10px] px-1.5 py-0.5 rounded font-mono bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 shrink-0';
  } else {
    badge.textContent = '此站點未填金鑰';
    badge.className = 'text-[10px] px-1.5 py-0.5 rounded font-mono bg-amber-500/15 text-amber-700 dark:text-amber-300 shrink-0';
  }
}

export function syncOpenaiEndpointUi() {
  const endpointKey = aiDraft.provider === 'openai' ? detectOpenaiEndpointKey(aiDraft.openaiBaseUrl) : '';
  const isGroq = endpointKey === 'groq';
  const toggleFlexWrap = (id, show) => {
    const el = $(id);
    if (!el) return;
    el.classList.toggle('hidden', !show);
    el.classList.toggle('flex', show);
  };
  toggleFlexWrap('openaiQuickModels', aiDraft.provider === 'openai' && !isGroq);
  toggleFlexWrap('groqQuickModels', isGroq);
  if (isGroq && !$('groqQuickModelPills')?.children.length) {
    renderGroqQuickModelPills(GROQ_CURATED_FALLBACKS);
  } else if (aiDraft.provider === 'openai' && !isGroq) {
    renderOpenaiQuickModelPills(endpointKey);
  }

  document.querySelectorAll('#openaiPresetsWrap [data-preset-key]').forEach(btn => {
    btn.classList.toggle('is-active', btn.dataset.presetKey === endpointKey);
  });

  const showFallback = aiDraft.provider === 'gemini' || isGroq;
  $('autoFallbackFieldWrap')?.classList.toggle('hidden', !showFallback);
  const descEl = $('autoFallbackDesc');
  if (descEl) {
    descEl.textContent = isGroq
      ? 'Groq 遇 429 限流、503 忙碌或 404 時，使用同一把 Key 自動查詢並無縫切換至下一個高能力模型'
      : 'Gemini 滿載或 404 時自動重試並無縫切換至下一個最新可用模型，全部失敗才提示';
  }

  if (aiDraft.provider === 'openai') {
    const keyLabelEl = $('labelApiKeyTitle');
    const keyInput = $('inputApiKey');
    if (isGroq) {
      if (keyLabelEl) keyLabelEl.textContent = 'Groq API Key（gsk_...，同一把金鑰支援自動查詢可用模型與備援切換）';
      if (keyInput) keyInput.placeholder = '貼上 Groq API Key（gsk_...）';
    } else if (endpointKey === 'meta') {
      if (keyLabelEl) keyLabelEl.textContent = 'Meta 官方 API Key（api.meta.ai/v1，與 OpenRouter 獨立儲存）';
      if (keyInput) keyInput.placeholder = '貼上 Meta Model API Key...';
    } else if (endpointKey === 'openrouter') {
      if (keyLabelEl) keyLabelEl.textContent = 'OpenRouter API Key（sk-or-...，與 Meta 官方獨立儲存）';
      if (keyInput) keyInput.placeholder = '貼上 OpenRouter API Key（sk-or-...）';
    } else {
      if (keyLabelEl) keyLabelEl.textContent = PROVIDER_META.openai.keyLabel;
      if (keyInput) keyInput.placeholder = PROVIDER_META.openai.keyPlaceholder;
    }
  }
}

export function switchOpenaiBaseUrlInModal(newUrl, forcedModel = null, savePrev = true) {
  const keyInput = $('inputApiKey');
  const modelInput = $('inputApiModel');
  if (savePrev && aiDraft.provider === 'openai' && isValidBaseUrl(aiDraft.openaiBaseUrl)) {
    const prevKey = keyInput.value.trim();
    if (prevKey) aiDraft.apiKeysByBaseUrl[aiDraft.openaiBaseUrl] = prevKey;
    else delete aiDraft.apiKeysByBaseUrl[aiDraft.openaiBaseUrl];
    const prevModel = modelInput.value.trim();
    if (prevModel) aiDraft.modelsByBaseUrl[aiDraft.openaiBaseUrl] = sanitizeModelForBaseUrl(aiDraft.openaiBaseUrl, prevModel);
  }
  aiDraft.openaiBaseUrl = normalizeBaseUrlKey(newUrl);
  keyInput.value = aiDraft.apiKeysByBaseUrl[aiDraft.openaiBaseUrl] || '';
  const nextModel = forcedModel || sanitizeModelForBaseUrl(aiDraft.openaiBaseUrl, aiDraft.modelsByBaseUrl[aiDraft.openaiBaseUrl]);
  modelInput.value = nextModel;
  modelInput.placeholder = defaultModelForBaseUrl(aiDraft.openaiBaseUrl);
  if (forcedModel) aiDraft.modelsByBaseUrl[aiDraft.openaiBaseUrl] = forcedModel;
  syncOpenaiEndpointUi();
  renderApiKeyStatusBadge();
}

export function openAiSettingsModal() {
  const cfg = appState.aiConfig;
  aiDraft.apiKeys = { gemini: '', openai: '', claude: '', xai: '', ...(cfg.apiKeys && typeof cfg.apiKeys === 'object' ? cfg.apiKeys : {}), openai: '' };
  aiDraft.apiKeysByBaseUrl = normalizeBaseUrlMap(cfg.apiKeysByBaseUrl);
  aiDraft.openaiBaseUrl = normalizeBaseUrlKey(cfg.baseUrl);
  if (cfg.provider === 'openai' && cfg.apiKey && !aiDraft.apiKeysByBaseUrl[aiDraft.openaiBaseUrl]) {
    aiDraft.apiKeysByBaseUrl[aiDraft.openaiBaseUrl] = String(cfg.apiKey).trim();
  } else if (cfg.provider !== 'mock' && cfg.provider !== 'openai' && cfg.apiKey && !aiDraft.apiKeys[cfg.provider]) {
    aiDraft.apiKeys[cfg.provider] = String(cfg.apiKey).trim();
  }
  aiDraft.modelsByProvider = { ...PROVIDER_DEFAULT_MODELS, ...(cfg.modelsByProvider && typeof cfg.modelsByProvider === 'object' ? cfg.modelsByProvider : {}) };
  aiDraft.modelsByBaseUrl = normalizeBaseUrlMap(cfg.modelsByBaseUrl);
  const keyInputEl = $('inputApiKey');
  const toggleVisBtn = $('btnToggleApiKeyVisible');
  if (keyInputEl) keyInputEl.type = 'password';
  if (toggleVisBtn) toggleVisBtn.textContent = '顯示';
  if (cfg.provider === 'openai' && cfg.model) aiDraft.modelsByBaseUrl[aiDraft.openaiBaseUrl] = cfg.model;
  else if (cfg.provider !== 'mock' && cfg.model) aiDraft.modelsByProvider[cfg.provider] = cfg.model;

  $('inputApiBaseUrl').value = cfg.baseUrl || 'https://api.openai.com/v1';
  $('togglePersistApiKey').checked = Boolean(cfg.persistApiKey);
  $('inputTemperature').value = cfg.temperature ?? 0.8;
  $('tempValLabel').textContent = String(cfg.temperature ?? 0.8);
  $('inputThinkingLevel').value = cfg.thinkingLevel || 'low';
  $('inputMemoryWindow').value = String(cfg.memoryWindow || 20);
  $('inputReplyLength').value = cfg.replyLength || 'standard';
  $('toggleShowThinking').checked = cfg.showThinking !== false;
  $('toggleAutoCharStatusInAi').checked = cfg.autoUpdateCharacterStatus !== false;
  $('toggleAutoCluesInAi').checked = cfg.autoUpdateClues !== false;
  $('toggleAutoFallback').checked = cfg.autoFallback !== false;
  $('promptPreviewBox').classList.add('hidden');

  aiDraft.provider = cfg.provider || 'mock';
  selectProviderInModal(aiDraft.provider, { skipSavePrev: true });
  openModal('modalAiSettings');
}

export function selectProviderInModal(provider, opts = {}) {
  const keyInput = $('inputApiKey');
  const modelInput = $('inputApiModel');
  if (!opts.skipSavePrev && aiDraft.provider !== 'mock') {
    const curKey = keyInput.value.trim();
    const curModel = modelInput.value.trim();
    if (aiDraft.provider === 'openai') {
      aiDraft.apiKeysByBaseUrl[aiDraft.openaiBaseUrl] = curKey;
      if (curModel) aiDraft.modelsByBaseUrl[aiDraft.openaiBaseUrl] = curModel;
    } else {
      aiDraft.apiKeys[aiDraft.provider] = curKey;
      if (curModel) aiDraft.modelsByProvider[aiDraft.provider] = curModel;
    }
  }

  aiDraft.provider = provider;
  document.querySelectorAll('.provider-btn').forEach(btn => {
    const active = btn.dataset.provider === provider;
    btn.className = `provider-btn px-2.5 py-2 rounded-xl border text-xs font-medium text-center transition ${btn.dataset.provider === 'xai' ? 'col-span-2 sm:col-span-1 ' : ''}${
      active
        ? 'bg-indigo-600 text-white border-indigo-500 shadow-sm'
        : 'bg-slate-50 dark:bg-[#1f2638] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
    }`;
  });
  $('apiConfigFields').classList.toggle('hidden', provider === 'mock');
  $('baseUrlFieldWrap').classList.toggle('hidden', provider !== 'openai');

  const toggleFlexWrap = (id, show) => {
    const el = $(id);
    if (!el) return;
    el.classList.toggle('hidden', !show);
    el.classList.toggle('flex', show);
  };
  toggleFlexWrap('openaiPresetsWrap', provider === 'openai');
  toggleFlexWrap('geminiQuickModels', provider === 'gemini');
  toggleFlexWrap('openaiQuickModels', provider === 'openai');
  toggleFlexWrap('claudeQuickModels', provider === 'claude');
  toggleFlexWrap('xaiQuickModels', provider === 'xai');

  $('thinkingLevelFieldWrap')?.classList.toggle('hidden', provider !== 'gemini');
  const tuningGrid = $('aiTuningGrid');
  if (tuningGrid) {
    tuningGrid.classList.toggle('sm:grid-cols-3', provider === 'gemini');
    tuningGrid.classList.toggle('sm:grid-cols-2', provider !== 'gemini');
  }

  const meta = PROVIDER_META[provider];
  const keyLabelEl = $('labelApiKeyTitle');
  if (keyLabelEl) keyLabelEl.textContent = meta?.keyLabel || 'API Key（預設僅保留於目前分頁，各引擎金鑰獨立儲存）';
  keyInput.placeholder = meta?.keyPlaceholder || '貼上 API Key...';

  const tempInput = $('inputTemperature');
  const tempLabel = $('tempValLabel');
  if (tempInput && tempLabel) {
    const isClaude = provider === 'claude';
    tempInput.disabled = isClaude;
    tempInput.classList.toggle('opacity-50', isClaude);
    tempInput.classList.toggle('cursor-not-allowed', isClaude);
    tempLabel.textContent = isClaude ? '官方預設' : String(tempInput.value);
  }

  if (provider === 'mock') {
    keyInput.value = '';
  } else if (provider === 'openai') {
    aiDraft.openaiBaseUrl = normalizeBaseUrlKey($('inputApiBaseUrl').value);
    keyInput.value = aiDraft.apiKeysByBaseUrl[aiDraft.openaiBaseUrl] || '';
    modelInput.placeholder = defaultModelForBaseUrl(aiDraft.openaiBaseUrl);
    modelInput.value = sanitizeModelForBaseUrl(aiDraft.openaiBaseUrl, aiDraft.modelsByBaseUrl[aiDraft.openaiBaseUrl]);
  } else {
    keyInput.value = aiDraft.apiKeys[provider] || '';
    modelInput.placeholder = defaultModelForProvider(provider);
    modelInput.value = aiDraft.modelsByProvider[provider] || defaultModelForProvider(provider);
  }
  syncOpenaiEndpointUi();
  renderApiKeyStatusBadge();
  refreshGuidePopoverIfOpen(aiDraft.provider);
}
