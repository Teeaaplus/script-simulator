import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appState,
  DEFAULT_SCRIPTS,
  ensureScriptSummaryPages,
  getCompiledStorySummary,
  getActiveSummaryPage,
  switchSummaryPage,
  createSummaryPage,
  updateSummaryPageContent,
  renameSummaryPage,
  toggleSummaryPageEnabled,
  deleteSummaryPage
} from '../js/state.js';
import { sanitizeImportedScript } from '../js/storage.js';
import { buildSystemPrompt } from '../js/prompt-builder.js';
import { buildScriptMarkdown } from '../js/export.js';
import { handleAutoSummarize } from '../js/story-engine.js';

function makeFreshScript() {
  const s = structuredClone(DEFAULT_SCRIPTS[0]);
  delete s.summaryPages;
  delete s.activeSummaryPageId;
  s.storySummary = '';
  return s;
}

test('legacy storySummary migrates into summaryPages via ensureScriptSummaryPages and sanitizeImportedScript', () => {
  const legacy = makeFreshScript();
  legacy.storySummary = '舊的精彩摘要內容';
  ensureScriptSummaryPages(legacy);

  assert.equal(legacy.summaryPages.length, 1);
  assert.equal(legacy.summaryPages[0].title, '第 1 頁');
  assert.equal(legacy.summaryPages[0].content, '舊的精彩摘要內容');
  assert.equal(legacy.summaryPages[0].enabled, true);
  assert.equal(getCompiledStorySummary(legacy), '舊的精彩摘要內容');

  const imported = sanitizeImportedScript({
    title: '匯入劇本',
    characters: [{ name: '主角' }],
    messages: [],
    storySummary: '匯入舊摘要'
  });
  assert.equal(imported.summaryPages.length, 1);
  assert.equal(imported.summaryPages[0].content, '匯入舊摘要');
  assert.equal(getCompiledStorySummary(imported), '匯入舊摘要');
});

test('summaryPages CRUD, archive toggle, and buildSystemPrompt compilation', () => {
  const script = makeFreshScript();
  script.storySummary = '核心背景：永夜之塔的秘密。';
  ensureScriptSummaryPages(script);

  const p1 = getActiveSummaryPage(script);
  renameSummaryPage(script, p1.id, '核心設定');
  const p2 = createSummaryPage(script, { title: '第一幕密函', content: '議會特使突襲，主角在書桌下安撫希爾薇婭。' });
  const p3 = createSummaryPage(script, { title: '過渡備忘', content: '路邊買了熱茶（可封存）。' });

  assert.equal(script.summaryPages.length, 3);
  assert.equal(getActiveSummaryPage(script).id, p3.id);

  // Archive p3 -> excluded from AI prompt but preserved in summaryPages
  const archivedP3 = toggleSummaryPageEnabled(script, p3.id);
  assert.equal(archivedP3.enabled, false);

  const prompt = buildSystemPrompt(script);
  assert.match(prompt, /### 【核心設定】\n核心背景：永夜之塔的秘密。/);
  assert.match(prompt, /### 【第一幕密函】\n議會特使突襲，主角在書桌下安撫希爾薇婭。/);
  assert.doesNotMatch(prompt, /路邊買了熱茶/);
  assert.equal(script.summaryPages[2].content, '路邊買了熱茶（可封存）。');

  // Switch, update, and delete
  assert.ok(switchSummaryPage(script, p1.id));
  updateSummaryPageContent(script, p1.id, '核心背景更新。');
  assert.match(getCompiledStorySummary(script), /核心背景更新。/);

  assert.ok(deleteSummaryPage(script, p3.id));
  assert.ok(deleteSummaryPage(script, p2.id));
  assert.equal(deleteSummaryPage(script, p1.id), null, 'must keep at least one summary page');
});

test('handleAutoSummarize fills blank first page, then creates new page without overwriting existing page', async () => {
  const origFetch = globalThis.fetch;
  const prevConfig = structuredClone(appState.aiConfig);
  const prevScripts = appState.scripts;
  const prevActiveId = appState.activeScriptId;

  const script = makeFreshScript();
  script.messages.push(
    { id: 'm1', role: 'user', content: '我潛入書房查看密函。' },
    { id: 'm2', role: 'ai', content: '希爾薇婭壓低聲音示意你躲到書桌下。' }
  );
  ensureScriptSummaryPages(script);

  const sentPrompts = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    sentPrompts.push(body.messages[0].content);
    const reply = sentPrompts.length === 1
      ? '【永久核心事實】\n1. 希爾薇婭暗中庇護主角。\n【近期章節進展】\n1. 躲在書桌下化解特使盤查。'
      : '【新增核心定局】\n1. 取得密函副本。\n【本段劇情進展】\n1. 特使撤離，兩人決定夜探鐘樓。';
    return new Response(
      JSON.stringify({ choices: [{ message: { content: reply } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    appState.scripts = [script];
    appState.activeScriptId = script.id;
    appState.aiConfig.provider = 'openai';
    appState.aiConfig.baseUrl = 'https://api.openai.com/v1';
    appState.aiConfig.apiKeysByBaseUrl['https://api.openai.com/v1'] = 'sk-test-summary';

    const ok1 = await handleAutoSummarize();
    assert.equal(ok1, true);
    assert.equal(script.summaryPages.length, 1);
    assert.match(script.summaryPages[0].content, /希爾薇婭暗中庇護主角/);

    // Second summarize must create a new page and preserve page 1 untouched
    const ok2 = await handleAutoSummarize({ pageTitle: '第二幕摘要' });
    assert.equal(ok2, true);
    assert.equal(script.summaryPages.length, 2);
    assert.match(script.summaryPages[0].content, /希爾薇婭暗中庇護主角/, 'page 1 must not be overwritten');
    assert.equal(script.summaryPages[1].title, '第二幕摘要');
    assert.match(script.summaryPages[1].content, /夜探鐘樓/);
    assert.match(sentPrompts[1], /已有前情提要（將保留於舊分頁，勿重複）/);
    assert.match(sentPrompts[1], /希爾薇婭暗中庇護主角/);
  } finally {
    globalThis.fetch = origFetch;
    appState.aiConfig = prevConfig;
    appState.scripts = prevScripts;
    appState.activeScriptId = prevActiveId;
  }
});

test('buildScriptMarkdown exports multi-page summaries and marks archived pages', () => {
  const script = makeFreshScript();
  ensureScriptSummaryPages(script);
  updateSummaryPageContent(script, script.summaryPages[0].id, '第一頁摘要');
  const p2 = createSummaryPage(script, { title: '第二頁', content: '第二頁摘要', enabled: false });

  const md = buildScriptMarkdown(script, false);
  assert.match(md, /## 前情提要/);
  assert.match(md, /### 第 1 頁\n第一頁摘要/);
  assert.match(md, /### 第二頁（已封存）\n第二頁摘要/);
  assert.equal(p2.enabled, false);
});
