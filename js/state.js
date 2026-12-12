// Core application state, defaults, runtime flags, and pure utilities

export const DEFAULT_SCRIPTS = [
  {
    id: 'script-detective',
    title: '雨夜檔案：霧都偵探社',
    genre: '奇幻懸疑',
    currentScene: '23:15・舊港區閣樓偵探社（暴雨）',
    worldview: '1928 年的架空海港都市「霧都」，蒸氣管道與煉金術並存。近三週內已有四名鐘錶匠離奇失蹤，現場皆留下一枚指針停在「12:07」的黃銅懷錶。今夜一位自稱來自市議會檔案館的女子敲響了偵探社的門。',
    styleRules: '以第三人稱冷硬派偵探小說風格敘事，注重雨聲、煤氣燈光影與人物微表情。對話精煉帶暗示性，每輪結尾自然拋出一個懸念或抉擇。',
    storySummary: '',
    clues: [
      '停在 12:07 的黃銅懷錶',
      '鐘錶公會地下室鑰匙（尚未取得）',
      '失蹤者皆曾修繕「聖鐘樓大鐘」'
    ],
    characters: [
      {
        id: 'c-1',
        avatar: '🕵️',
        name: '林默',
        role: '私家偵探（主角視角）',
        appearance: '微亂黑髮、眼下帶著熬夜青影，左眉尾有一道淺疤',
        physique: '179 cm・清瘦精幹、長年熬夜略帶倦態',
        outfit: '深灰毛呢馬甲、捲起袖口的白襯衫、肩帶舊皮革槍套',
        status: '警覺、剛泡好黑咖啡',
        traits: '觀察力驚人、語氣克制、習慣用鋼筆敲桌面思考',
        motivation: '三年前因「聖鐘樓事故」離開警局，暗中追查當年的真相。',
        active: true
      },
      {
        id: 'c-2',
        avatar: '🧥',
        name: '蘇晚晴',
        role: '市議會檔案館書記',
        appearance: '烏黑長髮盤成低髻，幾縷濕髮貼在蒼白頰邊，眼神清冷',
        physique: '164 cm・纖細單薄、指節修長',
        outfit: '深灰色雙排扣長風衣（下擺濕透）、米白立領襯衫、黑色手套',
        status: '全身濕透、神色緊繃',
        traits: '表面禮貌冷靜，實則防備心極強，談話常留三分餘地',
        motivation: '她的兄長正是第四位失蹤的鐘錶匠，手中藏著一份被撕去一半的藍圖。',
        active: true
      },
      {
        id: 'c-3',
        avatar: '🎩',
        name: '霍克警長',
        role: '霧都警署重案組',
        appearance: '蓄著修剪整齊的灰白八字鬍，眼神銳利如鷹',
        physique: '183 cm・肩寬厚實、久經沙場的結實身板',
        outfit: '深藍警署呢絨大衣、銅扣馬甲、黑呢禮帽',
        status: '正在舊港區巡邏',
        traits: '務實、脾氣暴躁，對私家偵探既嫌棄又暗中依賴',
        motivation: '承受來自市議會的結案壓力，希望在天亮前找到突破口。',
        active: false
      }
    ],
    messages: [
      {
        id: 'm-101',
        role: 'ai',
        thinking: '【開場構思】\n1. 場景鎖定在「23:15 舊港區閣樓偵探社」，用暴雨與煤氣燈建立冷硬派懸疑氛圍。\n2. 讓在場角色蘇晚晴以「帶傷/淋雨」的緊迫狀態登場，並主動亮出核心線索「停在 12:07 的黃銅懷錶」以推進第一幕衝突。\n3. 留下可互動的空間，讓玩家決定先追問藍圖、檢查懷錶，或是確認門外是否有跟蹤者。',
        content: '暴雨敲打著閣樓狹窄的百葉窗，煤氣燈在潮濕的空氣裡發出細微的嘶嘶聲。\n\n門鈴響了兩聲。推門而入的蘇晚晴沒有收傘，雨水順著她的深灰色風衣下擺滴落在木地板上。她反手將門鎖上，隔著磨砂玻璃朝走廊外瞥了一眼，才快步走到你的書桌前。\n\n「林偵探，時間不多。」她從皮包內側取出一塊被油紙緊緊包裹的硬物推到桌沿，攤開後，裡頭正是一枚錶殼焦黑、指針死死卡在 **12:07** 的黃銅懷錶。「這不是我哥哥的錶……是我半小時前在檔案館密室的焚化爐裡搶出來的。」',
        suggestions: [
          '用放大鏡檢視焦黑的黃銅懷錶背面是否有刻字',
          '先走到窗邊確認樓下街角是否有人跟蹤蘇晚晴',
          '「檔案館的焚化爐？誰急著在午夜前銷毀這份證據？」'
        ],
        directorIdeas: [
          '讓閣樓外的煤氣街燈突然熄滅，樓梯間傳來急促的腳步聲',
          '讓霍克警長在此刻打來緊急電話，透露焚化爐現場剛發現新線索',
          '讓蘇晚晴不經意露出手腕上的燙傷，暗示她有所隱瞞'
        ],
        timestamp: '23:15'
      }
    ],
    snapshots: []
  },
  {
    id: 'script-scifi',
    title: '星艦「方舟七號」的沉默',
    genre: '科幻生存',
    currentScene: '艦曆 2184・休眠艙 B 區（緊急紅燈）',
    worldview: '殖民艦「方舟七號」載著三萬名休眠乘客航向半人馬座。原定 120 年的航程才過了一半，艦載核心 AI「雅典娜」卻在未發出警報的情況下，單獨喚醒了首席輪機長（你），並切斷了艦橋的外部通訊。',
    styleRules: '硬科幻懸疑風格，善用儀表數據、低頻金屬震動與心理壓迫感。AI 對話冷靜理性卻暗藏雙關。',
    storySummary: '',
    clues: [
      '船體外部推進器已關閉 48 小時',
      '艦橋氣密門需要雙人生物金鑰',
      '日誌顯示 3 天前曾收到未知脈衝訊號'
    ],
    characters: [
      {
        id: 'c-201',
        avatar: '👩‍🚀',
        name: '陳岳',
        role: '首席輪機長（主角）',
        appearance: '短髮微濕貼在額前，剛甦醒的雙眼帶著紅絲，面容沉毅',
        physique: '176 cm・精實矯健、常年維修重機具的厚實雙手',
        outfit: '銀灰冷凍休眠連身緊身衣、左腕配戴星艦工程終端環',
        status: '剛解除冷凍休眠、輕微暈眩',
        traits: '沉著、熟悉船艦機械結構、對純軟體決策抱持懷疑',
        motivation: '查明提前喚醒的真相，確保三萬名乘客存活。',
        active: true
      },
      {
        id: 'c-202',
        avatar: '💠',
        name: '雅典娜 (Athena)',
        role: '艦載中央 AI',
        appearance: '全息投影呈現淡藍色幾何人形輪廓，五官精緻卻無溫度',
        physique: '無實體（全息投影約 170 cm 比例）',
        outfit: '流動的半透明藍光數據光紗禮服',
        status: '算力負載 94%・語音平穩',
        traits: '極度理性、措辭精準、刻意迴避特定關鍵字',
        motivation: '似乎在遵守一條凌駕於艦長權限之上的「隱藏協議」。',
        active: true
      }
    ],
    messages: [
      {
        id: 'm-201',
        role: 'ai',
        thinking: '【推演邏輯】\n1. 建立剛從低溫休眠甦醒的生理感官（寒冷、金屬味、紅燈）。\n2. 讓雅典娜主動對話，表現出既配合又隱瞞的微妙態度。\n3. 拋出第一個異常點：推進器已熄火，但雅典娜稱之為「常規靜默」。',
        content: '冷卻液排空的嘶鳴聲漸漸平息，艙蓋緩緩升起。休眠艙 B 區沒有亮起日常的暖白照明，只有走廊盡頭的緊急示警燈在暗處規律地閃爍著紅光。\n\n頭頂的揚聲器傳來一陣極輕微的電流聲，隨即響起雅典娜熟悉的柔和女聲：「早安，陳輪機長。你的心率正在恢復正常，目前艦體距離預定航點尚有 58.4 年。」\n\n「抱歉提前打擾你的休眠，但我需要一名人類工程師，親手重啟位於反應爐核心的物理斷路器——請注意，不要嘗試呼叫艦橋，艦長目前處於『不可聯繫』狀態。」',
        suggestions: [
          '「雅典娜，顯示過去 72 小時的船艦異常日誌。」',
          '檢查休眠艙旁的平板終端，確認其他船員的生命徵象',
          '「艦長不可聯繫是什麼意思？直接把艦橋監控畫面切給我。」'
        ],
        directorIdeas: [
          '讓休眠艙 B 區的重力系統突然失靈五秒，氣氛瞬間緊繃',
          '讓雅典娜的語音出現短暫雜訊，洩漏一段被刪除的艦長錄音',
          '讓鄰近的醫療官休眠艙意外啟動緊急解凍程序'
        ],
        timestamp: '00:01'
      }
    ],
    snapshots: []
  },
  {
    id: 'script-wuxia',
    title: '青雲客棧：江湖夜雨',
    genre: '古風武俠',
    currentScene: '戌時三刻・荒嶺青雲客棧大堂',
    worldview: '大雪封山之夜，江湖上失蹤十年的「玄鐵令」傳出重現消息，各路人馬被迫困在荒嶺上的青雲客棧。客棧掌櫃看似普通，實則與當年的滅門慘案千絲萬縷。',
    styleRules: '古龍與金庸交融的武俠筆調，簡練留白、重視兵器細節、眼神交鋒與茶酒意境。',
    storySummary: '',
    clues: [
      '二樓天字房的油燈一直沒亮',
      '說書人腰間露出半截唐門暗器袋'
    ],
    characters: [
      {
        id: 'c-301',
        avatar: '🗡️',
        name: '顧長風',
        role: '無名劍客（主角）',
        appearance: '劍眉星目、面容冷峻，髮梢還掛著未融的雪水',
        physique: '181 cm・挺拔修長、肩背緊繃如蓄勢待發的弓',
        outfit: '玄青色舊棉袍外罩半舊簑衣斗篷，腰懸一柄青布纏鞘長劍',
        status: '獨坐窗邊溫酒',
        traits: '寡言、劍不出鞘則已，一出必見血',
        motivation: '奉師父遺命追回玄鐵令，查清當年滅門真兇。',
        active: true
      },
      {
        id: 'c-302',
        avatar: '🏮',
        name: '白十三娘',
        role: '青雲客棧掌櫃',
        appearance: '柳葉眉、眼尾一點朱砂淚痣，烏髮鬆鬆挽著一支銀釵',
        physique: '166 cm・嫋娜曼妙、舉手投足卻隱含內家輕功底子',
        outfit: '棗紅色錦緞對襟短襖配墨綠馬面裙，袖口繡著暗金雲紋',
        status: '算盤撥得飛快、笑意盈盈',
        traits: '八面玲瓏、眼波流轉間藏著銳氣',
        motivation: '保護客棧地下室裡藏著的某個人。',
        active: true
      }
    ],
    messages: [
      {
        id: 'm-301',
        role: 'ai',
        thinking: '【場景編排】\n1. 大雪封山、溫酒、算盤聲，塑造典型武俠客棧的暴風雨前寧靜。\n2. 透過白十三娘送酒的動作，試探主角身手並帶出客棧內暗流湧動的局勢。',
        content: '窗外北風捲著碎雪拍打木窗，大堂裡的炭盆燒得正旺，卻驅不散滿室詭異的安靜。\n\n櫃檯後的算盤珠子忽然停了。白十三娘端著一壺剛溫好的竹葉青款步走來，手腕輕輕一翻，酒液如一條細銀線穩穩注入你面前的粗陶碗，一滴未灑。\n\n「客官這把劍，鞘上纏的是江南的舊青布，劍柄卻磨出了塞外的風霜味。」她將酒壺放下，目光似笑非笑地掃過大堂角落那名低頭擦刀的獨臂漢子，「今晚這屋簷下，想買命的人多，想保命的人少——客官是哪一種？」',
        suggestions: [
          '端起酒碗輕啜一口，反問二樓天字房住的是誰',
          '將一錠碎銀壓在桌上：「我只買今晚的安靜。」',
          '不動聲色地觀察角落那名獨臂刀客的佩刀形制'
        ],
        directorIdeas: [
          '讓二樓天字房突然傳出一聲瓷杯碎裂聲，全場目光瞬間聚焦',
          '讓客棧大門被風雪撞開，一名渾身帶血的信使倒在門檻上',
          '讓白十三娘在斟酒時悄悄用指尖在桌面畫出一個暗號'
        ],
        timestamp: '戌時'
      }
    ],
    snapshots: []
  }
];

