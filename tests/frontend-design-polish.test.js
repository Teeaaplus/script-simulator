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
