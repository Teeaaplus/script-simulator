// System prompt builder and AI output / streaming preview parser
import { appState, getActiveScript, getCompiledStorySummary } from './state.js';

export function parseOptionalActive(val) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const v = val.trim().toLowerCase();
    if (v === 'true' || v === '在場') return true;
    if (v === 'false' || v === '離場') return false;
  }
  return undefined;
}

const CHAR_FIELD_LABELS = [
  ['appearance', '外觀'],
  ['physique', '身材'],
  ['outfit', '服裝'],
  ['location', '位置'],
  ['relationship', '與主角關係'],
  ['status', '狀態'],
  ['traits', '性格'],
  ['motivation', '動機']
];

const CHAR_TEMPLATE_GROUPS = [
  {
    title: '核心人設',
    keys: ['traits', 'relationship', 'motivation']
  },
  {
    title: '現場狀態',
    keys: ['location', 'status', 'outfit']
  },
  {
    title: '外型特徵',
    keys: ['appearance', 'physique']
  }
];

function formatActiveCharsBlock(chars, fields, protagonistId = null) {
  if (chars.length === 0) return '（目前無指定在場人物）';
  const labelMap = new Map(fields);
  const allowedKeys = new Set(fields.map(([k]) => k));
  return chars.map(c => {
    const isProtag = Boolean(protagonistId && c.id === protagonistId);
    const aliasList = Array.isArray(c.aliases) ? c.aliases.map(a => String(a || '').trim()).filter(a => a && a !== c.name) : [];
    const aliasSuffix = aliasList.length > 0 ? `｜曾用名：${aliasList.join('、')}（正文中請改用現名「${c.name}」）` : '';
    const header = `### ${c.name}${isProtag ? '【主角／玩家】' : ''}（${c.role || '角色'}${aliasSuffix}）`;
    const rows = [header];
    const usedKeys = new Set();
    for (const group of CHAR_TEMPLATE_GROUPS) {
      const items = [];
      for (const key of group.keys) {
        if (!allowedKeys.has(key)) continue;
        if (key === 'relationship' && isProtag) continue;
        usedKeys.add(key);
        const val = c[key] && String(c[key]).trim();
        if (val) items.push(`${labelMap.get(key)}：${val}`);
      }
      if (items.length > 0) rows.push(`- ${group.title}：${items.join(' | ')}`);
    }
    const extraItems = [];
    for (const [key, label] of fields) {
      if (usedKeys.has(key)) continue;
      const val = c[key] && String(c[key]).trim();
      if (val) extraItems.push(`${label}：${val}`);
    }
    if (extraItems.length > 0) rows.push(`- 其他設定：${extraItems.join(' | ')}`);
    return rows.join('\n');
  }).join('\n\n');
}

function formatCluesBlock(clues) {
  return Array.isArray(clues) && clues.length > 0
    ? clues.map((c, i) => `${i + 1}. ${c}`).join('\n')
    : '（暫無）';
}

function extractXmlTag(text, tagName, { allowUnclosed = false } = {}) {
  const closedRe = new RegExp(`[<＜]\\s*${tagName}\\s*[>＞]([\\s\\S]*?)[<＜]\\s*\\/\\s*${tagName}\\s*[>＞]`, 'i');
  const match = text.match(closedRe);
  if (match) return { inner: match[1], rest: text.replace(match[0], '').trim() };
  if (allowUnclosed) {
    const openRe = new RegExp(`[<＜]\\s*${tagName}\\s*[>＞]([\\s\\S]*?)(?=[<＜]\\s*\\/?\\s*(?:thinking|new_characters|character_updates|clue_updates|suggestions|director_ideas)\\b|$)`, 'i');
    const openMatch = text.match(openRe);
    if (openMatch && openMatch[1].trim()) {
      return { inner: openMatch[1], rest: text.replace(openMatch[0], '').trim() };
    }
  }
  return { inner: null, rest: text };
}

function parseTagJson(raw) {
  try {
    const jsonText = raw.trim().replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    return JSON.parse(jsonText);
  } catch {
    return null;
  }
}