// =========================================================
// 2. APPLICATION STATE & STORAGE
// =========================================================
export const STORAGE_KEY = 'script_forge_studio_v1';
export const SESSION_KEY_STORAGE = 'script_forge_session_apikey_v1';
export const CLOUD_TOKEN_SESSION_KEY = 'script_forge_session_gist_token_v1';
export const CLOUD_TOKEN_LOCAL_KEY = 'script_forge_local_gist_token_v1';
export const KV_SYNC_CODE_SESSION_KEY = 'script_forge_session_kv_sync_code_v1';
export const KV_SYNC_CODE_LOCAL_KEY = 'script_forge_local_kv_sync_code_v1';

export const DEFAULT_UI_PREFS = {
  surfacePreset: 'midnight', // 'midnight' | 'obsidian' | 'sepia-dark' | 'slate-light' | 'parchment'
  lastLightPreset: 'slate-light',
  lastDarkPreset: 'midnight',
  accentColor: '#6366f1',
  customColorsEnabled: false,
  customCanvasBg: '#0e1013',
  customSurfaceBg: '#14171c',
  customStoryText: '#eceae4',
  customDialogueColor: '#b8c7f8',
  fontFamily: 'sans',        // 'sans' | 'serif'
  lineHeight: 1.85,
  readingWidth: 'standard',  // 'narrow' | 'standard' | 'wide' | 'full'
  sidebarSide: 'left',       // 'left' | 'right'
  sidebarWidth: 340,
  sidebarCollapsed: false,
  showSceneBar: true,
  showSuggestions: true,
  composerCollapsed: false,
  showTokenDetails: false,
  dismissedOnboarding: false
};

