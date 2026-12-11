import { sanitizeImportedScript } from '../js/storage.js';
import { parseAiOutput } from '../js/prompt-builder.js';
import { createSnapshotRecord, applyUndoLastTurn, compareSnapshotWithCurrent } from '../js/timeline.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DEFAULT_UI_PREFS, ensureScriptSummaryPages } from '../js/state.js';
import { generateMockThinkingAndReply } from '../js/providers/mock.js';

test('DEFAULT_UI_PREFS defaults showTokenDetails and dismissedOnboarding to false', () => {
  assert.equal(DEFAULT_UI_PREFS.showTokenDetails, false);
  assert.equal(DEFAULT_UI_PREFS.dismissedOnboarding, false);
});

test('ensureScriptSummaryPages aligns initial page title to active first act title', () => {
  const script = {
    id: 's-align',
    acts: [{ id: 'act-1', title: '第一幕', scene: '第一幕・起始場景', messages: [] }],
    activeActId: 'act-1',
    storySummary: ''
  };
  ensureScriptSummaryPages(script);
  assert.equal(script.summaryPages.length, 1);
  assert.equal(script.summaryPages[0].title, '第一幕');
});

test('generateMockThinkingAndReply uses gender-neutral wording and rotates narrative templates', async () => {
  const script = {
    id: 's-mock',
    title: '測試劇本',
    currentScene: '暮色・舊書店',
    clues: ['舊鑰匙'],
    characters: [{ id: 'c1', name: '蘇晚晴', role: '店主', active: true }],
    messages: [{ id: 'm1', role: 'user', content: '我推開木門走了進去。' }]
  };
  const r1 = await generateMockThinkingAndReply(script, script.messages[0], { updateStreamingDraft: () => {} });
  assert.doesNotMatch(r1.content, /他望向你|他向前傾身/);
  assert.match(r1.content, /對方/);

  script.messages.push({ id: 'm2', role: 'ai', content: r1.content });
  const m3 = { id: 'm3', role: 'user', content: '我詢問櫃檯上的舊鑰匙。' };
  script.messages.push(m3);
  const r2 = await generateMockThinkingAndReply(script, m3, { updateStreamingDraft: () => {} });
  assert.notEqual(r1.content, r2.content);
});

test('index.html has unified header-icon-btn on top-right tools and no remaining 回朔 typo', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /回朔/);
  assert.match(html, /id="btnCrossActSearch"[^>]*header-icon-btn/);
  assert.match(html, /id="btnUiSettings"[^>]*header-icon-btn/);
  assert.match(html, /id="btnThemeToggle"[^>]*header-icon-btn/);
  assert.match(html, /id="onboardingCard"/);
  assert.match(html, /id="starterTemplateBar"/);
  assert.match(html, /id="toggleShowTokenDetails"/);
});

test('parseAiOutput extracts unclosed and full-width suggestions/director_ideas tags instead of falling back', () => {
  const script = {
    id: 's-parse',
    currentScene: '雨夜・老宅',
    clues: ['生鏽鑰匙'],
    characters: [{ id: 'c1', name: '主角', active: true }, { id: 'c2', name: '蘇晚晴', active: true }]
  };
  const raw = `她輕輕關上門，轉身看著你。
<suggestions>追問她剛才藏起來的信封 | 檢查門鎖上的刮痕 | 轉身走向書架暗格
＜director_ideas＞窗外突然停電 | 門外響起急促腳步聲 | 書桌抽屜自動彈開`;
  const parsed = parseAiOutput(raw, '', script);
  assert.equal(parsed.content, '她輕輕關上門，轉身看著你。');
  assert.deepEqual(parsed.suggestions, ['追問她剛才藏起來的信封', '檢查門鎖上的刮痕', '轉身走向書架暗格']);
  assert.deepEqual(parsed.directorIdeas, ['窗外突然停電', '門外響起急促腳步聲', '書桌抽屜自動彈開']);
});

test('createSnapshotRecord keeps suggestions/directorIdeas on latest AI message while slimming older ones', () => {
  const script = {
    id: 's-snap',
    currentScene: '酒館',
    characters: [],
    clues: [],
    snapshots: [],
    messages: [
      { id: 'm1', role: 'ai', content: '開場', suggestions: ['舊1', '舊2', '舊3'], directorIdeas: ['舊導1'] },
      { id: 'm2', role: 'user', content: '點酒' },
      { id: 'm3', role: 'ai', content: '最新一段', suggestions: ['新1', '新2', '新3'], directorIdeas: ['新導1', '新導2'] }
    ]
  };
  const snap = createSnapshotRecord(script, '保留最新建議測試');
  assert.equal(snap.messages[0].suggestions, undefined);
  assert.deepEqual(snap.messages[2].suggestions, ['新1', '新2', '新3']);
  assert.deepEqual(snap.messages[2].directorIdeas, ['新導1', '新導2']);
});

test('parseAiOutput rescues unclosed <thinking> content when model output is truncated', () => {
  const script = { id: 's-trunc', currentScene: '酒館', clues: [], characters: [] };
  const truncated = '<thinking>她握緊了手中的信封，沒有立刻回答，只是望向窗外的雨夜。';
  const parsed = parseAiOutput(truncated, '', script);
  assert.equal(parsed.content, '她握緊了手中的信封，沒有立刻回答，只是望向窗外的雨夜。');
});

test('applyUndoLastTurn restores preTurnState characters and clues when present', () => {
  const script = {
    id: 's-undo',
    currentScene: '酒館',
    characters: [{ id: 'c1', name: '主角', status: '受傷' }],
    clues: ['舊線索', 'AI新增線索'],
    snapshots: [],
    messages: [
      { id: 'm1', role: 'ai', content: '開場' },
      { id: 'm2', role: 'user', content: '推門' },
      {
        id: 'm3',
        role: 'ai',
        content: '突襲',
        preTurnState: {
          characters: [{ id: 'c1', name: '主角', status: '正常' }],
          clues: ['舊線索']
        }
      }
    ]
  };
  const res = applyUndoLastTurn(script);
  assert.equal(res.ok, true);
  assert.equal(res.restoredState, true);
  assert.equal(res.restoredInput, '推門');
  assert.equal(script.characters[0].status, '正常');
  assert.deepEqual(script.clues, ['舊線索']);
});

test('sanitizeImportedScript preserves valid message IDs so branch comparison keeps shared prefix', () => {
  const exported = {
    title: '匯入分支測試',
    characters: [],
    acts: [{
      id: 'act-1',
      title: '第一幕',
      scene: '車站',
      messages: [
        { id: 'm_keep_1', role: 'ai', content: '第一段' },
        { id: 'm_keep_2', role: 'user', content: '第二段' },
        { id: 'm_keep_3', role: 'ai', content: '新分支結局' }
      ],
      snapshots: [{
        id: 'snap_1',
        label: '分支存檔',
        actId: 'act-1',
        messages: [
          { id: 'm_keep_1', role: 'ai', content: '第一段' },
          { id: 'm_keep_2', role: 'user', content: '第二段' },
          { id: 'm_old_3', role: 'ai', content: '舊分支結局' }
        ]
      }]
    }],
    activeActId: 'act-1'
  };
  const imported = sanitizeImportedScript(exported);
  const diff = compareSnapshotWithCurrent(imported, imported.snapshots[0].id);
  assert.equal(diff.sharedCount, 2);
});
