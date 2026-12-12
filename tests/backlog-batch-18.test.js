import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SURFACE_PRESETS } from '../js/state.js';
import { resolveOpenaiReasoningEffort } from '../js/providers/openai.js';
import {
  buildExternalImportPrompt,
  buildInternalImportPrompt,
  extractJsonFromAiReply,
  convertParsedImportToScript
} from '../js/script-importer.js';

test('batch18 #1 & #2: btnKvSyncDelete sits beside pull, ai-preset-bar.hidden hides cleanly, and presets keep only OpenAI/Groq/Local', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');

  const delMatch = html.match(/<button[^>]*id="btnKvSyncDelete"[^>]*>/);
  assert.ok(delMatch, 'btnKvSyncDelete button exists');
  assert.ok(!delMatch[0].includes('ml-auto'), 'btnKvSyncDelete should not have ml-auto');

  assert.match(css, /\.ai-preset-bar\.hidden\s*\{\s*display:\s*none;/);
  assert.match(css, /\.bg-violet-500\s*\{\s*background-color:\s*#8b5cf6;/);

  const presetWrapMatch = html.match(/<div id="openaiPresetsWrap"[\s\S]*?<\/div>/);
  assert.ok(presetWrapMatch, 'openaiPresetsWrap exists');
  const wrap = presetWrapMatch[0];
  assert.ok(wrap.includes('data-preset-key="openai"'));
  assert.ok(wrap.includes('data-preset-key="groq"'));
  assert.ok(wrap.includes('data-preset-key="local"'));
  assert.ok(!wrap.includes('(免費快)'), 'Groq button should omit (免費快)');
  assert.ok(!wrap.includes('data-preset-key="deepseek"'));
  assert.ok(!wrap.includes('data-preset-key="openrouter"'));
  assert.ok(!wrap.includes('data-preset-key="meta"'));
});

test('batch18 #3: resolveOpenaiReasoningEffort maps Groq gpt-oss, qwen3, OpenAI reasoning models, and auto safely', () => {
  assert.equal(resolveOpenaiReasoningEffort('openai/gpt-oss-120b', 'low', { isGroq: true }), 'low');
  assert.equal(resolveOpenaiReasoningEffort('openai/gpt-oss-20b', 'high', { isGroq: true }), 'high');
  assert.equal(resolveOpenaiReasoningEffort('openai/gpt-oss-120b', 'auto', { isGroq: true }), null);

  assert.equal(resolveOpenaiReasoningEffort('qwen/qwen3.8-27b', 'low', { isGroq: true }), null);
  assert.equal(resolveOpenaiReasoningEffort('qwen/qwen3.8-27b', 'medium', { isGroq: true }), 'default');
  assert.equal(resolveOpenaiReasoningEffort('qwen/qwen3.8-27b', 'high', { isGroq: true }), 'default');
  assert.equal(resolveOpenaiReasoningEffort('llama-3.3-70b-versatile', 'high', { isGroq: true }), null);

  assert.equal(resolveOpenaiReasoningEffort('gpt-6-luna', 'medium', { isGroq: false }), 'medium');
  assert.equal(resolveOpenaiReasoningEffort('o3-mini', 'high', { isGroq: false }), 'high');
  assert.equal(resolveOpenaiReasoningEffort('local-model', 'high', { isGroq: false }), null);
});

test('batch18 #4 & #5: 3 dark themes redesigned with distinct accents while preserving light themes, and local model uses violet dot', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const bindings = fs.readFileSync(new URL('../js/ui/bindings.js', import.meta.url), 'utf8');

  assert.equal(SURFACE_PRESETS.midnight.canvas, '#0b131e');
  assert.equal(SURFACE_PRESETS.midnight.accent, '#38bdf8');
  assert.equal(SURFACE_PRESETS.obsidian.canvas, '#0b1411');
  assert.equal(SURFACE_PRESETS.obsidian.accent, '#34d399');
  assert.equal(SURFACE_PRESETS['sepia-dark'].canvas, '#15110e');
  assert.equal(SURFACE_PRESETS['sepia-dark'].accent, '#e09145');

  // Light themes preserved untouched
  assert.equal(SURFACE_PRESETS['slate-light'].canvas, '#f4f6fa');
  assert.equal(SURFACE_PRESETS.parchment.canvas, '#efe8da');

  assert.ok(html.includes('深海墨藍'));
  assert.ok(html.includes('深林松煙'));
  assert.ok(html.includes('深焙古卷'));
  assert.ok(bindings.includes("isLocalBaseUrl(u) ? 'bg-violet-500' : 'bg-emerald-500'"));
});

test('batch18 #6: script-importer builds external/internal prompts, strips thinking/fences, and converts arbitrary JSON to sanitized script', () => {
  const extEmpty = buildExternalImportPrompt('');
  assert.ok(extEmpty.includes('劇本推演工坊'));
  assert.ok(extEmpty.includes('請在此貼上你的原始劇本或人物設定'));

  const extWithRaw = buildExternalImportPrompt('角色：沈青衣，劍修');
  assert.ok(extWithRaw.includes('沈青衣'));

  const intPrompt = buildInternalImportPrompt('古風修仙設定');
  assert.ok(intPrompt.includes('古風修仙設定'));
  assert.throws(() => buildInternalImportPrompt('   '));

  const messyReply = `<thinking>先整理欄位</thinking>
\`\`\`json
{
  "title": "霜雪劍閣",
  "setting": "群雄割據的修仙界",
  "scene": "青雲峰山門",
  "summary": "大比前夕暗流湧動",
  "clues": ["失蹤的掌門玉佩"],
  "characters": [
    { "name": "沈青衣", "role": "青雲宗弟子", "avatar": "⚔️", "personality": "冷靜重諾", "outfit": "月白劍袍" },
    { "name": "陸昭", "role": "外門長老", "active": false }
  ],
  "opening": "晨霧籠罩青雲峰，鐘聲自大殿深處傳來。"
}
\`\`\``;

  const parsed = extractJsonFromAiReply(messyReply);
  const script = convertParsedImportToScript(parsed);
  assert.equal(script.title, '霜雪劍閣');
  assert.equal(script.characters.length, 2);
  assert.equal(script.characters[0].name, '沈青衣');
  assert.equal(script.characters[0].active, true);
  assert.equal(script.characters[1].active, false);
  assert.deepEqual(script.clues, ['失蹤的掌門玉佩']);
  assert.equal(script.acts.length, 1);
  assert.equal(script.acts[0].messages.length, 1);
  assert.match(script.acts[0].messages[0].content, /晨霧籠罩青雲峰/);
});