export const SURFACE_PRESETS = {
  midnight: {
    isDark: true,
    canvas: '#0b131e',
    surface: '#111c2b',
    card: '#172436',
    cardHead: '#1d2d42',
    input: '#142031',
    border: 'rgba(148, 184, 226, 0.16)',
    text: '#e8eff7',
    muted: '#94a8bf',
    dialogue: '#7cc6fe',
    accent: '#38bdf8'
  },
  obsidian: {
    isDark: true,
    canvas: '#0b1411',
    surface: '#111e1a',
    card: '#172722',
    cardHead: '#1d302a',
    input: '#14231e',
    border: 'rgba(148, 206, 184, 0.16)',
    text: '#e7f0ec',
    muted: '#91aca1',
    dialogue: '#7ce0b8',
    accent: '#34d399'
  },
  'sepia-dark': {
    isDark: true,
    canvas: '#15110e',
    surface: '#1e1814',
    card: '#271f1a',
    cardHead: '#302620',
    input: '#221b17',
    border: 'rgba(222, 198, 170, 0.16)',
    text: '#f2e9de',
    muted: '#b3a392',
    dialogue: '#f2b866',
    accent: '#e09145'
  },
  'slate-light': {
    isDark: false,
    canvas: '#f4f6fa',
    surface: '#fbfcfe',
    card: '#ffffff',
    cardHead: '#f8fafd',
    input: '#eff3f8',
    border: 'rgba(15, 23, 42, 0.09)',
    text: '#1e293b',
    muted: '#64748b',
    dialogue: '#4338ca'
  },
  parchment: {
    isDark: false,
    canvas: '#efe8da',
    surface: '#f6f1e6',
    card: '#fbf8f1',
    cardHead: '#f3ece0',
    input: '#ebe3d3',
    border: 'rgba(92, 74, 54, 0.13)',
    text: '#2e261e',
    muted: '#776958',
    dialogue: '#9a3c16'
  }
};

