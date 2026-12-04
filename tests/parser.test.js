import test from 'node:test';
import assert from 'node:assert/strict';
import {
  splitSuggestionItems,
  extractLiveStreamPreview,
  parseAiOutput,
  buildSystemPrompt
} from '../js/prompt-builder.js';
import { normalizeClaudeMessages } from '../js/providers/claude.js';
import { DEFAULT_SCRIPTS } from '../js/state.js';

test('splitSuggestionItems handles pipes, full-width pipes, newlines, and bullets', () => {
  const res = splitSuggestionItems('1. 檢查懷錶 | 2. 追問線索｜- 觀察窗外\n4. 多餘的第四項');
  assert.deepEqual(res, ['檢查懷錶', '追問線索', '觀察窗外']);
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
