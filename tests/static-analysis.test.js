import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const JS_DIR = path.join(ROOT_DIR, 'js');
const INDEX_HTML_PATH = path.join(ROOT_DIR, 'index.html');

function collectJsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'vendor' || entry.name === 'node_modules') continue;
      out.push(...collectJsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      out.push(full);
    }
  }
  return out.sort();
}

const JS_FILES = collectJsFiles(JS_DIR);

const KEYWORDS = new Set([
  'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger',
  'default', 'delete', 'do', 'else', 'export', 'extends', 'false', 'finally',
  'for', 'function', 'if', 'import', 'in', 'instanceof', 'let', 'new', 'null',
  'of', 'return', 'static', 'super', 'switch', 'this', 'throw', 'true', 'try',
  'typeof', 'var', 'void', 'while', 'with', 'yield', 'async', 'as', 'from',
  'get', 'set'
]);

const KNOWN_GLOBALS = new Set([
  // JS built-ins
  'Array', 'Boolean', 'Date', 'Error', 'EvalError', 'Function', 'Infinity',
  'Intl', 'JSON', 'Map', 'Math', 'NaN', 'Number', 'Object', 'Promise', 'Proxy',
  'RangeError', 'ReferenceError', 'Reflect', 'RegExp', 'Set', 'String',
  'Symbol', 'SyntaxError', 'TypeError', 'URIError', 'WeakMap', 'WeakSet',
  'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent',
  'eval', 'globalThis', 'isFinite', 'isNaN', 'parseFloat', 'parseInt', 'undefined',
  'structuredClone', 'atob', 'btoa', 'queueMicrotask',
  // Browser / Web APIs
  'AbortController', 'AbortSignal', 'Blob', 'CSS', 'CustomEvent', 'DOMParser',
  'Element', 'Event', 'File', 'FileReader', 'FormData', 'HTMLElement', 'Headers',
  'IntersectionObserver', 'MutationObserver', 'Node', 'NodeFilter', 'Request',
  'ResizeObserver', 'Response', 'TextDecoder', 'TextEncoder', 'URL',
  'URLSearchParams', 'alert', 'cancelAnimationFrame', 'clearInterval',
  'clearTimeout', 'confirm', 'console', 'crypto', 'document', 'fetch', 'history',
  'localStorage', 'location', 'navigator', 'performance', 'prompt',
  'requestAnimationFrame', 'sessionStorage', 'setInterval', 'setTimeout', 'window',
  // App vendor globals
  'lucide'
]);

const REGEX_PREV_KEYWORDS = new Set([
  'return', 'throw', 'case', 'typeof', 'void', 'delete', 'in', 'instanceof',
  'of', 'await', 'yield', 'new', 'else', 'do'
]);

const REGEX_PREV_PUNCTS = new Set([
  '=', '==', '===', '!=', '!==', '+=', '-=', '*=', '/=', '%=', '**=',
  '&&=', '||=', '??=', '(', '[', '{', ',', ';', ':', '?', '!', '&', '|',
  '^', '~', '+', '-', '*', '/', '%', '<', '>', '<=', '>=', '&&', '||', '??',
  '=>', '...'
]);

