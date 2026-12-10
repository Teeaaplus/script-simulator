// Model selection guide popover (floating card next to the model input
// in the AI settings modal). Owns its pinned / hide-timer state.
import { $ } from './dom.js';
import { escapeHtml } from '../state.js';

let modelGuidePinned = false;
let modelGuideHideTimer = null;

export function positionModelGuidePopover() {
  const btn = $('btnModelGuideTip');
  const pop = $('modelGuidePopover');
  if (!btn || !pop || pop.classList.contains('hidden')) return;
  const btnRect = btn.getBoundingClientRect();
  const popRect = pop.getBoundingClientRect();
  const margin = 12;
  const gap = 8;

  const left = Math.min(Math.max(margin, btnRect.left), Math.max(margin, window.innerWidth - popRect.width - margin));
  let top = btnRect.bottom + gap;
  if (top + popRect.height > window.innerHeight - margin && btnRect.top - popRect.height - gap >= margin) {
    top = btnRect.top - popRect.height - gap;
  }
  top = Math.min(Math.max(margin, top), Math.max(margin, window.innerHeight - popRect.height - margin));
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

const MODEL_GUIDES = {
  gemini: {
    title: 'Gemini 免費扮演・模型 CP 值指南',
    items: [
      { tone: 'emerald', heading: '1. 首選主力：gemini-3.5-flash-lite', model: 'gemini-3.5-flash-lite', desc: '免費每日額度（RPD）大、速度極快且不易 503，繁中角色扮演與劇本標籤最穩，日常推劇首選。' },
      { tone: 'indigo', heading: '2. 關鍵劇情補強：gemini-3.6-flash', model: 'gemini-3.6-flash', desc: '文筆細膩度、長線伏筆與情緒張力更佳，適合大場面或高潮轉折時切換（免費次數較少）。' },
      { tone: 'slate', heading: '3. 超大量備用：Gemma 系列（gemma-3-27b-it / gemma-4）', model: '', desc: '免費每日額度最高，但繁中扮演與標籤服從度較弱，且部分型號不支援 system_instruction（可能回 400），不建議當主力。' }
    ],
    tip: '不同模型的免費 RPD 額度分開計算，建議主力用 flash-lite 並開啟下方「自動降級」。',
    linkText: '前往 AI Studio 查即時額度 →',
    linkUrl: 'https://aistudio.google.com/'
  },
  openai: {
    title: 'OpenAI GPT・選型攻略',
    items: [
      { tone: 'emerald', heading: '1. 性價比主力：gpt-6-luna', model: 'gpt-6-luna', url: 'https://api.openai.com/v1', desc: '官方指定接替 GPT-4o / GPT-4.1 系列的次世代高性價比主力（輸入 $0.10 / 輸出 $0.50），日常扮演與標籤服從度極穩。' },
      { tone: 'indigo', heading: '2. 旗艦細膩敘事：gpt-6.1-sol', model: 'gpt-6.1-sol', url: 'https://api.openai.com/v1', desc: '複雜群像戲、多線伏筆推進與角色個性一致性最強，適合重視文筆深度與邏輯的長劇本。' },
      { tone: 'slate', heading: '3. 進階旗艦備選：gpt-6.2-sol', model: 'gpt-6.2-sol', url: 'https://api.openai.com/v1', desc: '最新高階規劃與長上下文模型，適合大型多幕推理與高密度世界觀推演。' }
    ],
    tip: '點上方「套用」會切換至 OpenAI 官方端點並切到 OpenAI 專屬金鑰，不會把別家 Key 帶過來。',
    linkText: '前往 OpenAI Platform →',
    linkUrl: 'https://platform.openai.com/'
  },
  deepseek: {
    title: 'DeepSeek・選型攻略',
    items: [
      { tone: 'sky', heading: '1. 主力敘事：deepseek-flash', model: 'deepseek-flash', url: 'https://api.deepseek.com/v1', desc: '高速高吞吐且保留極佳中文小說文筆，價格極低，擅長古風武俠、都市情感與懸疑渲染。' },
      { tone: 'indigo', heading: '2. 深度推理：deepseek-reasoner', model: 'deepseek-reasoner', url: 'https://api.deepseek.com/v1', desc: '支援思考鏈 reasoning_content，適合高難度本格推理與嚴謹伏筆佈局（首字稍慢）。' }
    ],
    tip: '使用 DeepSeek 請貼上 DeepSeek Platform 申請的專屬 API Key（依 Base URL 獨立儲存）。',
    linkText: '前往 DeepSeek Platform →',
    linkUrl: 'https://platform.deepseek.com/'
  },
  openrouter: {
    title: 'OpenRouter・選型攻略',
    items: [
      { tone: 'emerald', heading: '1. 百萬上下文免費快：meta/muse-ember-1.1:free', model: 'meta/muse-ember-1.1:free', url: 'https://openrouter.ai/api/v1', desc: 'Meta 新一代 1M 上下文高速推理模型（~220–334 tok/s），OpenRouter 限時免費；免費期結束後可切換標準版 meta/muse-ember-1.1（$0.07/$0.35 per M）。' },
      { tone: 'violet', heading: '2. 扮演王牌：anthropic/claude-sonnet-5.5', model: 'anthropic/claude-sonnet-5.5', url: 'https://openrouter.ai/api/v1', desc: '透過 OpenRouter 統一帳單呼叫 Claude Sonnet 5.5，角色心理張力與文筆表現極佳。' },
      { tone: 'sky', heading: '3. 高 CP 敘事：deepseek/deepseek-v4.1-flash', model: 'deepseek/deepseek-v4.1-flash', url: 'https://openrouter.ai/api/v1', desc: '高速度與高性價比的中文小說敘事模型，長對話表現流暢。' },
      { tone: 'slate', heading: '4. 開源旗艦：openai/gpt-oss-120b', model: 'openai/gpt-oss-120b', url: 'https://openrouter.ai/api/v1', desc: 'OpenAI 開源權重旗艦推理模型，格式穩定且價格親民。' }
    ],
    tip: 'OpenRouter 金鑰與其他相容站點完全分開儲存，可自由填入站上任意 model slug。',
    linkText: '前往 OpenRouter 模型列表 →',
    linkUrl: 'https://openrouter.ai/models'
  },
  meta: {
    title: 'Meta 官方 Model API・選型攻略',
    items: [
      { tone: 'sky', heading: '1. 百萬上下文極省主力：muse-ember-1.1', model: 'muse-ember-1.1', url: 'https://api.meta.ai/v1', desc: 'Meta 官方直連（1M 上下文、限時免費，之後 $0.07/$0.35 per M），金鑰與 OpenRouter 各自獨立儲存。' },
      { tone: 'indigo', heading: '2. 進階推理：muse-spark-1.3', model: 'muse-spark-1.3', url: 'https://api.meta.ai/v1', desc: '適合複雜邏輯推演與長篇世界觀維護。' }
    ],
    tip: 'Meta 官方金鑰只綁定 https://api.meta.ai/v1，不會與 OpenRouter 混用。若瀏覽器直連遇 CORS 阻擋，可改切「OR Ember 1.1 (免費)」透過 OpenRouter 呼叫同模型。',
    linkText: '前往 Meta Model API 文件 →',
    linkUrl: 'https://github.com/meta-models/meta-model-cookbook'
  },
  groq: {
    title: 'Groq・高 CP 免費極速選型攻略',
    items: [
      { tone: 'amber', heading: '1. 免費 CP 主力：openai/gpt-oss-120b', model: 'openai/gpt-oss-120b', url: 'https://api.groq.com/openai/v1', desc: '120B MoE 推理模型（~500 tokens/s），繁中指令與 XML 標籤服從度極穩，日常推劇首選。' },
      { tone: 'emerald', heading: '2. 繁中敘事首選：qwen/qwen3.8-27b', model: 'qwen/qwen3.8-27b', url: 'https://api.groq.com/openai/v1', desc: '新一代 Qwen 3.8 推理模型，中文文筆細膩、角色張力佳，且與 GPT-OSS 分開計算免費額度，最適合當主力或第一備援。' },
      { tone: 'slate', heading: '3. 極速推理備援：openai/gpt-oss-20b', model: 'openai/gpt-oss-20b', url: 'https://api.groq.com/openai/v1', desc: '20B 推理模型（~1,000 tokens/s）獨立免費配額，主力 429/503 時無縫接手。' }
    ],
    tip: '貼上同一把 gsk_ 開頭的 Groq Key 後，可按「查詢可用模型」自動偵測帳號可用高能力模型；開啟下方「自動備援切換」後遇 429/503 會自動切換（自動排除 8B 與舊版 Llama 3 等低階模型）。',
    linkText: '前往 Groq Console →',
    linkUrl: 'https://console.groq.com/'
  },
  claude: {
    title: 'Anthropic Claude・選型攻略',
    items: [
      { tone: 'orange', heading: '1. 角色扮演首選：claude-sonnet-5-5', model: 'claude-sonnet-5-5', desc: '新一代扮演主力，細膩心理描寫、人物張力、對話節奏與潛台詞表現最強且回應更快。' },
      { tone: 'emerald', heading: '2. 輕快省費：claude-haiku-5-5', model: 'claude-haiku-5-5', desc: '回應最快、成本最低，適合日常推進劇情或頻繁互動的支線場景。' },
      { tone: 'indigo', heading: '3. 頂級長線推理：claude-opus-5-5', model: 'claude-opus-5-5', desc: '複雜群像戲、多重伏筆回收與高潮大場面最強，但費用最高。' }
    ],
    tip: 'Claude 5.5 已停用自訂 temperature 參數（系統已自動省略並停用滑桿），並已自動附帶瀏覽器直連 CORS 標頭。',
    linkText: '前往 Anthropic Console →',
    linkUrl: 'https://console.anthropic.com/'
  },
  xai: {
    title: 'xAI Grok・選型攻略',
    items: [
      { tone: 'sky', heading: '1. 日常與長線首選：grok-4.3', model: 'grok-4.3', desc: '百萬上下文、反應快、語氣生動且指令遵循穩定，適合各類型文字劇本扮演。' },
      { tone: 'violet', heading: '2. 旗艦深度推理：grok-4.7', model: 'grok-4.7', desc: '最強世界觀推演與複雜多方博弈能力，適合硬核懸疑、科幻或策略劇本。' }
    ],
    tip: '已內建 xAI 原生端點 https://api.x.ai/v1，只需貼上 xai- 開頭的 API Key 即可串流推演。',
    linkText: '前往 xAI Console →',
    linkUrl: 'https://console.x.ai/'
  }
};

const GUIDE_CARD_STYLES = {
  emerald: { box: 'bg-emerald-50/70 dark:bg-emerald-500/10 border-emerald-200/80 dark:border-emerald-500/30', title: 'text-emerald-700 dark:text-emerald-300', btn: 'bg-emerald-600 hover:bg-emerald-500 text-white' },
  indigo: { box: 'bg-indigo-50/70 dark:bg-indigo-500/10 border-indigo-200/80 dark:border-indigo-500/30', title: 'text-indigo-700 dark:text-indigo-300', btn: 'bg-indigo-600 hover:bg-indigo-500 text-white' },
  sky: { box: 'bg-sky-50/70 dark:bg-sky-500/10 border-sky-200/80 dark:border-sky-500/30', title: 'text-sky-700 dark:text-sky-300', btn: 'bg-sky-600 hover:bg-sky-500 text-white' },
  amber: { box: 'bg-amber-50/70 dark:bg-amber-500/10 border-amber-200/80 dark:border-amber-500/30', title: 'text-amber-700 dark:text-amber-300', btn: 'bg-amber-600 hover:bg-amber-500 text-white' },
  orange: { box: 'bg-orange-50/70 dark:bg-orange-500/10 border-orange-200/80 dark:border-orange-500/30', title: 'text-orange-700 dark:text-orange-300', btn: 'bg-orange-600 hover:bg-orange-500 text-white' },
  violet: { box: 'bg-violet-50/70 dark:bg-violet-500/10 border-violet-200/80 dark:border-violet-500/30', title: 'text-violet-700 dark:text-violet-300', btn: 'bg-violet-600 hover:bg-violet-500 text-white' },
  slate: { box: 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700/80', title: 'text-slate-700 dark:text-slate-200', btn: 'bg-slate-600 hover:bg-slate-500 text-white' }
};

function resolveGuideKey(provider) {
  if (provider === 'openai') {
    const url = ($('inputApiBaseUrl')?.value || '').toLowerCase();
    if (url.includes('deepseek.com')) return 'deepseek';
    if (url.includes('api.meta.ai')) return 'meta';
    if (url.includes('openrouter.ai')) return 'openrouter';
    if (url.includes('groq.com')) return 'groq';
    return 'openai';
  }
  return MODEL_GUIDES[provider] ? provider : 'gemini';
}

function renderModelGuideContent(provider) {
  const guide = MODEL_GUIDES[resolveGuideKey(provider)] || MODEL_GUIDES.gemini;
  const titleEl = $('modelGuideTitle');
  const bodyEl = $('modelGuideBody');
  const footerEl = $('modelGuideFooter');
  if (!titleEl || !bodyEl || !footerEl) return;

  titleEl.textContent = guide.title;
  bodyEl.innerHTML = guide.items.map(item => {
    const st = GUIDE_CARD_STYLES[item.tone] || GUIDE_CARD_STYLES.slate;
    const applyBtn = item.model
      ? `<button type="button" data-pick-model="${escapeHtml(item.model)}"${item.url ? ` data-pick-url="${escapeHtml(item.url)}"` : ''} class="shrink-0 px-2 py-0.5 rounded-md text-[11px] font-medium ${st.btn} transition">套用</button>`
      : '';
    return `
      <div class="p-2.5 rounded-xl border ${st.box}">
        <div class="flex items-center justify-between gap-2 mb-1">
          <span class="font-semibold ${st.title}">${escapeHtml(item.heading)}</span>
          ${applyBtn}
        </div>
        <p class="text-[11px] text-slate-600 dark:text-slate-300">${escapeHtml(item.desc)}</p>
      </div>
    `;
  }).join('');

  footerEl.innerHTML = `
    <p>${escapeHtml(guide.tip)}</p>
    <a href="${escapeHtml(guide.linkUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline font-medium w-fit">
      <span>${escapeHtml(guide.linkText)}</span>
    </a>
  `;
}

export function refreshGuidePopoverIfOpen(provider = 'mock') {
  const pop = $('modelGuidePopover');
  if (pop && !pop.classList.contains('hidden')) {
    renderModelGuideContent(provider);
    positionModelGuidePopover();
  }
}

export function openModelGuidePopover(pin = false, provider = 'mock') {
  const btn = $('btnModelGuideTip');
  const pop = $('modelGuidePopover');
  if (!btn || !pop) return;
  if (modelGuideHideTimer) { clearTimeout(modelGuideHideTimer); modelGuideHideTimer = null; }
  if (pin) modelGuidePinned = true;
  renderModelGuideContent(provider);
  pop.classList.remove('hidden');
  btn.setAttribute('aria-expanded', 'true');
  positionModelGuidePopover();
}

export function closeModelGuidePopover() {
  const btn = $('btnModelGuideTip');
  const pop = $('modelGuidePopover');
  if (modelGuideHideTimer) { clearTimeout(modelGuideHideTimer); modelGuideHideTimer = null; }
  modelGuidePinned = false;
  pop?.classList.add('hidden');
  btn?.setAttribute('aria-expanded', 'false');
}

export function scheduleCloseModelGuidePopover() {
  if (modelGuideHideTimer) clearTimeout(modelGuideHideTimer);
  modelGuideHideTimer = setTimeout(() => { if (!modelGuidePinned) closeModelGuidePopover(); }, 180);
}

export function isModelGuidePinned() { return modelGuidePinned; }

export function clearModelGuideHideTimer() {
  if (modelGuideHideTimer) { clearTimeout(modelGuideHideTimer); modelGuideHideTimer = null; }
}
