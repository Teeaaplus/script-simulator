import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');

test('homepage visual hygiene: no transition-all, no uppercase micro-labels, no em-dash in title', () => {
  assert.doesNotMatch(html, /transition-all/, 'index.html should not use transition-all');
  assert.doesNotMatch(css, /transition:\s*all\b/, 'css/app.css should not use transition: all');
  assert.doesNotMatch(html, /<title>[^<]*—[^<]*<\/title>/, '<title> should not contain em-dash');
  assert.doesNotMatch(html, /\buppercase\b/, 'index.html should avoid ALL CAPS uppercase micro-labels');
});

test('homepage layout polish: borderless sidebar sections, segmented mode switch, unified secondary tools & tabular-nums', () => {
  assert.match(html, /class="plot-sections-stack"/);
  assert.match(html, /class="plot-fold plot-section/);
  assert.match(html, /class="input-mode-segmented\b/);
  assert.match(html, /id="btnAutoContinue"[^>]*composer-tool-btn/);
  assert.match(html, /id="clueCountBadge"[^>]*tabular-nums/);
  assert.match(html, /brand-wordmark/);
  assert.match(css, /\.tabular-nums\s*\{[^}]*font-variant-numeric:\s*tabular-nums/);
});

test('updateUiPref clears customColorsEnabled when switching surfacePreset via btnThemeToggle or presets', () => {
  const bindingsSrc = fs.readFileSync(new URL('../js/ui/bindings.js', import.meta.url), 'utf8');
  assert.match(bindingsSrc, /if\s*\(patch\.customColorsEnabled === undefined && appState\.uiPrefs\.customColorsEnabled\)\s*\{\s*appState\.uiPrefs\.customColorsEnabled = false;/);
});

test('header brand badge is visible without uncompiled sm:flex and scriptSelector text is centered', () => {
  assert.match(html, /class="header-brand hidden md:flex/);
  assert.doesNotMatch(html, /class="[^"]*\bsm:flex(?:\s|")/);
  assert.match(css, /\.header-brand\s*\{\s*display:\s*flex;/);
  assert.match(css, /#scriptSelector\s*\{[^}]*text-align:\s*center;[^}]*text-align-last:\s*center;/);
});

test('script manager action grid, unified AI quick model grid, anti-godmoding tip, and 3-step sync code confirmation', () => {
  const aiSettingsSrc = fs.readFileSync(new URL('../js/ui/ai-settings.js', import.meta.url), 'utf8');
  const bindingsSrc = fs.readFileSync(new URL('../js/ui/bindings.js', import.meta.url), 'utf8');

  // Script Manager action grid & mobile summary no-wrap
  assert.match(html, /class="script-manager-actions-grid"/);
  assert.match(html, /class="script-action-btn/);
  assert.match(html, /class="script-manager-export-opt\b/);
  assert.match(css, /\.script-manager-actions-grid\s*\{/);
  assert.match(css, /\.script-action-btn\s*\{/);

  // Unified AI Settings quick models grid & active state sync
  assert.match(html, /class="[^"]*\bai-quick-models-block\b/);
  assert.match(html, /class="ai-quick-models-grid"/);
  assert.match(css, /\.ai-quick-pill\.is-selected\s*\{/);
  assert.match(aiSettingsSrc, /export function syncQuickModelSelection/);

  // Anti-godmoding tip & one-click button
  assert.match(html, /id="btnInsertNoGodmodeRule"/);
  assert.match(bindingsSrc, /btnInsertNoGodmodeRule/);
  assert.match(bindingsSrc, /嚴格玩家主控規則/);

  // Triple confirmation when overwriting existing sync code
  assert.match(bindingsSrc, /確認產生新同步碼（1 \/ 3）/);
  assert.match(bindingsSrc, /確認已備份舊同步碼（2 \/ 3）/);
  assert.match(bindingsSrc, /最後確認替換同步碼（3 \/ 3）/);
});