export function tokenizeJs(code) {
  const tokens = [];
  let i = 0;
  let line = 1;
  const len = code.length;
  const templateStack = []; // tracks brace depth inside `${...}`

  const canBeRegex = () => {
    if (tokens.length === 0) return true;
    const prev = tokens[tokens.length - 1];
    if (prev.type === 'ident') return REGEX_PREV_KEYWORDS.has(prev.value);
    if (prev.type === 'punct') return REGEX_PREV_PUNCTS.has(prev.value);
    if (prev.type === 'tpl_head' || prev.type === 'tpl_mid') return true;
    return false;
  };

  const readTemplateSegment = (isHead) => {
    const startLine = line;
    let closed = false;
    let hasExpr = false;
    while (i < len) {
      const ch = code[i];
      if (ch === '\\') {
        if (code[i + 1] === '\n') line++;
        i += 2;
        continue;
      }
      if (ch === '`') {
        i++;
        closed = true;
        break;
      }
      if (ch === '$' && code[i + 1] === '{') {
        i += 2;
        hasExpr = true;
        break;
      }
      if (ch === '\n') line++;
      i++;
    }
    if (hasExpr) {
      tokens.push({ type: isHead ? 'tpl_head' : 'tpl_mid', value: '`', line: startLine });
      templateStack.push(0);
    } else {
      tokens.push({ type: isHead ? 'tpl_full' : 'tpl_tail', value: '`', line: startLine, closed });
    }
  };

  while (i < len) {
    const ch = code[i];
    if (ch === ' ' || ch === '\t' || ch === '\r') { i++; continue; }
    if (ch === '\n') { line++; i++; continue; }

    // Line comment
    if (ch === '/' && code[i + 1] === '/') {
      i += 2;
      while (i < len && code[i] !== '\n') i++;
      continue;
    }

    // Block comment
    if (ch === '/' && code[i + 1] === '*') {
      i += 2;
      while (i < len && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] === '\n') line++;
        i++;
      }
      i += 2;
      continue;
    }

    // Strings
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      const startLine = line;
      i++;
      while (i < len) {
        if (code[i] === '\\') {
          if (code[i + 1] === '\n') line++;
          i += 2;
          continue;
        }
        if (code[i] === '\n') line++;
        if (code[i] === quote) { i++; break; }
        i++;
      }
      tokens.push({ type: 'string', value: quote, line: startLine });
      continue;
    }

    // Template literal
    if (ch === '`') {
      i++;
      readTemplateSegment(true);
      continue;
    }

    // Regex literal
    if (ch === '/' && canBeRegex()) {
      const startLine = line;
      i++;
      let inClass = false;
      while (i < len) {
        const c = code[i];
        if (c === '\\') { i += 2; continue; }
        if (c === '[') { inClass = true; i++; continue; }
        if (c === ']') { inClass = false; i++; continue; }
        if (c === '/' && !inClass) { i++; break; }
        if (c === '\n') { line++; break; }
        i++;
      }
      while (i < len && /[a-z]/i.test(code[i])) i++;
      tokens.push({ type: 'regex', value: '//', line: startLine });
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(code[i + 1] || ''))) {
      const startLine = line;
      const start = i;
      while (i < len && /[0-9a-zA-Z_.]/.test(code[i])) {
        if ((code[i] === 'e' || code[i] === 'E') && (code[i + 1] === '+' || code[i + 1] === '-')) {
          i += 2;
          continue;
        }
        i++;
      }
      tokens.push({ type: 'number', value: code.slice(start, i), line: startLine });
      continue;
    }

    // Identifiers
    if (/[A-Za-z_$]/.test(ch)) {
      const startLine = line;
      const start = i;
      i++;
      while (i < len && /[A-Za-z0-9_$]/.test(code[i])) i++;
      tokens.push({ type: 'ident', value: code.slice(start, i), line: startLine });
      continue;
    }

    // Closing brace that ends a template expression
    if (ch === '}' && templateStack.length > 0 && templateStack[templateStack.length - 1] === 0) {
      templateStack.pop();
      i++;
      readTemplateSegment(false);
      continue;
    }

    if (ch === '{' && templateStack.length > 0) {
      templateStack[templateStack.length - 1]++;
    } else if (ch === '}' && templateStack.length > 0) {
      templateStack[templateStack.length - 1]--;
    }

    // Multi-char punctuation
    const three = code.slice(i, i + 3);
    const two = code.slice(i, i + 2);
    const multi3 = ['===', '!==', '...', '**=', '&&=', '||=', '??=', '>>>', '<<=', '>>='];
    const multi2 = ['=>', '?.', '==', '!=', '<=', '>=', '&&', '||', '??', '++', '--', '+=', '-=', '*=', '/=', '%=', '**', '<<', '>>'];
    if (multi3.includes(three)) {
      tokens.push({ type: 'punct', value: three, line });
      i += 3;
    } else if (multi2.includes(two)) {
      tokens.push({ type: 'punct', value: two, line });
      i += 2;
    } else {
      tokens.push({ type: 'punct', value: ch, line });
      i++;
    }
  }
  return tokens;
}

