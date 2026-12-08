// System prompt builder and AI output / streaming preview parser
import { appState, getActiveScript } from './state.js';

export function parseOptionalActive(val) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const v = val.trim().toLowerCase();
    if (v === 'true' || v === '在場') return true;
    if (v === 'false' || v === '離場') return false;
  }
  return undefined;
}

export function buildSystemPrompt(script, options = {}) {
      const { targetModel = '', isFallback = false } = options || {};
      const activeChars = script.characters.filter(c => c.active);
      const inactiveChars = script.characters.filter(c => !c.active);
      const formatActiveChar = (c) => {
        const parts = [`- ${c.name}（${c.role || '角色'}）`];
        if (c.appearance && c.appearance.trim()) parts.push(`外觀：${c.appearance.trim()}`);
        if (c.physique && c.physique.trim()) parts.push(`身材：${c.physique.trim()}`);
        if (c.outfit && c.outfit.trim()) parts.push(`服裝：${c.outfit.trim()}`);
        if (c.status && c.status.trim()) parts.push(`狀態：${c.status.trim()}`);
        if (c.traits && c.traits.trim()) parts.push(`性格：${c.traits.trim()}`);
        if (c.motivation && c.motivation.trim()) parts.push(`動機：${c.motivation.trim()}`);
        return parts.join(' | ');
      };
      const charBlock = activeChars.length > 0
        ? activeChars.map(formatActiveChar).join('\n')
        : '（目前無指定在場人物）';

      const offstageBlock = inactiveChars.length > 0
        ? `\n【場外人物（可提及或適時登場）】\n` + inactiveChars.map(c => `- ${c.name}（${c.role}）：${c.motivation}`).join('\n')
        : '';

      const cluesBlock = script.clues.length > 0
        ? script.clues.map((c, i) => `${i + 1}. ${c}`).join('\n')
        : '（暫無）';

      const summaryBlock = script.storySummary && script.storySummary.trim()
        ? `\n【前情提要（已發生劇情摘要）】\n${script.storySummary.trim()}\n`
        : '';

      const lengthMap = {
        short: '字數約 80～160 字，節奏明快精煉，聚焦關鍵對話與動作',
        long: '字數約 350～600 字，細膩描寫環境光影、心理層次與角色對話',
        standard: '字數約 150～320 字，注重畫面感與角色對話'
      };
      const lengthRule = lengthMap[appState.aiConfig?.replyLength] || lengthMap.standard;
      const autoStatus = appState.aiConfig?.autoUpdateCharacterStatus !== false;
      const autoClues = appState.aiConfig?.autoUpdateClues !== false;
      const lockedNames = script.characters.filter(c => c.statusLocked).map(c => c.name);
      const formatRules = [
        '請先用 <thinking>...</thinking> 標籤寫下你的幕後思考（分析玩家意圖、各角色此刻的內心動機、如何呼應設定與線索、安排戲劇張力）。',
        `在 </thinking> 之後，直接輸出沉浸式正文劇情（繁體中文），${lengthRule}。`,
        '若本輪劇情中出現了「目前人物清單中尚未收錄的新登場具名角色」，請在正文後附加 <new_characters>[{"name":"角色名","avatar":"適合的單一Emoji","role":"身分定位","appearance":"外表特徵","physique":"身材體態","outfit":"當前服裝","status":"當前狀態與情緒","traits":"性格特徵與說話風格","motivation":"背景與動機","active":true}]</new_characters>（必須為合法 JSON 陣列；若無新角色則省略此標籤）。'
      ];
      if (autoStatus) {
        formatRules.push(`若本輪劇情推進或場景切換後，既有角色的「在場狀態」（角色離開現場或不在當前場景請填 false；場外角色進場登場請填 true）、「當前狀態／情緒」或「當前服裝」（如換裝、淋濕、破損、配戴新物件）發生了變化，請在正文後附加 <character_updates>[{"name":"角色名","active":true,"status":"更新後的簡短狀態與情緒（有變化再填）","outfit":"更新後的服裝（有變化再填）"}]</character_updates>（必須為合法 JSON 陣列，active 僅在有進出場變化時填布林值 true/false；僅列出本輪確實有變化的既有角色與欄位，若無變化則省略此標籤${lockedNames.length > 0 ? `；以下角色已鎖定狀態與服裝請勿更新：${lockedNames.join('、')}` : ''}）。`);
      }
      if (autoClues) {
        formatRules.push('若本輪劇情發現了新的關鍵線索／證物，或既有「關鍵線索 / 劇情變數」的狀態發生實質改變（例如物品已取得、謎團已解開），請在正文後附加 <clue_updates>{"add":["新線索（20字內）"],"update":[{"from":"舊線索文字","to":"更新後的線索文字"}]}</clue_updates>（必須為合法 JSON；僅記錄真正關鍵的進展，若無新增或變化則省略此標籤）。');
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
              const info = [c.status ? `狀態：${c.status}` : '', c.outfit ? `服裝：${c.outfit}` : ''].filter(Boolean).join('；');
              return `- ${c.name}${info ? `（${info}）` : ''}`;
            }).join('\n')
          : '（無）';
        const lastAiExcerpt = lastAiMsg && lastAiMsg.content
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