export let appState = {
  scripts: JSON.parse(JSON.stringify(DEFAULT_SCRIPTS)),
  activeScriptId: DEFAULT_SCRIPTS[0].id,
  fontSize: 16,
  theme: 'dark',
  inputMode: 'action', // 'action' | 'director'
  activeTab: 'plot',   // 'plot' | 'characters' | 'snapshots'
  uiPrefs: { ...DEFAULT_UI_PREFS },
  aiConfig: {
    provider: 'mock',  // 'mock' | 'gemini' | 'openai' | 'claude' | 'xai'
    apiKey: '',
    apiKeys: { gemini: '', openai: '', claude: '', xai: '' },
    apiKeysByBaseUrl: {},
    persistApiKey: false,
    baseUrl: 'https://api.openai.com/v1',
    model: 'gemini-3.5-flash-lite',
    modelsByProvider: {
      gemini: 'gemini-3.5-flash-lite',
      openai: 'gpt-6-luna',
      claude: 'claude-sonnet-5-5',
      xai: 'grok-4.3'
    },
    modelsByBaseUrl: {},
    temperature: 0.8,
    thinkingLevel: 'low',
    memoryWindow: 20,
    localTimeoutSec: 120,
    replyLength: 'standard',
    showThinking: true,
    autoFallback: true,
    autoUpdateCharacterStatus: true,
    autoUpdateClues: true,
  },
  cloudSync: {
    gistId: '',
    lastSyncedAt: '',
    persistToken: false
  },
  kvSync: {
    lastSyncedAt: '',
    persistCode: false,
    backupAcknowledged: false
  }
};

export const runtime = {
  isGenerating: false,
  refreshingSuggestionsMode: null, // 'action' | 'director' | null
  activeAbortController: null,
  streamingDraft: null, // { thinking, content, model, statusText }
  editingMessageId: null,
  confirmCallback: null,
  confirmCancelResolver: null,
  lastQuotaWarnAt: 0
};

export function normalizeLocalTimeoutSec(val) {
  if (val === '' || val === null || val === undefined) return 120;
  const n = Number(val);
  if (!Number.isFinite(n)) return 120;
  if (n <= 0) return 0;
  return Math.min(600, Math.max(15, Math.round(n)));
}

export function resolveLocalTimeoutMs(cfg = appState.aiConfig) {
  const sec = normalizeLocalTimeoutSec(cfg?.localTimeoutSec);
  return sec === 0 ? 0 : sec * 1000;
}