export function buildSystemPrompt(script, options = {}) {
  const { targetModel = '', isFallback = false } = options || {};
  const autoStatus = appState.aiConfig?.autoUpdateCharacterStatus !== false;
  const activeChars = script.characters.filter(c => c.active);
  const inactiveChars = script.characters.filter(c => !c.active);
  const charBlock = formatActiveCharsBlock(activeChars, CHAR_FIELD_LABELS, script.characters[0]?.id || null);
  const offstageHeader = autoStatus
    ? '【場外人物（可提及或適時登場；若本輪劇情登場或被提及互動，務必在 <character_updates> 回報 active: true）】'
    : '【場外人物（可提及或適時登場）】';
  const offstageBlock = inactiveChars.length > 0
    ? `\n${offstageHeader}\n` + inactiveChars.map(c => {
        const aliasList = Array.isArray(c.aliases) ? c.aliases.map(a => String(a || '').trim()).filter(a => a && a !== c.name) : [];
        const aliasHint = aliasList.length > 0 ? `｜曾用名：${aliasList.join('、')}（請改用現名）` : '';
        return `- ${c.name}（${c.role}${aliasHint}）：${c.motivation}`;
      }).join('\n')
    : '';
  const cluesBlock = formatCluesBlock(script.clues);
  const compiledSummary = getCompiledStorySummary(script);
  const summaryBlock = compiledSummary
    ? `\n【前情提要（已發生劇情摘要）】\n${compiledSummary}\n`
    : '';

  const lengthMap = {
    short: '字數約 80～160 字，節奏明快精煉，聚焦關鍵對話與動作',
    long: '字數約 350～600 字，細膩描寫環境光影、心理層次與角色對話',
    standard: '字數約 150～320 字，注重畫面感與角色對話'
  };
  const lengthRule = lengthMap[appState.aiConfig?.replyLength] || lengthMap.standard;
  const autoClues = appState.aiConfig?.autoUpdateClues !== false;
  const lockedNames = script.characters.filter(c => c.statusLocked).map(c => c.name);
  const protagonist = script.characters[0];
  const protagOutfitHint = protagonist && !protagonist.statusLocked
    ? `；若劇情以第一人稱「我」描寫主角換裝或狀態變化，也請使用角色名「${protagonist.name}」一併更新`
    : '';
  const formatRules = [
    '請先用 <thinking>...</thinking> 標籤寫下你的幕後思考（先核對所有在場角色的精確位置與相對距離，確認互動、視線與移動合理不瞬移；再逐一對照所有在場人物（含主角與配角）的「性格」、與主角關係及「動機」，確認每個角色的語氣口吻、微動作、內心反應與行為邏輯皆鮮明貼合人設）。',
    `在 </thinking> 之後，直接輸出沉浸式正文劇情（繁體中文），${lengthRule}。所有在場人物（包含主角與配角）的對話語氣、神態微動作、思考方式與反應皆須鮮明體現其「核心人設（性格、關係、動機）」與「外型／服裝」細節（描寫主角時請自然帶出其性格與內心反應，但勿越權替玩家做出重大決定）。`,
    '若本輪劇情中出現了「會持續互動或具重要性的新登場角色（目前人物清單中尚未收錄）」，請在正文後附加 <new_characters>[{"name":"符合當前世界觀的正式姓名（嚴禁使用頭銜、稱謂或職業如精靈女王、茶座侍者、神祕男子）","avatar":"適合的單一Emoji","role":"身分、頭銜與定位（頭銜與職業一律寫在此欄）","appearance":"外表特徵","physique":"身材體態","outfit":"當前服裝","location":"目前站位或所在位置","relationship":"與主角的關係或態度（非主角填寫）","status":"當前狀態與情緒","traits":"性格特徵與說話風格","motivation":"背景與動機","active":true}]</new_characters>（必須為合法 JSON 陣列；僅講一兩句的無名過場龍套切勿收錄；若無新角色則省略此標籤）。'
  ];
  if (autoStatus) {
    formatRules.push(`若本輪劇情推進或場景切換後，既有角色的「在場狀態」（離開現場填 false；進場填 true）、「所在位置／站位」（如走到門外、退至窗邊、坐到桌對面）、「與主角關係」（如態度軟化、產生猜忌、結為同盟）、「當前狀態／情緒」或「當前服裝」（如換裝、淋濕、破損、配戴新物件）發生了變化，請在正文後附加 <character_updates>[{"name":"角色名","active":true,"location":"更新後的站位或相對位置（有變化再填）","relationship":"更新後的與主角關係（有變化再填）","status":"更新後的簡短狀態與情緒（有變化再填）","outfit":"更新後的服裝（有變化再填）"}]</character_updates>（必須為合法 JSON 陣列，active 僅在有進出場變化時填布林值 true/false；僅列出本輪確實有變化的既有角色與欄位，若無變化則省略此標籤${protagOutfitHint}${lockedNames.length > 0 ? `；以下角色已鎖定狀態與服裝請勿更新：${lockedNames.join('、')}` : ''}）。`);
  }
  const clueCount = Array.isArray(script.clues) ? script.clues.length : 0;
  if (autoClues) {
    const pressureHint = clueCount >= 8
      ? `目前已有 ${clueCount} 條線索，請優先 update 或 remove 已結案條目，非核心變數切勿再 add`
      : '非持續生效的核心變數請勿隨意 add';
    formatRules.push(`【線索與前情提要分工】「關鍵線索 / 劇情變數」僅追蹤目前仍生效的持有物、未解伏筆、進行中約定或關鍵籌碼（理想維持 5～10 條），切勿把已結束的劇情經過或已寫入前情提要的舊事重複塞入。若本輪發現真正關鍵的新線索、既有條目狀態改變，或舊條目已結案／道具已消耗／事件已落幕，請在正文後附加 <clue_updates>{"add":["新線索（20字內）"],"update":[{"from":"舊線索文字","to":"更新後文字"}],"remove":["已結案或過期的舊線索文字"]}</clue_updates>（必須為合法 JSON，若無變化則省略此標籤；${pressureHint}）。`);
  }
  formatRules.push('最後「務必」附上以下兩組最新靈感標籤（緊扣本輪剛發生的劇情與人物，不可重複舊選項；每項只輸出 12～25 字具體內容，嚴格用 | 分隔三項，嚴禁輸出「選項一：」「靈感一：」等前綴）：\n   - <suggestions>具體行動A | 具體行動B | 具體行動C</suggestions>\n   - <director_ideas>具體轉折A | 具體新事件B | 具體伏筆C</director_ideas>');
  const rulesBlock = formatRules.map((rule, i) => `${i + 1}. ${rule}`).join('\n');

  const messages = Array.isArray(script.messages) ? script.messages : [];
  const lastAiMsg = [...messages].reverse().find(m => m && m.role === 'ai' && !m.isError);
  const prevModel = String(lastAiMsg?.usedModel || '').trim();
  const target = String(targetModel || '').trim();
  const isHandoff = Boolean(isFallback || (prevModel && target && prevModel !== target));

  let handoffBlock = '';
  if (isHandoff && messages.length > 0) {
    const activeSnapshots = activeChars.length > 0
      ? activeChars.map(c => {
          const info = [c.location ? `位置：${c.location}` : '', c.status ? `狀態：${c.status}` : '', c.outfit ? `服裝：${c.outfit}` : ''].filter(Boolean).join('；');
          return `- ${c.name}${info ? `（${info}）` : ''}`;
        }).join('\n')
      : '（無）';
    const lastAiExcerpt = lastAiMsg?.content
      ? String(lastAiMsg.content).replace(/\s+/g, ' ').trim().slice(-220)
      : '';
    handoffBlock = `

【無縫接續校驗（模型切換同步）】
本輪由「${prevModel || '先前模型'}」切換至「${target || '目前模型'}」接續撰寫，請務必維持相同敘事視角、文風與角色語氣，嚴禁重新開場或與前文矛盾，直接順暢接續下一段：
- 當前場景：${script.currentScene || '（未設定）'}
- 必須緊扣的關鍵線索 / 劇情變數：
${cluesBlock}
- 在場人物最新狀態與服裝：
${activeSnapshots}${lastAiExcerpt ? `\n- 上一段劇情尾聲（請直接由此銜接）：…${lastAiExcerpt}` : ''}`;
  }

  return `你是一位頂尖的互動文字劇本主持人（GM）與小說作家。請嚴格根據以下即時劇本設定與人物狀態推進故事。敘事必須緊扣【當前場景】、【前情提要】與【關鍵線索 / 劇情變數】，嚴禁遺忘已發生的劇情或與前文矛盾。

【劇本名稱】${script.title}（${script.genre}）
【當前場景】${script.currentScene}
【世界觀與劇情背景】
${script.worldview}

【敘事風格與規則】
${script.styleRules}
${summaryBlock}
【目前在場人物】
${charBlock}${offstageBlock}

【關鍵線索 / 劇情變數（目前生效中的持有物、未解伏筆、進行中變數）】
${cluesBlock}

【輸出格式要求】
${rulesBlock}${handoffBlock}`;
}