【關鍵線索 / 劇情變數】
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
      const suggestions = [
        npc ? `進一步試探 ${npc.name} 的真實反應與語氣` : '仔細觀察周遭環境與細節',
        `圍繞「${clue.slice(0, 14)}」提出關鍵質問`,
        '先按兵不動，留意現場是否還有隱藏線索'
      ];
      const directorIdeas = [
        offstage[0] ? `安排場外的「${offstage[0].name}」以意想不到的方式介入現場` : `在「${(script.currentScene || '目前場景').slice(0, 12)}」加入一個突發環境異變`,
        npc ? `讓 ${npc.name} 情緒出現微妙動搖，無意間漏出關鍵伏筆` : '加快劇情節奏，拋出一個新的兩難抉擇',
        `讓「${clue.slice(0, 14)}」在此刻產生意料之外的新變化`
      ];
      return { suggestions, directorIdeas };
    }

export function buildRefreshSuggestionsPrompt(script, mode, currentOptions = [], recentMsgs = []) {
      const isDirector = mode === 'director';
      const chars = Array.isArray(script?.characters) ? script.characters : [];
      const activeChars = chars.filter(c => c && c.active !== false);
      const offstageChars = chars.filter(c => c && c.active === false);

      const charBlock = activeChars.length > 0
        ? activeChars.map(c => {
            const parts = [`- ${c.name}（${c.role || '角色'}）`];
            if (c.status && c.status.trim()) parts.push(`狀態：${c.status.trim()}`);
            if (c.outfit && c.outfit.trim()) parts.push(`服裝：${c.outfit.trim()}`);
            if (c.traits && c.traits.trim()) parts.push(`性格：${c.traits.trim()}`);
            return parts.join(' | ');
          }).join('\n')
        : '（目前無指定在場人物）';

      const offstageBlock = offstageChars.length > 0
        ? `\n【場外人物】\n` + offstageChars.map(c => `- ${c.name}（${c.role || '角色'}）：${c.motivation || '無'}`).join('\n')
        : '';

      const clues = Array.isArray(script?.clues) ? script.clues : [];
      const cluesBlock = clues.length > 0
        ? clues.map((c, i) => `${i + 1}. ${c}`).join('\n')
        : '（暫無）';

      const sourceMsgs = Array.isArray(recentMsgs) && recentMsgs.length > 0
        ? recentMsgs
        : (Array.isArray(script?.messages) ? script.messages.filter(m => m && !m.isError) : []);
      const tailMsgs = sourceMsgs.slice(-6);
      let latestAiIndex = -1;
      for (let i = tailMsgs.length - 1; i >= 0; i--) {
        if (tailMsgs[i]?.role === 'ai') {
          latestAiIndex = i;
          break;
        }
      }
      const transcriptBlock = tailMsgs.length > 0
        ? tailMsgs.map((m, i) => {
            const roleLabel = m.role === 'ai' ? 'GM' : (m.role === 'director' ? '導演' : '玩家');
            const limit = i === latestAiIndex ? 600 : 220;
            const clean = String(m.content || '').replace(/\s+/g, ' ').trim().slice(0, limit);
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
        : '請站在「玩家角色」視角，發想 3 個全新且具體的下一步行動或對話選項（分別涵蓋：1. 主動行動或交互、2. 對話試探或質問、3. 細節觀察或戰術轉向）。';

      return `你是一位互動文字劇本策劃助手。請根據以下劇本現況與最新劇情節奏，重新構思 3 個繁體中文選項。
${roleDesc}

【輸出格式規定】
- 嚴格只輸出 3 個全新選項，每項 12～25 字，具體有畫面感，不可與已有選項重複或僅微調用字。
- 嚴禁輸出「選項一：」「靈感一：」「1.」等編號前綴，也不要寫任何正文劇情或解釋。
- 請用 | 分隔三項，並嚴格包覆在 <${tagName}>...</${tagName}> 標籤中：
  <${tagName}>${isDirector ? '指令A | 指令B | 指令C' : '選項A | 選項B | 選項C'}</${tagName}>

【劇本名稱】${script?.title || '未命名劇本'}（${script?.genre || '自由題材'}）
【當前場景】${script?.currentScene || '（未設定）'}
【前情提要】${script?.storySummary && script.storySummary.trim() ? script.storySummary.trim() : '（無）'}
【在場人物】
${charBlock}${offstageBlock}
【關鍵線索 / 劇情變數】
${cluesBlock}
【近期對話紀錄】
${transcriptBlock}${excludeBlock}`;
    }

export function parseRefreshedSuggestions(rawText, mode) {
      let text = String(rawText || '').replace(/<thinking>[\s\S]*?<\/thinking>/gi, '').trim();
      if (!text) return [];
      const tagRegex = mode === 'director'
        ? /<director_ideas>([\s\S]*?)<\/director_ideas>/i
        : /<suggestions>([\s\S]*?)<\/suggestions>/i;
      const match = text.match(tagRegex);
      if (match) {
        return splitSuggestionItems(match[1]);
      }
      text = text
        .replace(/```[a-z]*\s*/gi, '')
        .replace(/```/g, '')
        .replace(/<\/?[a-z_]+[^>]*>/gi, '')
        .trim();
      return splitSuggestionItems(text);
    }

export function buildMockRefreshedSuggestions(script, mode, currentOptions = []) {
      const chars = Array.isArray(script?.characters) ? script.characters : [];
      const active = chars.filter(c => c && c.active !== false);
      const offstage = chars.filter(c => c && c.active === false);
      const protag = active[0] || chars[0] || { name: '主角' };
      const npc = active[1] || active[0] || { name: '眼前人物' };
      const sceneRaw = String(script?.currentScene || '目前場景').split(/[・·（(]/)[0].trim() || '目前場景';
      const scene = sceneRaw.slice(0, 12);
      const clues = Array.isArray(script?.clues) ? script.clues : [];
      const clue = (clues[clues.length - 1] || '眼前的異常線索').slice(0, 12);
      const isDirector = mode === 'director';

      const pool = isDirector
        ? [
            offstage[0] ? `讓場外的「${offstage[0].name}」突然傳來緊急訊息或現身` : `讓「${scene}」的照明或通訊突然中斷數秒`,
            `讓 ${npc.name} 在對話中不小心說溜嘴，洩漏關鍵矛盾`,
            `讓「${clue}」在此刻產生意料之外的新異變`,
            `安排一名意想不到的第三者敲響「${scene}」的門`,
            `讓 ${npc.name} 突然改變態度，反過來向 ${protag.name} 提出交換條件`,
            `在「${scene}」角落暴露出一個剛被動過手腳的細節`,
            `把時間壓力瞬間拉緊，現場倒數計時或危機迫近`,
            `讓 ${protag.name} 想起一段與「${clue}」有關的舊日記憶`,
            `讓原本看似無關的配角舉動，暗示幕後另有主使者`
          ]
        : [
            `刻意放慢語氣，試探 ${npc.name} 對「${clue}」的真實反應`,
            `環顧「${scene}」四周死角，檢查是否有人暗中窺伺`,
            `直接點破眼前話語中的矛盾，逼問 ${npc.name} 真正隱情`,
            `不動聲色地靠近桌邊或物件，暗中確認細節真偽`,
            `主動拋出一個假情報，觀察 ${npc.name} 眼神是否出現動搖`,
            `順著 ${npc.name} 的話鋒追問下去，引導對方說出更多線索`,
            `暫時退後半步拉開距離，同時準備應對突發狀況`,
            `「既然如此，關於「${clue}」你打算隱瞞到什麼時候？」`,
            `檢查隨身攜帶的證物或工具，思考下一步切入點`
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

      const fresh = shuffle(pool.filter(item => !existingSet.has(item.trim().toLowerCase())));
      const result = [];
      const seen = new Set();
      for (const item of [...fresh, ...shuffle(pool)]) {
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
        thinking = (thinking ? thinking + '\n' : '') + completeThink[1].trim();
        visible = visible.replace(completeThink[0], '');
      } else {
        const openThinkIdx = visible.search(/<thinking>/i);
        if (openThinkIdx !== -1) {
          const partialThink = visible.slice(openThinkIdx).replace(/^<thinking>/i, '');
          thinking = (thinking ? thinking + '\n' : '') + partialThink.trim();
          visible = visible.slice(0, openThinkIdx);
        }
      }

      // Strip complete or in-progress trailing metadata tags so raw XML never flashes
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
      let clueUpdates = { add: [], update: [] };

      const thinkMatch = content.match(/<thinking>([\s\S]*?)<\/thinking>/i);
      if (thinkMatch) {
        thinking = (thinking ? thinking + '\n' : '') + thinkMatch[1].trim();
        content = content.replace(thinkMatch[0], '').trim();
      }

      const charMatch = content.match(/<new_characters>([\s\S]*?)<\/new_characters>/i);
      if (charMatch) {
        try {
          const jsonText = charMatch[1].trim().replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
          const parsed = JSON.parse(jsonText);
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
                status: String(c.status || '剛登場').trim(),
                traits: String(c.traits || '').trim(),
                motivation: String(c.motivation || '').trim(),
                active: c.active !== false
              }));
          }
        } catch (e) {
          // Ignore malformed character JSON without breaking narrative output
        }
        content = content.replace(charMatch[0], '').trim();
      }

      const updateMatch = content.match(/<character_updates>([\s\S]*?)<\/character_updates>/i);
      if (updateMatch) {
        try {
          const jsonText = updateMatch[1].trim().replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
          const parsed = JSON.parse(jsonText);
          if (Array.isArray(parsed)) {
            characterUpdates = parsed
              .filter(c => c && typeof c.name === 'string' && c.name.trim())
              .map(c => {
                const entry = { name: c.name.trim() };
                const parsedActive = parseOptionalActive(c.active);
                if (typeof parsedActive === 'boolean') {
                  entry.active = parsedActive;
                }
                if (typeof c.status === 'string' && c.status.trim()) {
                  entry.status = c.status.trim().slice(0, 120);
                }
                if (typeof c.outfit === 'string' && c.outfit.trim()) {
                  entry.outfit = c.outfit.trim().slice(0, 300);
                }
                return entry;
              })
              .filter(entry => Boolean(entry.status || entry.outfit || typeof entry.active === 'boolean'));
          }
        } catch (e) {
          // Ignore malformed status update JSON without breaking narrative output
        }
        content = content.replace(updateMatch[0], '').trim();
      }

      const clueMatch = content.match(/<clue_updates>([\s\S]*?)<\/clue_updates>/i);
      if (clueMatch) {
        try {
          const jsonText = clueMatch[1].trim().replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
          const parsed = JSON.parse(jsonText);
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              if (typeof item === 'string' && item.trim()) {
                if (clueUpdates.add.length < 3) clueUpdates.add.push(item.trim().slice(0, 200));
              } else if (item && typeof item === 'object') {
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
          }
        } catch (e) {
          // Ignore malformed clue update JSON without breaking narrative output
        }
        content = content.replace(clueMatch[0], '').trim();
      }

      const dirMatch = content.match(/<director_ideas>([\s\S]*?)<\/director_ideas>/i);
      if (dirMatch) {
        directorIdeas = splitSuggestionItems(dirMatch[1]);
        content = content.replace(dirMatch[0], '').trim();
      }

      const sugMatch = content.match(/<suggestions>([\s\S]*?)<\/suggestions>/i);
      if (sugMatch) {
        suggestions = splitSuggestionItems(sugMatch[1]);
        content = content.replace(sugMatch[0], '').trim();
      }

      // Clean any unclosed trailing tags if stream was stopped early
      content = content.replace(/<(?:thinking|new_characters|character_updates|clue_updates|suggestions|director_ideas)[\s\S]*$/i, '').trim();

      const fb = buildContextualFallbacks(script || getActiveScript());
      if (suggestions.length === 0) suggestions = fb.suggestions;
      if (directorIdeas.length === 0) directorIdeas = fb.directorIdeas;

      return { thinking, content, suggestions, directorIdeas, newCharacters, characterUpdates, clueUpdates };
    }