function findMatching(tokens, openIdx, openVal, closeVal) {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i++) {
    if (tokens[i].type === 'punct' && tokens[i].value === openVal) depth++;
    else if (tokens[i].type === 'punct' && tokens[i].value === closeVal) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return tokens.length - 1;
}

function extractBindingEntries(tokens, startIdx, endIdx) {
  // Extracts { name, idx } for declared variables from a pattern (ident, { a, b: c }, [x, ...y], with = default)
  const entries = [];
  let i = startIdx;
  while (i <= endIdx) {
    const t = tokens[i];
    if (t.type === 'punct' && t.value === '=') {
      let pDepth = 0;
      let bDepth = 0;
      let sDepth = 0;
      i++;
      while (i <= endIdx) {
        const cur = tokens[i];
        if (cur.type === 'punct') {
          if (cur.value === '(') pDepth++;
          else if (cur.value === ')') { if (pDepth === 0) break; pDepth--; }
          else if (cur.value === '{') bDepth++;
          else if (cur.value === '}') { if (bDepth === 0) break; bDepth--; }
          else if (cur.value === '[') sDepth++;
          else if (cur.value === ']') { if (sDepth === 0) break; sDepth--; }
          else if ((cur.value === ',' || cur.value === ';') && pDepth === 0 && bDepth === 0 && sDepth === 0) break;
        }
        i++;
      }
      continue;
    }
    if (t.type === 'punct' && t.value === '[') {
      const prev = tokens[i - 1];
      if (prev && prev.type === 'punct' && (prev.value === '{' || prev.value === ',')) {
        const next = findMatching(tokens, i, '[', ']');
        if (tokens[next + 1]?.type === 'punct' && tokens[next + 1].value === ':') {
          i = next + 2;
          continue;
        }
      }
    }
    if (t.type === 'ident' && !KEYWORDS.has(t.value)) {
      const next = tokens[i + 1];
      if (next?.type === 'punct' && next.value === ':') {
        i += 2;
        continue;
      }
      entries.push({ name: t.value, idx: i });
    }
    i++;
  }
  return entries;
}

function findDeclEnd(tokens, startIdx) {
  let pDepth = 0;
  let bDepth = 0;
  let sDepth = 0;
  for (let i = startIdx; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'punct') {
      if (t.value === '(') pDepth++;
      else if (t.value === ')') { if (pDepth === 0) return i - 1; pDepth--; }
      else if (t.value === '{') bDepth++;
      else if (t.value === '}') { if (bDepth === 0) return i - 1; bDepth--; }
      else if (t.value === '[') sDepth++;
      else if (t.value === ']') { if (sDepth === 0) return i - 1; sDepth--; }
      else if (t.value === ';' && pDepth === 0 && bDepth === 0 && sDepth === 0) return i - 1;
    }
  }
  return tokens.length - 1;
}