export function splitSuggestionItems(raw) {
  const text = String(raw || '').trim();
  if (!text) return [];

  let parts = text.split(/[|｜\n]+/).map(s => s.trim()).filter(Boolean);
  if (parts.length <= 1) {
    const single = parts[0] || text;
    const fallbackSplitters = [
      /(?:^|[。！？!?;；\s]+)(?=(?:玩家|導演|幕後|行動|選項|靈感)[^：:\n。！？]{0,16}[：:])/,
      /(?=(?:^|(?<!\d))\s*(?:[1-3][.、)）]|[①②③]))/,
      /[；;]+/
    ];
    for (const splitter of fallbackSplitters) {
      const candidate = single.split(splitter).map(s => s.trim()).filter(Boolean);
      if (candidate.length > 1) {
        parts = candidate;
        break;
      }
    }
  }

  return parts
    .map(s =>
      s
        .replace(/^[\s\-*•✦🎬①②③]+/, '')
        .replace(/^\d+[.、)）]\s*/, '')
        .replace(/^(?:玩家|導演|幕後|行動|選項|靈感)[^：:\n。！？]{0,16}[：:]\s*/, '')
        .replace(/^[\s\-*•✦🎬①②③]+/, '')
        .replace(/^\d+[.、)）]\s*/, '')
        .replace(/[。；;，,、\s]+$/, '')
        .trim()
    )
    .filter(Boolean)
    .slice(0, 3);
}

