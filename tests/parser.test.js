import test from 'node:test';
import assert from 'node:assert/strict';
import {
  splitSuggestionItems,
  extractLiveStreamPreview,
  parseAiOutput,
  buildSystemPrompt,
  buildRefreshSuggestionsPrompt,
  parseRefreshedSuggestions,
  buildMockRefreshedSuggestions,
  applyClueUpdates
} from '../js/prompt-builder.js';
import { normalizeClaudeMessages } from '../js/providers/claude.js';
import { normalizeGeminiContents } from '../js/providers/gemini.js';
import { DEFAULT_SCRIPTS, appState } from '../js/state.js';

test('splitSuggestionItems handles pipes, full-width pipes, newlines, and bullets', () => {
  const res = splitSuggestionItems('1. 檢查懷錶 | 2. 追問線索｜- 觀察窗外\n4. 多餘的第四項');
  assert.deepEqual(res, ['檢查懷錶', '追問線索', '觀察窗外']);
});

test('splitSuggestionItems falls back to label-prefix, inline numbering, and semicolon splitting without pipes', () => {
  const copiedPrefixes =
    '導演節奏或新事件靈感一：停電十秒讓閣樓陷入漆黑。導演角色互動或伏筆靈感二：蘇晚晴下意識護住手腕燙傷。導演幕後轉折靈感三：門外傳來霍克警長的急促敲門聲。';
  assert.deepEqual(splitSuggestionItems(copiedPrefixes), [
    '停電十秒讓閣樓陷入漆黑',
    '蘇晚晴下意識護住手腕燙傷',
    '門外傳來霍克警長的急促敲門聲'
  ]);

  const inlineNumbered = '1. 試探蘇晚晴對 12.5 號檔案室的反應 2. 用放大鏡檢查焦黑懷錶 3. 推開百葉窗觀察街角';
  assert.deepEqual(splitSuggestionItems(inlineNumbered), [
    '試探蘇晚晴對 12.5 號檔案室的反應',
    '用放大鏡檢查焦黑懷錶',
    '推開百葉窗觀察街角'
  ]);

  const semicolons = '先按兵不動觀察對方表情；詢問兄長最後出現的地點；遞出熱咖啡緩和氣氛。';
  assert.deepEqual(splitSuggestionItems(semicolons), [
    '先按兵不動觀察對方表情',
    '詢問兄長最後出現的地點',
    '遞出熱咖啡緩和氣氛'
  ]);
});

test('extractLiveStreamPreview hides incomplete trailing metadata tags while streaming', () => {
  const raw = '<thinking>角色正在猶豫</thinking>雨水拍打著窗戶。<new_characters>[{"name":"夜鶯"';
  const live = extractLiveStreamPreview(raw, '');
  assert.equal(live.thinking, '角色正在猶豫');
  assert.equal(live.content, '雨水拍打著窗戶。');
});

test('extractLiveStreamPreview extracts in-progress thinking before closing tag arrives', () => {
  const raw = '<thinking>正在分析蘇晚晴的動機...';
  const live = extractLiveStreamPreview(raw, '');
  assert.equal(live.thinking, '正在分析蘇晚晴的動機...');
  assert.equal(live.content, '');
});

test('parseAiOutput extracts thinking, new_characters JSON, suggestions, and director_ideas', () => {
  const sampleScript = structuredClone(DEFAULT_SCRIPTS[0]);
  const raw = `<thinking>分析局勢與衝突</thinking>
門外傳來一聲輕響，一名陌生的女子走了進來。
<new_characters>
\`\`\`json
[{"name":"夜鶯","avatar":"🦉","role":"情報販子","status":"警戒","traits":"語氣冰冷","motivation":"出售檔案館密鑰","active":true}]
\`\`\`
</new_characters>
<suggestions>試探夜鶯的來意 | 檢查她手裡的信封 | 保持沉默觀察</suggestions>
<director_ideas>讓燈光突然熄滅 | 讓霍克警長破門而入 | 揭示懷錶背後的暗格</director_ideas>`;

  const parsed = parseAiOutput(raw, '', sampleScript);
  assert.equal(parsed.thinking, '分析局勢與衝突');
  assert.equal(parsed.content, '門外傳來一聲輕響，一名陌生的女子走了進來。');
  assert.equal(parsed.newCharacters.length, 1);
  assert.equal(parsed.newCharacters[0].name, '夜鶯');
  assert.equal(parsed.newCharacters[0].avatar, '🦉');
  assert.deepEqual(parsed.suggestions, ['試探夜鶯的來意', '檢查她手裡的信封', '保持沉默觀察']);
  assert.deepEqual(parsed.directorIdeas, ['讓燈光突然熄滅', '讓霍克警長破門而入', '揭示懷錶背後的暗格']);
});