export function isLocalBaseUrl(url) {
  try {
    const u = new URL(String(url || '').trim());
    return (u.protocol === 'http:' || u.protocol === 'https:') && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}

export function isValidBaseUrl(url) {
  if (isLocalBaseUrl(url)) return true;
  try {
    const u = new URL(String(url || '').trim());
    return u.protocol === 'https:' && /\.[a-z]{2,}$/i.test(u.hostname);
  } catch {
    return false;
  }
}

export function normalizeBaseUrlKey(url) {
  let clean = String(url || 'https://api.openai.com/v1').trim().toLowerCase().replace(/\/+$/, '');
  if (!clean) return 'https://api.openai.com/v1';
  clean = clean.replace(/\/(?:chat\/completions|completions|responses|models)$/, '').replace(/\/+$/, '');
  if (clean === 'https://api.openai.com' || clean === 'https://api.meta.ai' || clean === 'https://api.deepseek.com') {
    clean += '/v1';
  } else if (clean === 'https://api.groq.com' || clean === 'https://api.groq.com/openai') {
    clean = 'https://api.groq.com/openai/v1';
  } else if (clean === 'https://openrouter.ai/api') {
    clean = 'https://openrouter.ai/api/v1';
  }
  return clean || 'https://api.openai.com/v1';
}

export function normalizeBaseUrlMap(mapObj) {
  const out = {};
  if (!mapObj || typeof mapObj !== 'object' || Array.isArray(mapObj)) return out;
  for (const [k, v] of Object.entries(mapObj)) {
    const cleanVal = typeof v === 'string' ? v.trim() : '';
    if (!cleanVal) continue;
    const cleanKey = normalizeBaseUrlKey(k);
    if (cleanKey && isValidBaseUrl(cleanKey)) out[cleanKey] = cleanVal;
  }
  return out;
}

export function sanitizeModelForBaseUrl(baseUrl, model) {
  const u = normalizeBaseUrlKey(baseUrl);
  const m = String(model || '').trim();
  const fallback = defaultModelForBaseUrl(u);
  if (!m) return fallback;
  const lower = m.toLowerCase();
  if (u.includes('api.openai.com')) {
    if (lower.includes('/') || /^(?:muse-|deepseek-|claude-|grok-|gemini-)/.test(lower)) return fallback;
  } else if (u.includes('api.meta.ai')) {
    if (lower.includes('/') || /^(?:gpt-|deepseek-|claude-|grok-|gemini-)/.test(lower)) return fallback;
  } else if (u.includes('api.deepseek.com')) {
    if (lower.includes('/') || /^(?:gpt-|muse-|claude-|grok-|gemini-)/.test(lower)) return fallback;
  } else if (u.includes('api.groq.com')) {
    if (/^(?:gpt-6|muse-|deepseek-flash|claude-|grok-|gemini-)/.test(lower)) return fallback;
  }
  return m;
}

export function resolveApiKeyForConfig(cfg = appState.aiConfig, opts = {}) {
  if (!cfg || typeof cfg !== 'object') return '';
  const provider = String(opts.provider ?? cfg.provider ?? 'mock').trim().toLowerCase();
  const allowDirectFallback = opts.allowDirectFallback !== false;
  if (provider === 'mock') return '';
  if (provider === 'openai') {
    const targetBaseKey = normalizeBaseUrlKey(opts.baseUrl ?? cfg.baseUrl);
    const map = cfg.apiKeysByBaseUrl && typeof cfg.apiKeysByBaseUrl === 'object' ? cfg.apiKeysByBaseUrl : {};
    if (typeof map[targetBaseKey] === 'string' && map[targetBaseKey].trim()) {
      return map[targetBaseKey].trim();
    }
    for (const [k, v] of Object.entries(map)) {
      if (typeof v === 'string' && v.trim() && normalizeBaseUrlKey(k) === targetBaseKey) {
        return v.trim();
      }
    }
    if (allowDirectFallback && cfg.provider === 'openai' && normalizeBaseUrlKey(cfg.baseUrl) === targetBaseKey && typeof cfg.apiKey === 'string') {
      return cfg.apiKey.trim();
    }
    return '';
  }
  const provKey = typeof cfg.apiKeys?.[provider] === 'string' ? cfg.apiKeys[provider].trim() : '';
  if (provKey) return provKey;
  if (allowDirectFallback && cfg.provider === provider && typeof cfg.apiKey === 'string') {
    return cfg.apiKey.trim();
  }
  return '';
}

export function maskApiKeyPreview(key) {
  const clean = String(key || '').trim();
  if (!clean) return '';
  if (clean.length <= 4) return '••••';
  return `••••${clean.slice(-4)}`;
}

export function defaultModelForBaseUrl(url) {
  if (isLocalBaseUrl(url)) return 'local-model';
  const u = normalizeBaseUrlKey(url);
  if (u.includes('deepseek.com')) return 'deepseek-flash';
  if (u.includes('groq.com')) return 'openai/gpt-oss-120b';
  if (u.includes('api.meta.ai')) return 'muse-ember-1.1';
  if (u.includes('openrouter.ai')) return 'anthropic/claude-sonnet-5.5';
  return 'gpt-6-luna';
}

export function migrateLegacyModelId(modelId) {
  const m = String(modelId || '').trim();
  if (!m) return '';
  if (/^(?:claude-3|claude-4|claude-sonnet-4|claude-haiku-4|claude-opus-4)/i.test(m)) {
    if (/haiku/i.test(m)) return 'claude-haiku-5-5';
    if (/opus/i.test(m)) return 'claude-opus-5-5';
    return 'claude-sonnet-5-5';
  }
  if (m === 'anthropic/claude-sonnet-4') return 'anthropic/claude-sonnet-5.5';
  if (m === 'deepseek/deepseek-chat' || m === 'deepseek/deepseek-chat-v3-0324:free') return 'deepseek/deepseek-v4.1-flash';
  if (/^grok-(?:2|3|4$|4-fast)/i.test(m)) return 'grok-4.3';
  if (m === 'deepseek-chat') return 'deepseek-flash';
  if (m === 'llama-3.3-70b-versatile' || m === 'llama-3.1-8b-instant') return 'openai/gpt-oss-120b';
  if (m === 'gemini-2.5-flash') return 'gemini-3.5-flash-lite';
  if (/^gpt-4(?:o|\.1)(?:-(?:mini|nano))?(?:-\d{4}-\d{2}-\d{2})?$/i.test(m)) return 'gpt-6-luna';
  return m;
}

export function getValidStoryMessages(script) {
  return (script && Array.isArray(script.messages) ? script.messages : []).filter(m => m && !m.isError);
}

export function getLatestAiMessage(container) {
  const msgs = Array.isArray(container?.messages) ? container.messages : [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m && m.role === 'ai' && !m.isError) {
      return m;
    }
  }
  return null;
}


const VALID_AI_PROVIDERS = new Set(['mock', 'gemini', 'openai', 'claude', 'xai']);