export function buildContextualFallbacks(script) {
  const active = script.characters.filter(c => c.active);
  const offstage = script.characters.filter(c => !c.active);
  const npc = active[1] || active[0];
  const clue = script.clues[script.clues.length - 1] || '眼前的異常細節';
  return {
    suggestions: [
      npc ? `進一步試探 ${npc.name} 的真實反應與語氣` : '仔細觀察周遭環境與細節',
      `圍繞「${clue.slice(0, 14)}」提出關鍵質問`,
      '先按兵不動，留意現場是否還有隱藏線索'
    ],
    directorIdeas: [
      offstage[0] ? `安排場外的「${offstage[0].name}」以意想不到的方式介入現場` : `在「${(script.currentScene || '目前場景').slice(0, 12)}」加入一個突發環境異變`,
      npc ? `讓 ${npc.name} 情緒出現微妙動搖，無意間漏出關鍵伏筆` : '加快劇情節奏，拋出一個新的兩難抉擇',
      `讓「${clue.slice(0, 14)}」在此刻產生意料之外的新變化`
    ]
  };
}

export function buildRefreshSuggestionsPrompt(script, mode, currentOptions = [], recentMsgs = []) {
  const isDirector = mode === 'director';
  const chars = Array.isArray(script?.characters) ? script.characters : [];
  const activeChars = chars.filter(c => c && c.active !== false);
  const offstageChars = chars.filter(c => c && c.active === false);

  const charBlock = formatActiveCharsBlock(activeChars, [['traits', '性格'], ['relationship', '與主角關係'], ['motivation', '動機'], ['status', '狀態'], ['outfit', '服裝']], chars[0]?.id || null);
  const offstageBlock = offstageChars.length > 0
    ? `\n【場外人物】\n` + offstageChars.map(c => `- ${c.name}（${c.role || '角色'}）：${c.motivation || '無'}`).join('\n')
    : '';
  const cluesBlock = formatCluesBlock(script?.clues);

  const sourceMsgs = Array.isArray(recentMsgs) && recentMsgs.length > 0
    ? recentMsgs
    : (Array.isArray(script?.messages) ? script.messages.filter(m => m && !m.isError) : []);
  const tailMsgs = sourceMsgs.slice(-6);
  const latestAiIndex = tailMsgs.findLastIndex(m => m?.role === 'ai');
  const transcriptBlock = tailMsgs.length > 0
    ? tailMsgs.map((m, i) => {
        const roleLabel = m.role === 'ai' ? 'GM' : (m.role === 'director' ? '導演' : '玩家');
        const clean = String(m.content || '').replace(/\s+/g, ' ').trim().slice(0, i === latestAiIndex ? 600 : 220);
        return `${i + 1}. [${roleLabel}] ${clean}`;
      }).join('\n')
    : '（尚無對話紀錄，請依據劇本設定發想開場選項）';

  const normalizedExisting = (Array.isArray(currentOptions) ? currentOptions : [])
    .map(s => String(s || '').trim())
    .filter(Boolean);
  const excludeBlock = normalizedExisting.length > 0
    ? `\n【目前已有選項（請避開重複，改提供 3 個全新角度的選項）】\n${normalizedExisting.map((opt, idx) => `${idx + 1}. ${opt}`).join('\n')}\n`
    : '';

  const tagName = isDirector ? 'director_ideas' : 'suggestions';
  const roleDesc = isDirector
    ? '請站在「幕後導演 / OOC 編劇」視角，發想 3 個全新且具體的劇情推動指令（分別涵蓋：1. 突發事件或節奏切換、2. 角色反應或伏筆揭露、3. 劇情轉折或場外變數介入）。'
    : '請站在「玩家角色」視角，緊扣主角的性格特徵與說話風格，發想 3 個全新且具體的下一步行動或對話選項（分別涵蓋：1. 主動行動或交互、2. 對話試探或質問、3. 細節觀察或戰術轉向）。';

  return `你是一位互動文字劇本策劃助手。請根據以下劇本現況與最新劇情節奏，重新構思 3 個繁體中文選項。
${roleDesc}

【輸出格式規定】
- 嚴格只輸出 3 個全新選項，每項 12～25 字，具體有畫面感，不可與已有選項重複或僅微調用字。
- 嚴禁輸出「選項一：」「靈感一：」「1.」等編號前綴，也不要寫任何正文劇情或解釋。
- 請用 | 分隔三項，並嚴格包覆在 <${tagName}>...</${tagName}> 標籤中：
  <${tagName}>${isDirector ? '指令A | 指令B | 指令C' : '選項A | 選項B | 選項C'}</${tagName}>

【劇本名稱】${script?.title || '未命名劇本'}（${script?.genre || '自由題材'}）
【當前場景】${script?.currentScene || '（未設定）'}
【前情提要】${getCompiledStorySummary(script) || '（無）'}
【在場人物】
${charBlock}${offstageBlock}
【關鍵線索 / 劇情變數（目前生效中的持有物、未解伏筆、進行中變數）】
${cluesBlock}
【近期對話紀錄】
${transcriptBlock}${excludeBlock}`;
}