export function applyClueUpdates(script, clueUpdates) {
      if (!script || !Array.isArray(script.clues) || !clueUpdates || typeof clueUpdates !== 'object') {
        return { added: [], updated: [] };
      }
      const added = [];
      const updated = [];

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
          const subMatches = [];
          script.clues.forEach((c, i) => {
            if (String(c || '').toLowerCase().includes(lower)) subMatches.push(i);
          });
          if (subMatches.length === 1) return subMatches[0];
        }
        return -1;
      };

      if (Array.isArray(clueUpdates.update)) {
        for (const u of clueUpdates.update) {
          const idx = findClueIndex(u?.from);
          const to = String(u?.to || '').trim().slice(0, 200);
          if (idx === -1 || !to || script.clues[idx] === to) continue;
          const dupIdx = script.clues.findIndex((c, i) => i !== idx && String(c || '').trim().toLowerCase() === to.toLowerCase());
          if (dupIdx !== -1) continue;
          const prev = script.clues[idx];
          script.clues[idx] = to;
          updated.push({ index: idx, prev, text: to });
        }
      }

      if (Array.isArray(clueUpdates.add)) {
        for (const rawItem of clueUpdates.add) {
          const text = String(rawItem || '').trim().slice(0, 200);
          if (!text || script.clues.length >= 100) continue;
          const exists = script.clues.some(c => String(c || '').trim().toLowerCase() === text.toLowerCase());
          if (exists) continue;
          script.clues.push(text);
          added.push({ index: script.clues.length - 1, text });
        }
      }

      return { added, updated };
    }