test('parseAiOutput tolerates malformed new_characters JSON and generates contextual fallbacks', () => {
  const sampleScript = structuredClone(DEFAULT_SCRIPTS[0]);
  const raw = '正文內容正常輸出。<new_characters>{broken json</new_characters>';
  const parsed = parseAiOutput(raw, '', sampleScript);
  assert.equal(parsed.content, '正文內容正常輸出。');
  assert.deepEqual(parsed.newCharacters, []);
  assert.equal(parsed.suggestions.length, 3);
  assert.equal(parsed.directorIdeas.length, 3);
});

test('buildSystemPrompt injects scene, characters, clues, and storySummary', () => {
  const script = structuredClone(DEFAULT_SCRIPTS[0]);
  script.storySummary = '林默與蘇晚晴已經確認懷錶來自檔案館焚化爐。';
  const prompt = buildSystemPrompt(script);
  assert.match(prompt, /雨夜檔案：霧都偵探社/);
  assert.match(prompt, /前情提要/);
  assert.match(prompt, /林默與蘇晚晴已經確認懷錶來自檔案館焚化爐/);
  assert.match(prompt, /<new_characters>/);
  assert.match(prompt, /<director_ideas>/);
});

test('normalizeClaudeMessages merges consecutive same-role turns and ensures leading user turn', () => {
  const normalized = normalizeClaudeMessages([
    { role: 'ai', content: '開場白' },
    { role: 'user', content: '我推開門' },
    { role: 'director', content: '讓氣氛更緊張' },
    { role: 'ai', content: '門後一片漆黑' }
  ]);
  assert.equal(normalized[0].role, 'user');
  assert.equal(normalized.length, 5);
  assert.equal(normalized[4].role, 'user');
  assert.match(normalized[2].content, /我推開門/);
  assert.match(normalized[2].content, /\[導演指令\] 讓氣氛更緊張/);
});

test('normalizeClaudeMessages preserves the leading assistant turn with a bridge user turn when older history exists', () => {
  const normalized = normalizeClaudeMessages([
    { role: 'ai', content: '視窗外最舊的一段劇情，應該被保留' },
    { role: 'user', content: '我推開門' },
    { role: 'ai', content: '門後一片漆黑' }
  ], true);
  assert.equal(normalized[0].role, 'user');
  assert.match(normalized[0].content, /前文延續段落/);
  assert.equal(normalized[1].role, 'assistant');
  assert.match(normalized[1].content, /視窗外最舊的一段劇情/);
});

test('normalizeClaudeMessages keeps the first assistant turn when there is no older history', () => {
  const normalized = normalizeClaudeMessages([
    { role: 'ai', content: '開場白' },
    { role: 'user', content: '我推開門' }
  ], false);
  assert.equal(normalized[0].role, 'user');
  assert.match(normalized[1].content, /開場白/);
});

test('extractLiveStreamPreview strips incomplete trailing character_updates tag during streaming', () => {
  const raw = '老馬修握緊手中的煤油燈。<character_updates>[{"name":"老馬修","status":"神情緊繃';
  const live = extractLiveStreamPreview(raw, '');
  assert.equal(live.content, '老馬修握緊手中的煤油燈。');
});

test('parseAiOutput parses character_updates JSON, preserves compound ZWJ emojis, and tolerates broken JSON', () => {
  const sampleScript = structuredClone(DEFAULT_SCRIPTS[0]);
  const raw = `正文推進一段。
<new_characters>[{"name":"太空醫生","avatar":"🧑‍⚕️","role":"軍醫","status":"專注","active":true}]</new_characters>
<character_updates>
\`\`\`json
[{"name":"蘇晚晴","status":"眼神動搖、壓低嗓音"},{"name":"林默","status":"保持冷靜但提高警覺"}]
\`\`\`
</character_updates>
<suggestions>A | B | C</suggestions>
<director_ideas>D | E | F</director_ideas>`;

  const parsed = parseAiOutput(raw, '', sampleScript);
  assert.equal(parsed.content, '正文推進一段。');
  assert.equal(parsed.newCharacters[0].avatar, '🧑‍⚕️');
  assert.deepEqual(parsed.characterUpdates, [
    { name: '蘇晚晴', status: '眼神動搖、壓低嗓音' },
    { name: '林默', status: '保持冷靜但提高警覺' }
  ]);

  const broken = parseAiOutput('正文正常。<character_updates>{not valid</character_updates>', '', sampleScript);
  assert.equal(broken.content, '正文正常。');
  assert.deepEqual(broken.characterUpdates, []);
});