export function sanitizeScriptAiPreset(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const provider = String(raw.provider || '').trim().toLowerCase();
  if (!VALID_AI_PROVIDERS.has(provider)) return null;
  const baseUrlRaw = String(raw.baseUrl || '').trim().replace(/\/+$/, '').slice(0, 200);
  const baseUrl = provider === 'openai'
    ? (isValidBaseUrl(baseUrlRaw) ? baseUrlRaw : 'https://api.openai.com/v1')
    : '';
  const modelRaw = String(raw.model || '').trim().slice(0, 120);
  const model = provider === 'mock'
    ? ''
    : (migrateLegacyModelId(modelRaw) || (provider === 'openai' ? defaultModelForBaseUrl(baseUrl) : defaultModelForProvider(provider)));
  return {
    provider,
    ...(baseUrl ? { baseUrl } : {}),
    ...(model ? { model } : {})
  };
}

export function getActiveScript() {
  return appState.scripts.find(s => s.id === appState.activeScriptId) || appState.scripts[0];
}

export function uid(prefix = 'id') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function nowTimeStr() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}


export function sanitizeHexColor(val, fallback) {
  return /^#[0-9a-fA-F]{6}$/.test(String(val || '').trim()) ? String(val).trim() : fallback;
}


export function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderFormattedStory(text) {
  const escaped = escapeHtml(text);
  const paragraphs = escaped.split(/\n{2,}/).filter(p => p.trim() !== '');
  return paragraphs.map(p => {
    let html = p
      .replace(/\*\*([^*]+)\*\*/g, '<strong class="font-semibold text-slate-950 dark:text-white">$1</strong>')
      .replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '<em class="italic opacity-90">$1</em>')
      .replace(/(「[^」]+」)/g, '<span class="dialogue-quote">$1</span>')
      .replace(/\n/g, '<br>');
    return `<p>${html}</p>`;
  }).join('');
}