export function parseRefreshedSuggestions(rawText, mode) {
  const text = String(rawText || '').replace(/<thinking>[\s\S]*?<\/thinking>/gi, '').trim();
  if (!text) return [];
  const { inner } = extractXmlTag(text, mode === 'director' ? 'director_ideas' : 'suggestions');
  if (inner !== null) return splitSuggestionItems(inner);
  return splitSuggestionItems(
    text.replace(/```[a-z]*\s*/gi, '').replace(/```/g, '').replace(/<\/?[a-z_]+[^>]*>/gi, '').trim()
  );
}

export function buildMockRefreshedSuggestions(script, mode, currentOptions = []) {
  const chars = Array.isArray(script?.characters) ? script.characters : [];
  const active = chars.filter(c => c && c.active !== false);
  const offstage = chars.filter(c => c && c.active === false);
  const protag = active[0] || chars[0] || { name: '主角' };
  const npc = active[1] || active[0] || { name: '眼前人物' };
  const scene = (String(script?.currentScene || '目前場景').split(/[・·（(]/)[0].trim() || '目前場景').slice(0, 12);
  const clues = Array.isArray(script?.clues) ? script.clues : [];
  const clue = (clues[clues.length - 1] || '眼前的異常線索').slice(0, 12);

  const pool = mode === 'director'
    ? [
        offstage[0] ? `讓場外的「${offstage[0].name}」突然傳來緊急訊息或現身` : `讓「${scene}」的照明或通訊突然中斷數秒`,
        `讓 ${npc.name} 在對話中不小心說溜嘴，洩漏關鍵矛盾`,
        `讓「${clue}」在此刻產生意料之外的新異變`,
        `安排一名意想不到的第三者敲響「${scene}」的門`,
        `讓 ${npc.name} 突然改變態度，反過來向 ${protag.name} 提出交換條件`,
        `在「${scene}」角落暴露出一個剛被動過手腳的細節`,
        '把時間壓力瞬間拉緊，現場倒數計時或危機迫近',
        `讓 ${protag.name} 想起一段與「${clue}」有關的舊日記憶`,
        '讓原本看似無關的配角舉動，暗示幕後另有主使者'
      ]
    : [
        `刻意放慢語氣，試探 ${npc.name} 對「${clue}」的真實反應`,
        `環顧「${scene}」四周死角，檢查是否有人暗中窺伺`,
        `直接點破眼前話語中的矛盾，逼問 ${npc.name} 真正隱情`,
        '不動聲色地靠近桌邊或物件，暗中確認細節真偽',
        `主動拋出一個假情報，觀察 ${npc.name} 眼神是否出現動搖`,
        `順著 ${npc.name} 的話鋒追問下去，引導對方說出更多線索`,
        '暫時退後半步拉開距離，同時準備應對突發狀況',
        `「既然如此，關於「${clue}」你打算隱瞞到什麼時候？」`,
        '檢查隨身攜帶的證物或工具，思考下一步切入點'
      ];

  const existingSet = new Set(
    (Array.isArray(currentOptions) ? currentOptions : [])
      .map(s => String(s || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const shuffle = (arr) => {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };

  const result = [];
  const seen = new Set();
  for (const item of [...shuffle(pool.filter(i => !existingSet.has(i.trim().toLowerCase()))), ...shuffle(pool)]) {
    const key = item.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(item);
    if (result.length >= 3) break;
  }
  return result;
}

export function extractLiveStreamPreview(rawText, externalReasoning = '') {
  let thinking = externalReasoning || '';
  let visible = rawText || '';

  const completeThink = visible.match(/<thinking>([\s\S]*?)<\/thinking>/i);
  if (completeThink) {
    thinking = (thinking ? `${thinking}\n` : '') + completeThink[1].trim();
    visible = visible.replace(completeThink[0], '');
  } else {
    const openThinkIdx = visible.search(/<thinking>/i);
    if (openThinkIdx !== -1) {
      thinking = (thinking ? `${thinking}\n` : '') + visible.slice(openThinkIdx).replace(/^<thinking>/i, '').trim();
      visible = visible.slice(0, openThinkIdx);
    }
  }

  visible = visible.replace(/<(?:new_characters|character_updates|clue_updates|suggestions|director_ideas)[\s\S]*$/i, '').trim();
  return { thinking: thinking.trim(), content: visible };
}

export function parseAiOutput(rawText, externalReasoning = '', script = null) {
  let thinking = externalReasoning || '';
  let content = rawText || '';
  let suggestions = [];
  let directorIdeas = [];
  let newCharacters = [];
  let characterUpdates = [];
  const clueUpdates = { add: [], update: [] };

  const thinkRes = extractXmlTag(content, 'thinking');
  if (thinkRes.inner !== null) {
    thinking = (thinking ? `${thinking}\n` : '') + thinkRes.inner.trim();
    content = thinkRes.rest;
  }

  const charRes = extractXmlTag(content, 'new_characters');
  if (charRes.inner !== null) {
    const parsed = parseTagJson(charRes.inner);
    if (Array.isArray(parsed)) {
      newCharacters = parsed
        .filter(c => c && typeof c.name === 'string' && c.name.trim())
        .map(c => ({
          avatar: (typeof c.avatar === 'string' && c.avatar.trim()) ? c.avatar.trim().slice(0, 12) : '🎭',
          name: c.name.trim(),
          role: String(c.role || '新登場角色').trim(),
          appearance: String(c.appearance || '').trim().slice(0, 400),
          physique: String(c.physique || '').trim().slice(0, 200),
          outfit: String(c.outfit || '').trim().slice(0, 300),
          location: String(c.location || '').trim().slice(0, 150),
          relationship: String(c.relationship || '').trim().slice(0, 150),
          status: String(c.status || '剛登場').trim(),
          traits: String(c.traits || '').trim(),
          motivation: String(c.motivation || '').trim(),
          active: c.active !== false
        }));
    }
    content = charRes.rest;
  }

  const updateRes = extractXmlTag(content, 'character_updates');
  if (updateRes.inner !== null) {
    const parsed = parseTagJson(updateRes.inner);
    if (Array.isArray(parsed)) {
      characterUpdates = parsed
        .filter(c => c && typeof c.name === 'string' && c.name.trim())
        .map(c => {
          const entry = { name: c.name.trim() };
          const parsedActive = parseOptionalActive(c.active);
          if (typeof parsedActive === 'boolean') entry.active = parsedActive;
          if (typeof c.status === 'string' && c.status.trim()) entry.status = c.status.trim().slice(0, 120);
          if (typeof c.outfit === 'string' && c.outfit.trim()) entry.outfit = c.outfit.trim().slice(0, 300);
          if (typeof c.location === 'string' && c.location.trim()) entry.location = c.location.trim().slice(0, 150);
          if (typeof c.relationship === 'string' && c.relationship.trim()) entry.relationship = c.relationship.trim().slice(0, 150);
          return entry;
        })
        .filter(e => Boolean(e.status || e.outfit || e.location || e.relationship || typeof e.active === 'boolean'));
    }
    content = updateRes.rest;
  }

  const clueRes = extractXmlTag(content, 'clue_updates');
  if (clueRes.inner !== null) {
    const parsed = parseTagJson(clueRes.inner);
    const removedList = [];
    const pushRemoved = (val) => {
      if (val === undefined || val === null) return;
      const clean = String(val).trim().slice(0, 200);
      if (clean && removedList.length < 5 && !removedList.includes(clean)) {
        removedList.push(clean);
      }
    };
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === 'string' && item.trim()) {
          if (clueUpdates.add.length < 3) clueUpdates.add.push(item.trim().slice(0, 200));
        } else if (item && typeof item === 'object') {
          const remVal = item.remove ?? item.delete ?? item.resolved;
          if (remVal !== undefined && remVal !== null && String(remVal).trim()) {
            pushRemoved(remVal);
            continue;
          }
          if (String(item.action || '').toLowerCase() === 'remove') {
            pushRemoved(item.from ?? item.text ?? item.clue ?? item.target);
            continue;
          }
          const toVal = String(item.to ?? item.new ?? item.text ?? item.clue ?? '').trim().slice(0, 200);
          const fromVal = item.from ?? item.old ?? item.index;
          if (fromVal !== undefined && fromVal !== null && String(fromVal).trim() && toVal) {
            if (clueUpdates.update.length < 5) clueUpdates.update.push({ from: String(fromVal).trim(), to: toVal });
          } else if (toVal && clueUpdates.add.length < 3) {
            clueUpdates.add.push(toVal);
          }
        }
      }
    } else if (parsed && typeof parsed === 'object') {
      if (Array.isArray(parsed.add)) {
        clueUpdates.add = parsed.add
          .filter(s => typeof s === 'string' && s.trim())
          .map(s => s.trim().slice(0, 200))
          .slice(0, 3);
      }
      if (Array.isArray(parsed.update)) {
        clueUpdates.update = parsed.update
          .filter(u => u && typeof u === 'object' && (u.from ?? u.old ?? u.index) !== undefined && String(u.from ?? u.old ?? u.index).trim() && typeof (u.to ?? u.new ?? u.text) === 'string' && String(u.to ?? u.new ?? u.text).trim())
          .map(u => ({
            from: String(u.from ?? u.old ?? u.index).trim(),
            to: String(u.to ?? u.new ?? u.text).trim().slice(0, 200)
          }))
          .slice(0, 5);
      }
      for (const remKey of ['remove', 'delete', 'resolved']) {
        const val = parsed[remKey];
        if (Array.isArray(val)) val.forEach(pushRemoved);
        else if (typeof val === 'string' || typeof val === 'number') pushRemoved(val);
      }
    }
    if (removedList.length > 0) clueUpdates.remove = removedList;
    content = clueRes.rest;
  }

  const dirRes = extractXmlTag(content, 'director_ideas', { allowUnclosed: true });
  if (dirRes.inner !== null) {
    directorIdeas = splitSuggestionItems(dirRes.inner);
    content = dirRes.rest;
  }

  const sugRes = extractXmlTag(content, 'suggestions', { allowUnclosed: true });
  if (sugRes.inner !== null) {
    suggestions = splitSuggestionItems(sugRes.inner);
    content = sugRes.rest;
  }

  const unclosedThinkMatch = content.match(/<thinking>([\s\S]*)$/i);
  content = content.replace(/<(?:thinking|new_characters|character_updates|clue_updates|suggestions|director_ideas)[\s\S]*$/i, '').trim();
  if (!content && unclosedThinkMatch) {
    content = unclosedThinkMatch[1]
      .replace(/<\/?(?:thinking|new_characters|character_updates|clue_updates|suggestions|director_ideas)[^>]*>/gi, '')
      .trim();
  }

  const fb = buildContextualFallbacks(script || getActiveScript());
  if (suggestions.length === 0) suggestions = fb.suggestions;
  if (directorIdeas.length === 0) directorIdeas = fb.directorIdeas;

  return { thinking, content, suggestions, directorIdeas, newCharacters, characterUpdates, clueUpdates };
}

export function applyClueUpdates(script, clueUpdates) {
  if (!script || !Array.isArray(script.clues) || !clueUpdates || typeof clueUpdates !== 'object') {
    return { added: [], updated: [], removed: [] };
  }
  const added = [];
  const updated = [];
  const removed = [];

  const findClueIndex = (fromRaw) => {
    const from = String(fromRaw || '').trim();
    if (!from) return -1;
    const exact = script.clues.findIndex(c => String(c || '').trim() === from);
    if (exact !== -1) return exact;
    const lower = from.toLowerCase();
    const ci = script.clues.findIndex(c => String(c || '').trim().toLowerCase() === lower);
    if (ci !== -1) return ci;
    if (/^\d+$/.test(from)) {
      const idx = parseInt(from, 10) - 1;
      if (idx >= 0 && idx < script.clues.length) return idx;
    }
    if (lower.length >= 4) {
      const subMatches = script.clues.reduce((acc, c, i) => (String(c || '').toLowerCase().includes(lower) ? [...acc, i] : acc), []);
      if (subMatches.length === 1) return subMatches[0];
    }
    return -1;
  };

  for (const u of Array.isArray(clueUpdates.update) ? clueUpdates.update : []) {
    const idx = findClueIndex(u?.from);
    const to = String(u?.to || '').trim().slice(0, 200);
    if (idx === -1 || !to || script.clues[idx] === to) continue;
    if (script.clues.some((c, i) => i !== idx && String(c || '').trim().toLowerCase() === to.toLowerCase())) continue;
    const prev = script.clues[idx];
    script.clues[idx] = to;
    updated.push({ index: idx, prev, text: to });
  }

  const removeIndices = new Set();
  for (const rawTarget of Array.isArray(clueUpdates.remove) ? clueUpdates.remove : []) {
    const idx = findClueIndex(rawTarget);
    if (idx !== -1) removeIndices.add(idx);
  }
  const sortedRemove = [...removeIndices].sort((a, b) => b - a);
  for (const idx of sortedRemove) {
    const [removedText] = script.clues.splice(idx, 1);
    removed.push({ index: idx, text: removedText });
  }
  removed.reverse();

  for (const rawItem of Array.isArray(clueUpdates.add) ? clueUpdates.add : []) {
    const text = String(rawItem || '').trim().slice(0, 200);
    if (!text || script.clues.length >= 100) continue;
    if (script.clues.some(c => String(c || '').trim().toLowerCase() === text.toLowerCase())) continue;
    script.clues.push(text);
    added.push({ index: script.clues.length - 1, text });
  }

  return { added, updated, removed };
}

export function parseOrganizedCluesJson(rawText) {
  let cleaned = String(rawText || '')
    .trim()
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  const objStart = cleaned.indexOf('{');
  const objEnd = cleaned.lastIndexOf('}');
  const arrStart = cleaned.indexOf('[');
  const arrEnd = cleaned.lastIndexOf(']');
  if (objStart !== -1 && objEnd > objStart && (arrStart === -1 || objStart < arrStart)) {
    cleaned = cleaned.slice(objStart, objEnd + 1);
  } else if (arrStart !== -1 && arrEnd > arrStart) {
    cleaned = cleaned.slice(arrStart, arrEnd + 1);
  }

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error('AI 回傳的線索整理格式無法解析，請再試一次');
  }

  const dedupKeep = (list) => {
    const seen = new Set();
    const out = [];
    for (const item of list) {
      const t = String(item || '').trim().slice(0, 200);
      const key = t.toLowerCase();
      if (!t || seen.has(key)) continue;
      seen.add(key);
      out.push(t);
      if (out.length >= 20) break;
    }
    return out;
  };

  if (Array.isArray(parsed)) {
    return { keep: dedupKeep(parsed), removed: [] };
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('AI 回傳的線索整理格式必須為 JSON 物件或陣列');
  }
  const rawKeep = parsed.keep ?? parsed.clues ?? parsed.items;
  if (!Array.isArray(rawKeep)) {
    throw new Error('AI 回傳的線索整理缺少 keep 陣列');
  }
  const rawRemoved = Array.isArray(parsed.removed) ? parsed.removed : [];
  const removed = rawRemoved
    .map(r => {
      if (typeof r === 'string') return { text: r.trim().slice(0, 200), reason: '' };
      if (r && typeof r === 'object') {
        const text = String(r.text ?? r.clue ?? r.item ?? '').trim().slice(0, 200);
        const reason = String(r.reason ?? r.note ?? '').trim().slice(0, 80);
        return text ? { text, reason } : null;
      }
      return null;
    })
    .filter(r => r && r.text);

  return { keep: dedupKeep(rawKeep), removed };
}

export function previewClueOrganization(currentClues, organized) {
  const current = (Array.isArray(currentClues) ? currentClues : [])
    .map(c => String(c || '').trim())
    .filter(Boolean);
  const keep = Array.isArray(organized?.keep) ? organized.keep : [];
  const keepSet = new Set(keep.map(s => s.toLowerCase()));
  const curSet = new Set(current.map(s => s.toLowerCase()));
  const reasonMap = new Map();
  for (const r of Array.isArray(organized?.removed) ? organized.removed : []) {
    if (r?.text) reasonMap.set(String(r.text).trim().toLowerCase(), r.reason || '');
  }

  const removedItems = current
    .filter(c => !keepSet.has(c.toLowerCase()))
    .map(c => ({
      text: c,
      reason: reasonMap.get(c.toLowerCase()) || '已結案／合併精簡'
    }));
  const addedOrMerged = keep.filter(c => !curSet.has(c.toLowerCase()));
  const changed = current.length !== keep.length || current.some((c, i) => c !== keep[i]);

  return { keep, removedItems, addedOrMerged, changed };
}