test('buildSystemPrompt respects autoUpdateCharacterStatus toggle and lists locked characters', () => {
  const script = structuredClone(DEFAULT_SCRIPTS[0]);
  script.characters[1].statusLocked = true;
  const prev = appState.aiConfig.autoUpdateCharacterStatus;

  try {
    appState.aiConfig.autoUpdateCharacterStatus = true;
    const enabledPrompt = buildSystemPrompt(script);
    assert.match(enabledPrompt, /<character_updates>/);
    assert.match(enabledPrompt, /以下角色已鎖定狀態與服裝請勿更新：蘇晚晴/);

    appState.aiConfig.autoUpdateCharacterStatus = false;
    const disabledPrompt = buildSystemPrompt(script);
    assert.doesNotMatch(disabledPrompt, /<character_updates>/);
  } finally {
    appState.aiConfig.autoUpdateCharacterStatus = prev;
  }
});

test('extractLiveStreamPreview strips incomplete trailing clue_updates tag during streaming', () => {
  const raw = '在暗格裡找到了一把生鏽的黃銅鑰匙。<clue_updates>{"add":["黃銅鑰匙"';
  const live = extractLiveStreamPreview(raw, '');
  assert.equal(live.content, '在暗格裡找到了一把生鏽的黃銅鑰匙。');
});

test('parseAiOutput parses clue_updates JSON (object, array, and malformed)', () => {
  const sampleScript = structuredClone(DEFAULT_SCRIPTS[0]);
  const raw = `門鎖應聲而開。
<clue_updates>
\`\`\`json
{"add":["閣樓地板下的密信"],"update":[{"from":"鐘錶公會地下室鑰匙（尚未取得）","to":"鐘錶公會地下室鑰匙（已取得）"}]}
\`\`\`
</clue_updates>
<suggestions>A | B | C</suggestions>
<director_ideas>D | E | F</director_ideas>`;

  const parsed = parseAiOutput(raw, '', sampleScript);
  assert.equal(parsed.content, '門鎖應聲而開。');
  assert.deepEqual(parsed.clueUpdates, {
    add: ['閣樓地板下的密信'],
    update: [{ from: '鐘錶公會地下室鑰匙（尚未取得）', to: '鐘錶公會地下室鑰匙（已取得）' }]
  });

  const arrayForm = parseAiOutput('文字。<clue_updates>["新證物A",{"from":"1","to":"更新後1"}]</clue_updates>', '', sampleScript);
  assert.deepEqual(arrayForm.clueUpdates, {
    add: ['新證物A'],
    update: [{ from: '1', to: '更新後1' }]
  });

  const broken = parseAiOutput('文字。<clue_updates>{broken</clue_updates>', '', sampleScript);
  assert.equal(broken.content, '文字。');
  assert.deepEqual(broken.clueUpdates, { add: [], update: [] });
});

test('buildSystemPrompt respects autoUpdateClues toggle', () => {
  const script = structuredClone(DEFAULT_SCRIPTS[0]);
  const prev = appState.aiConfig.autoUpdateClues;
  try {
    appState.aiConfig.autoUpdateClues = true;
    assert.match(buildSystemPrompt(script), /<clue_updates>/);
    appState.aiConfig.autoUpdateClues = false;
    assert.doesNotMatch(buildSystemPrompt(script), /<clue_updates>/);
  } finally {
    appState.aiConfig.autoUpdateClues = prev;
  }
});

test('applyClueUpdates updates exact/index/substring matches and deduplicates additions', () => {
  const script = {
    clues: [
      '停在 12:07 的黃銅懷錶',
      '鐘錶公會地下室鑰匙（尚未取得）',
      '失蹤者皆曾修繕「聖鐘樓大鐘」'
    ]
  };

  const res = applyClueUpdates(script, {
    update: [
      { from: '鐘錶公會地下室鑰匙（尚未取得）', to: '鐘錶公會地下室鑰匙（已取得）' },
      { from: '1', to: '停在 12:07 的黃銅懷錶（背面刻有縮寫）' },
      { from: '聖鐘樓大鐘', to: '失蹤者皆曾修繕「聖鐘樓大鐘」（確認為關鍵現場）' },
      { from: '不存在的線索', to: '應忽略' }
    ],
    add: [
      '停在 12:07 的黃銅懷錶（背面刻有縮寫）', // duplicate after update -> skipped
      '焚化爐裡的焦黑藍圖殘片'
    ]
  });

  assert.equal(res.updated.length, 3);
  assert.equal(res.added.length, 1);
  assert.deepEqual(script.clues, [
    '停在 12:07 的黃銅懷錶（背面刻有縮寫）',
    '鐘錶公會地下室鑰匙（已取得）',
    '失蹤者皆曾修繕「聖鐘樓大鐘」（確認為關鍵現場）',
    '焚化爐裡的焦黑藍圖殘片'
  ]);
});