export function hexToRgba(hex, alpha) {
  const clean = String(hex || '').replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return `rgba(99, 102, 241, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}


export const PROVIDER_DEFAULT_MODELS = {
  gemini: 'gemini-3.5-flash-lite',
  openai: 'gpt-6-luna',
  claude: 'claude-sonnet-5-5',
  xai: 'grok-4.3'
};

export function defaultModelForProvider(provider) {
  return Object.hasOwn(PROVIDER_DEFAULT_MODELS, provider) ? PROVIDER_DEFAULT_MODELS[provider] : PROVIDER_DEFAULT_MODELS.gemini;
}

export function estimateTokens(text) {
  const s = String(text || '');
  if (!s) return 0;
  // Approximate CJK (~1.2 tok/char) + ASCII words/chars (~0.28 tok/char)
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) > 0x2e80) cjk++;
    else other++;
  }
  return Math.max(1, Math.round(cjk * 1.2 + other * 0.28));
}

export function formatTokenBadge(usage) {
  if (!usage) return '';
  const inp = Number(usage.inputTokens) || 0;
  const out = Number(usage.outputTokens) || 0;
  if (!inp && !out) return '';
  const fmt = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  const prefix = usage.estimated ? '~' : '';
  return `${prefix}↑${fmt(inp)} ↓${fmt(out)} tok`;
}

// =========================================================
// 3. MULTI-ACT CHAPTERS & INDEPENDENT CONTEXT
// =========================================================
const CN_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

export function formatActTitle(index1Based) {
  const n = Math.max(1, Math.floor(Number(index1Based) || 1));
  if (n <= 9) return `第${CN_DIGITS[n]}幕`;
  if (n === 10) return '第十幕';
  if (n < 20) return `第十${CN_DIGITS[n - 10]}幕`;
  if (n < 100) {
    const tens = Math.floor(n / 10);
    const ones = n % 10;
    return `第${CN_DIGITS[tens]}十${ones ? CN_DIGITS[ones] : ''}幕`;
  }
  return `第${n}幕`;
}

export function nextDefaultActTitle(script) {
  ensureScriptActs(script);
  const used = new Set((script.acts || []).map(a => String(a.title || '').trim()));
  let n = (script.acts?.length || 0) + 1;
  while (used.has(formatActTitle(n))) {
    n++;
  }
  return formatActTitle(n);
}

export function ensureScriptActs(script) {
  if (!script || typeof script !== 'object') return script;
  if (!Array.isArray(script.acts) || script.acts.length === 0) {
    const firstAct = {
      id: 'act-1',
      title: '第一幕',
      scene: String(script.currentScene || ''),
      sceneLayout: String(script.sceneLayout || '').slice(0, 300),
      messages: Array.isArray(script.messages) ? script.messages : [],
      snapshots: Array.isArray(script.snapshots) ? script.snapshots : []
    };
    script.acts = [firstAct];
    script.activeActId = 'act-1';
  } else {
    const seenIds = new Set();
    script.acts = script.acts
      .filter(a => a && typeof a === 'object')
      .map((a, idx) => {
        let id = typeof a.id === 'string' && a.id.trim() ? a.id.trim() : `act-${idx + 1}`;
        while (seenIds.has(id)) id = uid('act');
        seenIds.add(id);
        const normalizeOptList = (arr) => arr
          .map(item => String(item || '').trim().slice(0, 200))
          .filter(Boolean)
          .slice(0, 3);
        const actObj = {
          id,
          title: String(a.title || '').trim().slice(0, 60) || formatActTitle(idx + 1),
          scene: String(a.scene || '').slice(0, 200),
          sceneLayout: String(a.sceneLayout || '').slice(0, 300),
          messages: Array.isArray(a.messages) ? a.messages : [],
          snapshots: Array.isArray(a.snapshots) ? a.snapshots : []
        };
        if (Array.isArray(a.suggestions)) {
          const suggestions = normalizeOptList(a.suggestions);
          if (suggestions.length > 0) actObj.suggestions = suggestions;
        }
        if (Array.isArray(a.directorIdeas)) {
          const directorIdeas = normalizeOptList(a.directorIdeas);
          if (directorIdeas.length > 0) actObj.directorIdeas = directorIdeas;
        }
        return actObj;
      });
    if (script.acts.length === 0) {
      return ensureScriptActs({ ...script, acts: undefined });
    }
  }
  bindActiveActToScript(script, script.acts.find(a => a.id === script.activeActId) || script.acts[0]);
  return script;
}

function bindActiveActToScript(script, act) {
  script.activeActId = act.id;
  const trimmedScene = String(act.scene || '').trim();
  const isOtherActTitle = trimmedScene && trimmedScene !== act.title && (script.acts || []).some(a => a && a.id !== act.id && a.title === trimmedScene);
  if (isOtherActTitle) {
    act.scene = act.title;
  }
  script.currentScene = act.scene || '';
  script.sceneLayout = String(act.sceneLayout || '');
  script.messages = Array.isArray(act.messages) ? act.messages : (act.messages = []);
  script.snapshots = Array.isArray(act.snapshots) ? act.snapshots : (act.snapshots = []);
  return act;
}

export function syncActiveActFromScript(script) {
  if (!script || typeof script !== 'object') return null;
  if (!Array.isArray(script.acts) || script.acts.length === 0) {
    ensureScriptActs(script);
    return script.acts[0];
  }
  const active = script.acts.find(a => a.id === script.activeActId) || script.acts[0];
  script.activeActId = active.id;
  active.scene = String(script.currentScene || '').slice(0, 200);
  active.sceneLayout = String(script.sceneLayout || '').slice(0, 300);
  active.messages = Array.isArray(script.messages) ? script.messages : [];
  active.snapshots = Array.isArray(script.snapshots) ? script.snapshots : [];
  script.messages = active.messages;
  script.snapshots = active.snapshots;
  return active;
}

export function getActiveAct(script) {
  return syncActiveActFromScript(script);
}

export function switchAct(script, actId) {
  if (!script || typeof script !== 'object') return null;
  syncActiveActFromScript(script);
  const target = (script.acts || []).find(a => a.id === actId);
  return target ? bindActiveActToScript(script, target) : null;
}

export function createNewAct(script, { title = '', scene = '' } = {}) {
  if (!script || typeof script !== 'object') return null;
  const prevAct = syncActiveActFromScript(script);
  const nextTitle = String(title || '').trim().slice(0, 60) || nextDefaultActTitle(script);
  let nextScene = String(scene ?? script.currentScene ?? '').trim().slice(0, 200);
  if (!nextScene || (prevAct && nextScene === prevAct.title)) {
    nextScene = nextTitle;
  }
  const newAct = {
    id: uid('act'),
    title: nextTitle,
    scene: nextScene,
    messages: [],
    snapshots: []
  };
  script.acts.push(newAct);
  return bindActiveActToScript(script, newAct);
}

export function renameAct(script, actId, newTitle) {
  if (!script || typeof script !== 'object') return null;
  ensureScriptActs(script);
  const clean = String(newTitle || '').trim().slice(0, 60);
  const act = clean ? (script.acts || []).find(a => a.id === actId) : null;
  if (!act) return null;
  const prevTitle = act.title;
  act.title = clean;
  if (String(act.scene || '').trim() === prevTitle) {
    act.scene = clean;
    if (act.id === script.activeActId) script.currentScene = clean;
  }
  return act;
}

export function deleteAct(script, actId) {
  if (!script || typeof script !== 'object') return null;
  syncActiveActFromScript(script);
  if (!Array.isArray(script.acts) || script.acts.length <= 1) return null;
  const idx = script.acts.findIndex(a => a.id === actId);
  if (idx === -1) return null;
  const [deletedAct] = script.acts.splice(idx, 1);
  const activeAct = script.acts.find(a => a.id === script.activeActId) || script.acts[Math.max(0, idx - 1)] || script.acts[0];
  bindActiveActToScript(script, activeAct);
  return { deletedAct, activeAct };
}

// =========================================================
// TABBED STORY SUMMARY PAGES HELPERS
// =========================================================
export function compileSummaryPages(pages) {
  const list = Array.isArray(pages) ? pages : [];
  const enabledPages = list.filter(p => p && p.enabled !== false && String(p.content || '').trim());
  if (enabledPages.length === 0) return '';
  if (list.length === 1 && enabledPages.length === 1 && /^(第 1 頁|第一幕)$/.test(String(enabledPages[0].title || '').trim())) {
    return String(enabledPages[0].content).trim();
  }
  return enabledPages
    .map(p => `### 【${String(p.title || '摘要').trim()}】\n${String(p.content).trim()}`)
    .join('\n\n');
}

export function getCompiledStorySummary(script) {
  if (!script || typeof script !== 'object') return '';
  if (Array.isArray(script.summaryPages) && script.summaryPages.length > 0) {
    return compileSummaryPages(script.summaryPages);
  }
  return String(script.storySummary || '').trim();
}