function extractVarDeclNames(tokens, kwIdx) {
  // Extracts bound names from `const/let/var ...` up to statement end (`;` or `in`/`of` or newline-free simple end)
  const names = [];
  let i = kwIdx + 1;
  while (i < tokens.length) {
    // Read single binding pattern up to `=` or `,` or `;` or `in`/`of`
    const patStart = i;
    let pDepth = 0;
    let bDepth = 0;
    let sDepth = 0;
    while (i < tokens.length) {
      const t = tokens[i];
      if (t.type === 'punct') {
        if (t.value === '(') pDepth++;
        else if (t.value === ')') { if (pDepth === 0) break; pDepth--; }
        else if (t.value === '{') bDepth++;
        else if (t.value === '}') { if (bDepth === 0) break; bDepth--; }
        else if (t.value === '[') sDepth++;
        else if (t.value === ']') { if (sDepth === 0) break; sDepth--; }
        else if (pDepth === 0 && bDepth === 0 && sDepth === 0 && (t.value === '=' || t.value === ',' || t.value === ';')) break;
      } else if (t.type === 'ident' && (t.value === 'in' || t.value === 'of') && pDepth === 0 && bDepth === 0 && sDepth === 0) {
        break;
      }
      i++;
    }
    if (i > patStart) {
      names.push(...extractBindingEntries(tokens, patStart, i - 1));
    }
    const cur = tokens[i];
    if (!cur) break;
    if (cur.type === 'punct' && cur.value === ',') { i++; continue; }
    if (cur.type === 'punct' && cur.value === '=') {
      // Skip initializer until `,` or `;` at depth 0 (or line-break ASI heuristic if needed)
      i++;
      pDepth = 0; bDepth = 0; sDepth = 0;
      while (i < tokens.length) {
        const t = tokens[i];
        if (t.type === 'punct') {
          if (t.value === '(') pDepth++;
          else if (t.value === ')') { if (pDepth === 0) break; pDepth--; }
          else if (t.value === '{') bDepth++;
          else if (t.value === '}') { if (bDepth === 0) break; bDepth--; }
          else if (t.value === '[') sDepth++;
          else if (t.value === ']') { if (sDepth === 0) break; sDepth--; }
          else if (pDepth === 0 && bDepth === 0 && sDepth === 0 && (t.value === ',' || t.value === ';')) break;
        }
        // Handle ASI on `const x = 1\nconst y = 2`
        if (pDepth === 0 && bDepth === 0 && sDepth === 0 && i > 0 && t.line > tokens[i - 1].line && t.type === 'ident' && ['const', 'let', 'var', 'function', 'class', 'export', 'import', 'if', 'for', 'while', 'switch', 'try', 'return', 'throw'].includes(t.value)) {
          return names;
        }
        i++;
      }
      if (tokens[i]?.type === 'punct' && tokens[i].value === ',') { i++; continue; }
    }
    break;
  }
  return names;
}