test('buildSystemPrompt injects appearance, physique, and outfit and omits empty fields', () => {
  const script = {
    title: '測試',
    genre: '懸疑',
    currentScene: '碼頭',
    worldview: '測試世界觀',
    styleRules: '簡潔',
    storySummary: '',
    clues: [],
    characters: [
      {
        id: 'c1',
        name: '老馬修',
        role: '守夜人',
        appearance: '花白絡腮鬍、左眼微翳',
        physique: '175 cm・佝僂卻結實',
        outfit: '油布雨衣、提著銅煤油燈',
        status: '警戒中',
        traits: '沉默寡言',
        motivation: '守住碼頭秘密',
        active: true
      },
      {
        id: 'c2',
        name: '路人甲',
        role: '水手',
        appearance: '',
        physique: '',
        outfit: '',
        status: '旁觀',
        traits: '',
        motivation: '',
        active: true
      }
    ]
  };
  const prompt = buildSystemPrompt(script);
  assert.match(prompt, /外觀：花白絡腮鬍、左眼微翳/);
  assert.match(prompt, /身材：175 cm・佝僂卻結實/);
  assert.match(prompt, /服裝：油布雨衣、提著銅煤油燈/);
  assert.match(prompt, /### 路人甲（水手）\n- 現場狀態：狀態：旁觀$/m);
});

test('parseAiOutput extracts appearance, physique, outfit on new_characters and outfit-only character_updates', () => {
  const sampleScript = structuredClone(DEFAULT_SCRIPTS[0]);
  const raw = `暴雨傾盆而下。
<new_characters>[{"name":"夜鶯","avatar":"🦉","role":"情報販子","appearance":"銀色短髮、右耳戴單邊銀環","physique":"168 cm・纖瘦靈敏","outfit":"黑色皮夾克與作戰靴","status":"冷眼旁觀","traits":"語速偏快","motivation":"兜售密鑰","active":true}]</new_characters>
<character_updates>[{"name":"蘇晚晴","outfit":"換上乾燥的羊毛披肩，風衣掛在門邊"},{"name":"林默","status":"收起咖啡杯、起身走近","outfit":"外套肩頭微微沾濕"}]</character_updates>
<suggestions>A | B | C</suggestions>
<director_ideas>D | E | F</director_ideas>`;

  const parsed = parseAiOutput(raw, '', sampleScript);
  assert.equal(parsed.newCharacters[0].appearance, '銀色短髮、右耳戴單邊銀環');
  assert.equal(parsed.newCharacters[0].physique, '168 cm・纖瘦靈敏');
  assert.equal(parsed.newCharacters[0].outfit, '黑色皮夾克與作戰靴');
  assert.deepEqual(parsed.characterUpdates, [
    { name: '蘇晚晴', outfit: '換上乾燥的羊毛披肩，風衣掛在門邊' },
    { name: '林默', status: '收起咖啡杯、起身走近', outfit: '外套肩頭微微沾濕' }
  ]);
});

test('buildSystemPrompt injects handoff continuity sync on model switch or fallback only', () => {
  const script = structuredClone(DEFAULT_SCRIPTS[0]);
  script.messages.push({
    id: 'm-102',
    role: 'ai',
    usedModel: 'gemini-3.5-flash-lite',
    content: '林默握緊手中的銅鑰匙，看向門外逐漸逼近的黑影。'
  });

  // Same model, no fallback -> no handoff block
  const sameModelPrompt = buildSystemPrompt(script, { targetModel: 'gemini-3.5-flash-lite', isFallback: false });
  assert.doesNotMatch(sameModelPrompt, /無縫接續校驗/);

  // Different model (manual switch) -> handoff block injected with clues, scene, statuses, and excerpt
  const switchedPrompt = buildSystemPrompt(script, { targetModel: 'claude-sonnet-5-5' });
  assert.match(switchedPrompt, /無縫接續校驗/);
  assert.match(switchedPrompt, /由「gemini-3\.5-flash-lite」切換至「claude-sonnet-5-5」/);
  assert.match(switchedPrompt, /停在 12:07 的黃銅懷錶/);
  assert.match(switchedPrompt, /林默（狀態：警覺、剛泡好黑咖啡；服裝：深灰毛呢馬甲/);
  assert.match(switchedPrompt, /林默握緊手中的銅鑰匙/);

  // Auto-fallback even when previous message has no usedModel -> handoff block injected
  const scriptNoPrevModel = structuredClone(DEFAULT_SCRIPTS[0]);
  const fallbackPrompt = buildSystemPrompt(scriptNoPrevModel, { targetModel: 'gemini-3.6-flash', isFallback: true });
  assert.match(fallbackPrompt, /無縫接續校驗/);
  assert.match(fallbackPrompt, /由「先前模型」切換至「gemini-3\.6-flash」/);
});

test('normalizeGeminiContents merges consecutive same-role turns and ensures leading user turn', () => {
  const normalized = normalizeGeminiContents([
    { role: 'ai', content: '開場敘述' },
    { role: 'user', content: '我靠近查看' },
    { role: 'director', content: '讓他突然回頭' },
    { role: 'ai', content: '他猛然轉身' }
  ], true);
  assert.equal(normalized[0].role, 'user');
  assert.equal(normalized[1].role, 'model');
  assert.equal(normalized[2].role, 'user');
  assert.match(normalized[2].parts[0].text, /我靠近查看/);
  assert.match(normalized[2].parts[0].text, /\[導演指令\] 讓他突然回頭/);
  assert.equal(normalized[3].role, 'model');
});

test('parseAiOutput extracts active presence booleans from character_updates including active-only entries', () => {
  const sampleScript = structuredClone(DEFAULT_SCRIPTS[0]);
  const raw = `門扉合上，眾人各自散去。
<character_updates>[{"name":"法蘭西絲卡","active":false},{"name":"希爾薇婭","active":"true","status":"悄然現身"}]</character_updates>
<suggestions>A | B | C</suggestions>
<director_ideas>D | E | F</director_ideas>`;

  const parsed = parseAiOutput(raw, '', sampleScript);
  assert.deepEqual(parsed.characterUpdates, [
    { name: '法蘭西絲卡', active: false },
    { name: '希爾薇婭', active: true, status: '悄然現身' }
  ]);
});

test('buildRefreshSuggestionsPrompt builds distinct action and director prompts with exclusion list', () => {
  const script = structuredClone(DEFAULT_SCRIPTS[0]);
  const actionPrompt = buildRefreshSuggestionsPrompt(
    script,
    'action',
    ['用放大鏡檢視焦黑的黃銅懷錶背面是否有刻字', '先走到窗邊確認樓下街角是否有人跟蹤蘇晚晴']
  );
  assert.match(actionPrompt, /雨夜檔案：霧都偵探社/);
  assert.match(actionPrompt, /玩家角色/);
  assert.match(actionPrompt, /<suggestions>/);
  assert.match(actionPrompt, /目前已有選項（請避開重複/);
  assert.match(actionPrompt, /用放大鏡檢視焦黑的黃銅懷錶背面是否有刻字/);

  const directorPrompt = buildRefreshSuggestionsPrompt(
    script,
    'director',
    ['讓閣樓外的煤氣街燈突然熄滅']
  );
  assert.match(directorPrompt, /幕後導演/);
  assert.match(directorPrompt, /<director_ideas>/);
  assert.match(directorPrompt, /讓閣樓外的煤氣街燈突然熄滅/);
});

test('parseRefreshedSuggestions handles tagged output with thinking and untagged fallback', () => {
  const tagged = `<thinking>避免重複舊選項，改從證物與心理試探切入</thinking>
<suggestions>故意把懷錶推回她面前試探反應 | 詢問焚化爐密室的門禁鑰匙去向 | 觀察她手套邊緣是否沾有灰燼</suggestions>`;
  assert.deepEqual(parseRefreshedSuggestions(tagged, 'action'), [
    '故意把懷錶推回她面前試探反應',
    '詢問焚化爐密室的門禁鑰匙去向',
    '觀察她手套邊緣是否沾有灰燼'
  ]);

  const untaggedDirector = '1. 讓樓下突然傳來警笛聲\n2. 讓蘇晚晴手機亮起未接來電\n3. 讓窗外閃電照亮對面屋頂的人影';
  assert.deepEqual(parseRefreshedSuggestions(untaggedDirector, 'director'), [
    '讓樓下突然傳來警笛聲',
    '讓蘇晚晴手機亮起未接來電',
    '讓窗外閃電照亮對面屋頂的人影'
  ]);
});

test('buildMockRefreshedSuggestions returns 3 unique items avoiding currentOptions for both modes', () => {
  const script = structuredClone(DEFAULT_SCRIPTS[0]);
  const existingAction = [
    '刻意放慢語氣，試探 蘇晚晴 對「停在 12:07 的黃銅」的真實反應',
    '環顧「23:15」四周死角，檢查是否有人暗中窺伺',
    '直接點破眼前話語中的矛盾，逼問 蘇晚晴 真正隱情'
  ];
  const refreshedAction = buildMockRefreshedSuggestions(script, 'action', existingAction);
  assert.equal(refreshedAction.length, 3);
  assert.equal(new Set(refreshedAction).size, 3);
  refreshedAction.forEach(item => {
    assert.ok(item.trim().length > 0);
    assert.ok(!existingAction.includes(item));
  });

  const existingDirector = [
    '讓 蘇晚晴 在對話中不小心說溜嘴，洩漏關鍵矛盾',
    '安排一名意想不到的第三者敲響「23:15」的門'
  ];
  const refreshedDirector = buildMockRefreshedSuggestions(script, 'director', existingDirector);
  assert.equal(refreshedDirector.length, 3);
  assert.equal(new Set(refreshedDirector).size, 3);
  refreshedDirector.forEach(item => {
    assert.ok(item.trim().length > 0);
    assert.ok(!existingDirector.includes(item));
  });
});

test('buildSystemPrompt reminds first-person protagonist outfit update unless locked', () => {
  const script = {
    title: '換裝測試',
    genre: '現代',
    currentScene: '試衣間',
    worldview: '測試世界觀',
    styleRules: '第一人稱視角',
    storySummary: '',
    clues: [],
    characters: [
      { id: 'c1', name: '林夜', role: '主角', status: '平常', outfit: '白色T恤', active: true, statusLocked: false }
    ],
    messages: []
  };
  const promptUnlocked = buildSystemPrompt(script);
  assert.match(promptUnlocked, /第一人稱「我」/);
  assert.match(promptUnlocked, /林夜/);

  script.characters[0].statusLocked = true;
  const promptLocked = buildSystemPrompt(script);
  assert.doesNotMatch(promptLocked, /第一人稱「我」/);
});

test('buildSystemPrompt tags protagonist, injects location, and enforces spatial consistency in thinking', () => {
  const script = {
    title: '雨夜公館',
    scene: '大廳',
    background: '暴雨夜',
    style: '懸疑',
    clues: [],
    characters: [
      { id: 'c0', name: '林夜', role: '主角', outfit: '黑風衣', location: '壁爐右側沙發', status: '警戒', active: true },
      { id: 'c1', name: '蘇晚', role: '訪客', outfit: '米色毛衣', location: '樓梯口（距主角約五步）', status: '猶豫', active: true }
    ]
  };
  const prompt = buildSystemPrompt(script, { autoUpdateCharacterStatus: true, autoUpdateClues: false });
  assert.match(prompt, /林夜【主角／玩家】/);
  assert.match(prompt, /位置：壁爐右側沙發/);
  assert.match(prompt, /位置：樓梯口（距主角約五步）/);
  assert.match(prompt, /核對所有在場角色的精確位置與相對距離/);
});

test('parseAiOutput extracts location in character_updates and new_characters', () => {
  const raw = `<thinking>核對位置</thinking>
故事正文。
<character_updates>[{"name":"林夜","location":"大門玄關","outfit":"淋濕的外套"}]</character_updates>
<new_characters>[{"name":"管家周叔","role":"老管家","location":"二樓迴廊欄杆旁","status":"神色凝重"}]</new_characters>
<suggestions>走向玄關|詢問周叔|觀察大廳</suggestions>`;
  const parsed = parseAiOutput(raw);
  assert.equal(parsed.characterUpdates.length, 1);
  assert.equal(parsed.characterUpdates[0].location, '大門玄關');
  assert.equal(parsed.characterUpdates[0].outfit, '淋濕的外套');
  assert.equal(parsed.newCharacters.length, 1);
  assert.equal(parsed.newCharacters[0].location, '二樓迴廊欄杆旁');
});