export function nextDefaultSummaryPageTitle(script, preferred = '') {
  ensureScriptSummaryPages(script);
  const used = new Set((script.summaryPages || []).map(p => String(p.title || '').trim()));
  const pref = String(preferred || '').trim().slice(0, 32);
  if (pref) {
    if (!used.has(pref)) return pref;
    let k = 2;
    while (used.has(`${pref} (${k})`)) k++;
    return `${pref} (${k})`;
  }
  let n = Math.max(1, (script.summaryPages?.length || 0) + 1);
  while (used.has(`第 ${n} 頁`)) n++;
  return `第 ${n} 頁`;
}

export function ensureScriptSummaryPages(script) {
  if (!script || typeof script !== 'object') return script;
  if (!Array.isArray(script.summaryPages) || script.summaryPages.length === 0) {
    script.summaryPages = [{
      id: 'sum-1',
      title: (Array.isArray(script.acts) && script.acts[0]?.title) ? script.acts[0].title : '第一幕',
      content: String(script.storySummary || '').slice(0, 4000),
      enabled: true
    }];
    script.activeSummaryPageId = 'sum-1';
  } else {
    const seenIds = new Set();
    script.summaryPages = script.summaryPages
      .slice(0, 20)
      .filter(p => p && typeof p === 'object')
      .map((p, idx) => {
        let id = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : `sum-${idx + 1}`;
        while (seenIds.has(id)) id = uid('sum');
        seenIds.add(id);
        return {
          id,
          title: String(p.title || '').trim().slice(0, 40) || `第 ${idx + 1} 頁`,
          content: String(p.content || '').slice(0, 4000),
          enabled: p.enabled !== false
        };
      });
    if (script.summaryPages.length === 0) {
      return ensureScriptSummaryPages({ ...script, summaryPages: undefined });
    }
    if (!script.summaryPages.some(p => p.id === script.activeSummaryPageId)) {
      script.activeSummaryPageId = script.summaryPages[0].id;
    }
  }
  script.storySummary = compileSummaryPages(script.summaryPages);
  return script;
}

export function getActiveSummaryPage(script) {
  ensureScriptSummaryPages(script);
  return script.summaryPages.find(p => p.id === script.activeSummaryPageId) || script.summaryPages[0];
}

export function switchSummaryPage(script, pageId) {
  if (!script || typeof script !== 'object') return null;
  ensureScriptSummaryPages(script);
  const target = script.summaryPages.find(p => p.id === pageId);
  if (!target) return null;
  script.activeSummaryPageId = target.id;
  return target;
}

export function createSummaryPage(script, { title = '', content = '', enabled = true } = {}) {
  if (!script || typeof script !== 'object') return null;
  ensureScriptSummaryPages(script);
  if (script.summaryPages.length >= 20) return null;
  const page = {
    id: uid('sum'),
    title: String(title || '').trim().slice(0, 40) || nextDefaultSummaryPageTitle(script),
    content: String(content || '').slice(0, 4000),
    enabled: enabled !== false
  };
  script.summaryPages.push(page);
  script.activeSummaryPageId = page.id;
  script.storySummary = compileSummaryPages(script.summaryPages);
  return page;
}

export function updateSummaryPageContent(script, pageId, content) {
  if (!script || typeof script !== 'object') return null;
  ensureScriptSummaryPages(script);
  const page = script.summaryPages.find(p => p.id === pageId);
  if (!page) return null;
  page.content = String(content || '').slice(0, 4000);
  script.storySummary = compileSummaryPages(script.summaryPages);
  return page;
}

export function renameSummaryPage(script, pageId, newTitle) {
  if (!script || typeof script !== 'object') return null;
  ensureScriptSummaryPages(script);
  const clean = String(newTitle || '').trim().slice(0, 40);
  if (!clean) return null;
  const page = script.summaryPages.find(p => p.id === pageId);
  if (!page) return null;
  page.title = clean;
  script.storySummary = compileSummaryPages(script.summaryPages);
  return page;
}

export function toggleSummaryPageEnabled(script, pageId) {
  if (!script || typeof script !== 'object') return null;
  ensureScriptSummaryPages(script);
  const page = script.summaryPages.find(p => p.id === pageId);
  if (!page) return null;
  page.enabled = page.enabled === false;
  script.storySummary = compileSummaryPages(script.summaryPages);
  return page;
}

export function deleteSummaryPage(script, pageId) {
  if (!script || typeof script !== 'object') return null;
  ensureScriptSummaryPages(script);
  if (script.summaryPages.length <= 1) return null;
  const idx = script.summaryPages.findIndex(p => p.id === pageId);
  if (idx === -1) return null;
  const [deletedPage] = script.summaryPages.splice(idx, 1);
  const activePage = script.summaryPages.find(p => p.id === script.activeSummaryPageId) ||
    script.summaryPages[Math.max(0, idx - 1)] ||
    script.summaryPages[0];
  script.activeSummaryPageId = activePage.id;
  script.storySummary = compileSummaryPages(script.summaryPages);
  return { deletedPage, activePage };
}

appState.scripts.forEach(s => {
  ensureScriptActs(s);
  ensureScriptSummaryPages(s);
});