export function findUndefinedIdentifiers(code) {
  const tokens = tokenizeJs(code);

  // Pass 1: Build brace-block tree & collect declarations per block
  // Block 0 is module scope.
  const blocks = [{ start: 0, end: tokens.length - 1, parent: -1, decls: new Set() }];
  const openBraceToBlock = new Map();
  const blockStack = [0];

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'punct' && t.value === '{') {
      const parent = blockStack[blockStack.length - 1];
      const id = blocks.length;
      blocks.push({ start: i, end: tokens.length - 1, parent, decls: new Set() });
      openBraceToBlock.set(i, id);
      blockStack.push(id);
    } else if (t.type === 'punct' && t.value === '}') {
      const id = blockStack.pop();
      if (id !== undefined && id !== 0) blocks[id].end = i;
    }
  }

  // Track which `{` are object literals vs code blocks so block-scoped `const`/`let` inside `{ ... }` attach properly,
  // and track arrow expression bodies `x => expr` (without `{`).
  const tokenBlock = new Array(tokens.length).fill(0);
  {
    const st = [0];
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type === 'punct' && tokens[i].value === '{') {
        const bid = openBraceToBlock.get(i);
        if (bid !== undefined) st.push(bid);
        tokenBlock[i] = st[st.length - 1];
      } else if (tokens[i].type === 'punct' && tokens[i].value === '}') {
        tokenBlock[i] = st[st.length - 1];
        if (st.length > 1) st.pop();
      } else {
        tokenBlock[i] = st[st.length - 1];
      }
    }
  }

  // Pass 2: Collect declarations (imports, functions, classes, var/let/const, params, catch)
  const arrowExprScopes = []; // { start, end, decls: Set }
  const skipTokens = new Set(); // tokens that are declaration sites, import/export syntax, property keys, etc.

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const blk = blocks[tokenBlock[i]];

    if (t.type === 'ident' && t.value === 'import') {
      // Skip entire import statement and record local bindings in module scope
      if (tokens[i + 1]?.type === 'punct' && tokens[i + 1].value === '(') continue; // dynamic import()
      let j = i + 1;
      while (j < tokens.length) {
        const cur = tokens[j];
        if (cur.type === 'string') { skipTokens.add(j); j++; break; }
        if (cur.type === 'ident' && cur.value === 'from') { skipTokens.add(j); j++; continue; }
        if (cur.type === 'ident' && cur.value === 'as') {
          skipTokens.add(j);
          if (tokens[j + 1]?.type === 'ident') {
            blocks[0].decls.add(tokens[j + 1].value);
            skipTokens.add(j + 1);
            j += 2;
            continue;
          }
        }
        if (cur.type === 'ident' && !KEYWORDS.has(cur.value)) {
          // If followed by `as`, it's the exported name, not the local name
          if (tokens[j + 1]?.type === 'ident' && tokens[j + 1].value === 'as') {
            skipTokens.add(j);
          } else {
            blocks[0].decls.add(cur.value);
            skipTokens.add(j);
          }
        }
        j++;
      }
      i = j - 1;
      continue;
    }

    if (t.type === 'ident' && t.value === 'export') {
      // Handle `export { a, b as c } [from '...']`
      let j = i + 1;
      if (tokens[j]?.type === 'punct' && tokens[j].value === '{') {
        const close = findMatching(tokens, j, '{', '}');
        for (let k = j; k <= close; k++) skipTokens.add(k);
        if (tokens[close + 1]?.type === 'ident' && tokens[close + 1].value === 'from') {
          skipTokens.add(close + 1);
          skipTokens.add(close + 2);
        }
      } else if (tokens[j]?.type === 'punct' && tokens[j].value === '*') {
        // export * from '...'
        for (let k = j; k < Math.min(tokens.length, j + 5); k++) {
          skipTokens.add(k);
          if (tokens[k].type === 'string') break;
        }
      }
      continue;
    }

    if (t.type === 'ident' && (t.value === 'const' || t.value === 'let' || t.value === 'var')) {
      const names = extractVarDeclNames(tokens, i);
      // Attach to enclosing block (or `for (...)` header's following block)
      let targetBlk = blk;
      // Check if inside `for (const x ...)`
      for (let back = i - 1; back >= Math.max(0, i - 3); back--) {
        if (tokens[back].type === 'punct' && tokens[back].value === '(' && tokens[back - 1]?.type === 'ident' && tokens[back - 1].value === 'for') {
          const closeParen = findMatching(tokens, back, '(', ')');
          arrowExprScopes.push({ start: back + 1, end: closeParen - 1, decls: new Set(names.map(n => n.name)) });
          if (tokens[closeParen + 1]?.type === 'punct' && tokens[closeParen + 1].value === '{') {
            const bid = openBraceToBlock.get(closeParen + 1);
            if (bid !== undefined) targetBlk = blocks[bid];
          }
          break;
        }
      }
      for (const n of names) { targetBlk.decls.add(n.name); skipTokens.add(n.idx); }
      continue;
    }

    if (t.type === 'ident' && (t.value === 'function' || t.value === 'class')) {
      let j = i + 1;
      if (tokens[j]?.type === 'punct' && tokens[j].value === '*') j++;
      let fnName = null;
      if (tokens[j]?.type === 'ident' && !KEYWORDS.has(tokens[j].value)) {
        fnName = tokens[j].value;
        blk.decls.add(fnName);
        skipTokens.add(j);
        j++;
      }
      if (t.value === 'function' && tokens[j]?.type === 'punct' && tokens[j].value === '(') {
        const closeParen = findMatching(tokens, j, '(', ')');
        const params = extractBindingEntries(tokens, j + 1, closeParen - 1);
        for (const p of params) skipTokens.add(p.idx);
        if (tokens[closeParen + 1]?.type === 'punct' && tokens[closeParen + 1].value === '{') {
          const bid = openBraceToBlock.get(closeParen + 1);
          if (bid !== undefined) {
            if (fnName) blocks[bid].decls.add(fnName);
            for (const p of params) blocks[bid].decls.add(p.name);
          }
        }
      }
      continue;
    }

    if (t.type === 'ident' && t.value === 'catch' && tokens[i + 1]?.type === 'punct' && tokens[i + 1].value === '(') {
      const closeParen = findMatching(tokens, i + 1, '(', ')');
      const params = extractBindingEntries(tokens, i + 2, closeParen - 1);
      for (const p of params) skipTokens.add(p.idx);
      if (tokens[closeParen + 1]?.type === 'punct' && tokens[closeParen + 1].value === '{') {
        const bid = openBraceToBlock.get(closeParen + 1);
        if (bid !== undefined) {
          for (const p of params) blocks[bid].decls.add(p.name);
        }
      }
      continue;
    }

    // Arrow functions: `ident => ...` or `(...) => ...`
    if (t.type === 'punct' && t.value === '=>') {
      let params = [];
      const prev = tokens[i - 1];
      if (prev?.type === 'ident' && !KEYWORDS.has(prev.value)) {
        params = [{ name: prev.value, idx: i - 1 }];
      } else if (prev?.type === 'punct' && prev.value === ')') {
        // Find matching '('
        let depth = 0;
        let openIdx = -1;
        for (let k = i - 1; k >= 0; k--) {
          if (tokens[k].type === 'punct' && tokens[k].value === ')') depth++;
          else if (tokens[k].type === 'punct' && tokens[k].value === '(') {
            depth--;
            if (depth === 0) { openIdx = k; break; }
          }
        }
        if (openIdx !== -1) {
          params = extractBindingEntries(tokens, openIdx + 1, i - 2);
        }
      }
      for (const p of params) skipTokens.add(p.idx);
      if (tokens[i + 1]?.type === 'punct' && tokens[i + 1].value === '{') {
        const bid = openBraceToBlock.get(i + 1);
        if (bid !== undefined) {
          for (const p of params) blocks[bid].decls.add(p.name);
        }
      } else if (params.length > 0) {
        const exprEnd = findDeclEnd(tokens, i + 1);
        arrowExprScopes.push({ start: i + 1, end: exprEnd, decls: new Set(params.map(p => p.name)) });
      }
      continue;
    }
  }

  // Pass 3: Check all free identifier references
  const undefinedRefs = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type !== 'ident') continue;
    if (KEYWORDS.has(t.value) || KNOWN_GLOBALS.has(t.value)) continue;
    if (skipTokens.has(i)) continue;

    // Property access: `obj.prop` or `obj?.prop`
    const prev = tokens[i - 1];
    if (prev?.type === 'punct' && (prev.value === '.' || prev.value === '?.')) continue;

    // Object literal key or label: `key:` (as long as not ternary `cond ? a : b`)
    const next = tokens[i + 1];
    if (next?.type === 'punct' && next.value === ':') {
      if (prev?.type === 'punct' && (prev.value === '{' || prev.value === ',' || prev.value === ';' || prev.value === '}')) {
        continue;
      }
      if (!prev || prev.type === 'ident') {
        continue;
      }
    }

    // Class method definition: `methodName(...) {` inside a class body
    if (next?.type === 'punct' && next.value === '(' && prev?.type === 'punct' && (prev.value === '{' || prev.value === '}' || prev.value === ';')) {
      // Could be a method or a regular function call after `{` / `}` / `;`, only skip if followed by `) {`
      const closeP = findMatching(tokens, i + 1, '(', ')');
      if (tokens[closeP + 1]?.type === 'punct' && tokens[closeP + 1].value === '{') continue;
    }

    // Resolve against block chain + arrow expression scopes
    let resolved = false;
    for (const s of arrowExprScopes) {
      if (i >= s.start && i <= s.end && s.decls.has(t.value)) {
        resolved = true;
        break;
      }
    }
    if (!resolved) {
      let bid = tokenBlock[i];
      while (bid !== -1) {
        if (blocks[bid].decls.has(t.value)) {
          resolved = true;
          break;
        }
        bid = blocks[bid].parent;
      }
    }
    if (!resolved) {
      undefinedRefs.push({ name: t.value, line: t.line });
    }
  }
  return undefinedRefs;
}

