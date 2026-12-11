// Built-in offline mock thinking & typewriter streaming provider
import { appState, runtime } from '../state.js';

export function generateMockThinkingAndReply(script, latestMsg, { updateStreamingDraft = () => {} } = {}) {
  return new Promise(resolve => {
    setTimeout(() => {
      const activeChars = script.characters.filter(c => c.active);
      const npc = activeChars.length > 1 ? activeChars[1] : (activeChars[0] || { name: '神秘人', role: '見證者', traits: '冷靜克制', status: '屏息凝神', motivation: '隱藏著關鍵秘密' });
      const protag = activeChars[0] || { name: '主角', role: '探索者' };
      const clue = script.clues.length > 0 ? script.clues[Math.floor(Math.random() * script.clues.length)] : '眼前尚未解開的謎團';
      const inputText = latestMsg ? latestMsg.content : '自動推進劇情';
      const isDirector = latestMsg && latestMsg.role === 'director';

      const thinking = [
        `【意圖解析】收到${isDirector ? '導演指令' : '角色行動'}：「${inputText.slice(0, 48)}${inputText.length > 48 ? '…' : ''}」。`,
        `【場景與人物校驗】當前場景為「${script.currentScene}」，在場人物共 ${activeChars.length} 位（${activeChars.map(c => c.name).join('、') || '無'}）。`,
        `【角色動機推演】${npc.name} 目前狀態為「${npc.status || '警戒'}」，依據其性格（${npc.traits || '謹慎'}），不會立刻全盤托出，但會對「${clue}」產生細微反應。`,
        `【節奏設計】承接上一輪張力，透過感官細節與對話推進一小步真相，並在結尾留出三個不同維度的抉擇。`
      ].join('\n');

      const turnVariant = (Array.isArray(script.messages) ? script.messages.length : 0) % 3;
      const traitHint = npc.traits ? npc.traits.slice(0, 14) : '審慎克制';
      let content = '';
      if (isDirector) {
        const directorTemplates = [
          `空氣彷彿隨之一沉。在「${script.currentScene}」的微光下，局勢依照你的編排悄然轉折。\n\n${npc.name}停下手中的動作，神色明顯緊繃了幾分。對方望向你，聲音壓得極低：「你果然已經察覺到了……關於**${clue}**，其實遠比表面上更棘手。」\n\n話音未落，門外傳來一陣細微卻不容忽視的腳步聲，彷彿有人正朝這裡逼近。`,
          `隨著你的導演調度，「${script.currentScene}」的節奏驟然加快。\n\n${npc.name}微微偏過頭，目光停在**${clue}**上，語氣裡透出一絲少見的遲疑：「我原本不打算現在就說出來，但既然局面已經走到這一步，有些真相不能再瞞著你了。」`,
          `現場氣氛在瞬間改變。${npc.name}下意識收緊了指尖，帶著一貫「${traitHint}」的神情低聲提醒：「注意周遭，跟**${clue}**有關的人可能比我們預想的更早到了。」`
        ];
        content = directorTemplates[turnVariant];
      } else {
        const actionTemplates = [
          `聽見你的舉動後，**${script.currentScene}** 裡短暫陷入了幾秒鐘的靜默。\n\n${npc.name}沒有立刻回答，先確認了四周的動靜，才帶著一貫「${traitHint}」的神情開口：「你的直覺比我想像得敏銳。沒錯，剛才提到的**${clue}**，正是整件事最關鍵的缺口。」\n\n對方向前傾身半寸，將一枚不起眼的物件輕輕推到你面前：「如果我們不在天亮前做出決定，這條線索很快就會徹底斷掉。」`,
          `你的反應讓${npc.name}略微一怔，隨即神色轉為凝重。\n\n「看來你已經把線索串起來了。」${npc.name}指尖輕點桌面，目光掃過**${clue}**，「不過這裡不是久留之地，對方留下的破綻恐怕另有用意，我們得決定先追查源頭，還是先設法脫身。」`,
          `在「${script.currentScene}」的靜謐裡，${npc.name}靜靜聽完你的話，沉默片刻後才緩緩開口：「這一步確實冒險，但也許是目前唯一能逼出真相的辦法。」\n\n對方收起方才的試探，語氣明顯坦率了許多：「關於**${clue}**，我手邊還有一份還沒驗證的細節，現在可以一起核對。」`
        ];
        content = actionTemplates[turnVariant];
      }

      const suggestions = [
        `進一步追問 ${npc.name} 關於「${clue.slice(0, 12)}」的真正隱情`,
        '檢查對方遞過來的物品，同時留意暗處的異響',
        '暫時按兵不動，試探對方是否有所隱瞞'
      ];
      const offstage = script.characters.find(c => !c.active);
      const directorIdeas = [
        offstage ? `讓場外的「${offstage.name}」突然帶著新消息現身` : `讓「${script.currentScene.slice(0, 12)}」突然發生停電或異變`,
        `讓 ${npc.name} 的立場出現反轉，透露一段隱藏往事`,
        `讓新角色「神秘訪客」帶著與「${clue.slice(0, 10)}」相關的物件登場`
      ];

      // Mock engine: if user mentions introducing a new character in quotes (e.g. 新角色「XXX」 or 登場), auto-register them
      let newCharacters = [];
      const introMatch = inputText.match(/(?:新角色|新人物|登場|出現|進來)[^「『"']*[「『"']([^」』"']{1,12})[」』"']/);
      if (introMatch) {
        const newName = introMatch[1].trim();
        if (newName && !script.characters.some(c => c.name === newName)) {
          newCharacters.push({
            avatar: '✨',
            name: newName,
            role: '新登場人物',
            status: '剛步入現場、神情莫測',
            traits: '行蹤神祕、言辭精練',
            motivation: '因當前事件而被吸引至此，立場尚未明朗',
            active: true
          });
          content += `\n\n就在此刻，門扉輕響——一位名為**${newName}**的新身影走進了視線之中，令現場的氣氛再度微妙地變化。`;
        }
      }

      // Mock engine: simulate dynamic status / emotion shift & presence changes when enabled
      let characterUpdates = [];
      if (appState.aiConfig?.autoUpdateCharacterStatus !== false) {
        if (npc && npc.id && !npc.statusLocked) {
          const statusPool = [
            '神情微變，戒備中透出一絲動搖',
            '壓低嗓音，神色比剛才更為凝重',
            '目光微閃，似乎正在暗自權衡利弊',
            '呼吸略顯緊促，對眼前的線索格外在意'
          ];
          let idx = (Array.isArray(script.messages) ? script.messages.length : 0) % statusPool.length;
          if (statusPool[idx] === npc.status) {
            idx = (idx + 1) % statusPool.length;
          }
          const updateItem = { name: npc.name, status: statusPool[idx] };
          const msgCount = Array.isArray(script.messages) ? script.messages.length : 0;
          if (msgCount % 2 === 0 && npc.outfit && !/略顯凌亂|沾染雨氣/.test(npc.outfit)) {
            updateItem.outfit = `${npc.outfit}（衣角略顯凌亂）`;
          }
          if (activeChars.length > 1 && /(?:離開|離場|退下|告辭)/.test(inputText)) {
            updateItem.active = false;
          }
          characterUpdates.push(updateItem);
        }
        if (offstage && inputText.includes(offstage.name)) {
          characterUpdates.push({ name: offstage.name, active: true, status: '剛踏入現場、神情莫測' });
        }
      }

      // Mock engine: simulate dynamic clue / plot variable update when enabled
      let clueUpdates = { add: [], update: [] };
      if (appState.aiConfig?.autoUpdateClues !== false && Array.isArray(script.clues)) {
        const pendingClue = script.clues.find(c => typeof c === 'string' && c.includes('尚未取得'));
        if (pendingClue) {
          clueUpdates.update.push({
            from: pendingClue,
            to: pendingClue.replace('尚未取得', '已有新線索指向其下落')
          });
        } else if (script.clues.length < 5) {
          const candidate = `暗處的第三者似乎也盯上了「${clue.slice(0, 12)}」`;
          if (!script.clues.includes(candidate)) {
            clueUpdates.add.push(candidate);
          }
        }
      }

      // Smooth typewriter streaming simulation for offline mock mode
      updateStreamingDraft({ model: '模擬引擎', thinking, content: '', statusText: '' });
      let cursor = 0;
      const step = () => {
        if (runtime.activeAbortController && runtime.activeAbortController.signal.aborted) {
          resolve({ thinking, content: content.slice(0, Math.max(cursor, 20)), suggestions, directorIdeas, newCharacters, characterUpdates, clueUpdates, usedModel: '模擬引擎' });
          return;
        }
        cursor = Math.min(content.length, cursor + 8);
        updateStreamingDraft({ model: '模擬引擎', thinking, content: content.slice(0, cursor), statusText: '' });
        if (cursor < content.length) {
          setTimeout(step, 26);
        } else {
          resolve({ thinking, content, suggestions, directorIdeas, newCharacters, characterUpdates, clueUpdates, usedModel: '模擬引擎' });
        }
      };
      step();
    }, 280);
  });
}

