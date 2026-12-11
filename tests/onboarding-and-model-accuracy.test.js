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