function getExportedNames(code) {
  const exported = new Set();
  const reDecl = /export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  for (const m of code.matchAll(reDecl)) exported.add(m[1]);
  const reList = /export\s*\{([^}]+)\}/g;
  for (const m of code.matchAll(reList)) {
    for (const part of m[1].split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const asMatch = trimmed.match(/^[A-Za-z_$][A-Za-z0-9_$]*\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)$/);
      exported.add(asMatch ? asMatch[1] : trimmed);
    }
  }
  return exported;
}

test('all non-vendor JS files pass node --check syntax validation', () => {
  for (const file of JS_FILES) {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  }
});

test('all ESM relative imports resolve to existing files and exported symbols', () => {
  const exportCache = new Map();
  const readExports = (absPath) => {
    if (!exportCache.has(absPath)) {
      exportCache.set(absPath, getExportedNames(fs.readFileSync(absPath, 'utf8')));
    }
    return exportCache.get(absPath);
  };

  const issues = [];
  for (const file of JS_FILES) {
    const rel = path.relative(ROOT_DIR, file);
    const code = fs.readFileSync(file, 'utf8');
    // Strip comments before scanning static import statements
    const stripped = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    const importRe = /import\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]/g;
    for (const m of stripped.matchAll(importRe)) {
      const targetPath = path.resolve(path.dirname(file), m[2]);
      if (!fs.existsSync(targetPath)) {
        issues.push(`${rel}: missing import target ${m[2]}`);
        continue;
      }
      const exports = readExports(targetPath);
      for (const spec of m[1].split(',')) {
        const clean = spec.trim();
        if (!clean) continue;
        const importedName = clean.split(/\s+as\s+/)[0].trim();
        if (!exports.has(importedName)) {
          issues.push(`${rel}: '${importedName}' is not exported by ${m[2]}`);
        }
      }
    }
  }
  assert.deepEqual(issues, []);
});

