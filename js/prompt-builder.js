// System prompt builder and AI output / streaming preview parser
import { appState, getActiveScript } from './state.js';

export function buildSystemPrompt(script) {
      const activeChars = script.characters.filter(c => c.active);
      const inactiveChars = script.characters.filter(c => !c.active);
      const charBlock = activeChars.length > 0
        ? activeChars.map(c => `- ${c.name}（${c.role}）| 狀態：${c.status} | 性格：${c.traits} | 動機：${c.motivation}`).join('\n')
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
      const lockedNames = script.characters.filter(c => c.statusLocked).map(c => c.name);
      const statusUpdateRule = autoStatus
        ? `\n4. 若本輪劇情推進後，既有角色（特別是在場人物）的「當前狀態或情緒」發生了變化，請在正文後附加 <character_updates>[{"name":"角色名","status":"更新後的簡短狀態與情緒（約15字內）"}]</character_updates>（必須為合法 JSON 陣列；僅列出本輪確實有變化的既有角色，若無變化則省略此標籤${lockedNames.length > 0 ? `；以下角色已鎖定狀態請勿更新：${lockedNames.join('、')}` : ''}）。\n5. `
        : '\n4. ';

      return `你是一位頂尖的互動文字劇本主持人（GM）與小說作家。請嚴格根據以下即時劇本設定與人物狀態推進故事。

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
1. 請先用 <thinking>...</thinking> 標籤寫下你的幕後思考（分析玩家意圖、各角色此刻的內心動機、如何呼應設定與線索、安排戲劇張力）。
2. 在 </thinking> 之後，直接輸出沉浸式正文劇情（繁體中文），${lengthRule}。
3. 若本輪劇情中出現了「目前人物清單中尚未收錄的新登場具名角色」，請在正文後附加 <new_characters>[{"name":"角色名","avatar":"適合的單一Emoji","role":"身分定位","status":"當前狀態與情緒","traits":"性格特徵與說話風格","motivation":"背景與動機","active":true}]</new_characters>（必須為合法 JSON 陣列；若無新角色則省略此標籤）。${statusUpdateRule}最後「務必」附上以下兩組最新靈感標籤（緊扣本輪剛發生的劇情與人物，不可重複舊選項）：
   - <suggestions>玩家行動選項一 | 玩家行動選項二 | 玩家行動選項三</suggestions>
   - <director_ideas>導演幕後轉折靈感一 | 導演節奏或新事件靈感二 | 導演角色互動或伏筆靈感三</director_ideas>`;
    }

export function splitSuggestionItems(raw) {
      return String(raw || '')
        .split(/[|｜\n]+/)
        .map(s => s.replace(/^[\s\-*•✦🎬\d.、)]+/, '').trim())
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
      visible = visible.replace(/<(?:new_characters|character_updates|suggestions|director_ideas)[\s\S]*$/i, '').trim();
      return { thinking: thinking.trim(), content: visible };
    }

export function parseAiOutput(rawText, externalReasoning = '', script = null) {
      let thinking = externalReasoning || '';
      let content = rawText || '';
      let suggestions = [];
      let directorIdeas = [];
      let newCharacters = [];
      let characterUpdates = [];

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
              .filter(c => c && typeof c.name === 'string' && c.name.trim() && typeof c.status === 'string' && c.status.trim())
              .map(c => ({
                name: c.name.trim(),
                status: c.status.trim().slice(0, 120)
              }));
          }
        } catch (e) {
          // Ignore malformed status update JSON without breaking narrative output
        }
        content = content.replace(updateMatch[0], '').trim();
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
      content = content.replace(/<(?:thinking|new_characters|character_updates|suggestions|director_ideas)[\s\S]*$/i, '').trim();

      const fb = buildContextualFallbacks(script || getActiveScript());
      if (suggestions.length === 0) suggestions = fb.suggestions;
      if (directorIdeas.length === 0) directorIdeas = fb.directorIdeas;

      return { thinking, content, suggestions, directorIdeas, newCharacters, characterUpdates };
    }