test('no undefined identifier references (no-undef static check) across js/', () => {
  const issues = [];
  for (const file of JS_FILES) {
    const rel = path.relative(ROOT_DIR, file);
    const code = fs.readFileSync(file, 'utf8');
    const undefs = findUndefinedIdentifiers(code);
    for (const u of undefs) {
      issues.push(`${rel}:${u.line} -> ${u.name}`);
    }
  }
  assert.deepEqual(issues, []);
});

test('static analyzer catches missing import like isValidBaseUrl', () => {
  const sample = `
    import { state } from './state.js';
    export function check(url) {
      return isValidBaseUrl(url) ? state.ok : false;
    }
  `;
  const undefs = findUndefinedIdentifiers(sample);
  assert.deepEqual(undefs.map(u => u.name), ['isValidBaseUrl']);
});

test('all $() and getElementById() DOM IDs in js/ exist in index.html or templates', () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const knownIds = new Set(['saveIndicator']);
  for (const m of html.matchAll(/\bid\s*=\s*["']([^"']+)["']/g)) {
    knownIds.add(m[1]);
  }
  for (const file of JS_FILES) {
    const code = fs.readFileSync(file, 'utf8');
    for (const m of code.matchAll(/\bid\s*=\s*["']([^"'${}]+)["']/g)) {
      knownIds.add(m[1]);
    }
  }

  const missing = [];
  for (const file of JS_FILES) {
    const rel = path.relative(ROOT_DIR, file);
    const code = fs.readFileSync(file, 'utf8');
    if (rel === 'js/ui/dom.js') continue;
    for (const m of code.matchAll(/(?:\$\(|document\.getElementById\()\s*['"]([A-Za-z0-9_-]+)['"]\s*\)/g)) {
      const id = m[1];
      if (!knownIds.has(id)) {
        missing.push(`${rel}: #${id}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});
