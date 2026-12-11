// Markdown novel export, JSON backup download helpers, and clipboard copy
import { syncActiveActFromScript, formatActTitle, getCompiledStorySummary } from './state.js';

const exportHooks = {
  showToast: () => {}
};

export function setExportHooks(hooks = {}) {
  Object.assign(exportHooks, hooks);
}

export function buildScriptMarkdown(script, includeThinking = false) {
  let acts;
  if (Array.isArray(script.acts) && script.acts.length > 0) {
    syncActiveActFromScript(script);
    acts = script.acts;
  } else {
    acts = [{
      title: '第一幕',
      scene: script.currentScene || '',
      messages: Array.isArray(script.messages) ? script.messages : []
    }];
  }

  const lines = [
    `# ${script.title}`,
    '',
    `- **題材**：${script.genre || '未分類'}`,
    `- **最後場景**：${script.currentScene || '未設定'}`,
    '',
    '## 世界觀與背景',
    script.worldview || '（無）',
    ''
  ];
  const nonEmptyPages = Array.isArray(script.summaryPages)
    ? script.summaryPages.filter(p => p && String(p.content || '').trim())
    : [];
  if (nonEmptyPages.length > 0) {
    lines.push('## 前情提要');
    if (nonEmptyPages.length === 1 && /^(第 1 頁|第一幕)$/.test(String(nonEmptyPages[0].title || '').trim()) && nonEmptyPages[0].enabled !== false) {
      lines.push(String(nonEmptyPages[0].content).trim(), '');
    } else {
      nonEmptyPages.forEach(p => {
        const tag = p.enabled === false ? '（已封存）' : '';
        lines.push(`### ${String(p.title || '摘要').trim()}${tag}`, String(p.content).trim(), '');
      });
    }
  } else {
    const compiledSummary = getCompiledStorySummary(script);
    if (compiledSummary) lines.push('## 前情提要', compiledSummary, '');
  }
  lines.push('## 人物檔案');
  if (script.characters.length === 0) {
    lines.push('（無）', '');
  } else {
    script.characters.forEach(c => {
      lines.push(`- **${c.name}**（${c.role || '角色'}）${c.active ? '' : ' [場外]'}：${c.traits || c.motivation || ''}`);
    });
    lines.push('');
  }
  if (script.clues.length > 0) {
    lines.push('## 關鍵線索');
    script.clues.forEach((cl, i) => lines.push(`${i + 1}. ${cl}`));
    lines.push('');
  }
  lines.push('---', '');

  acts.forEach((act, actIdx) => {
    const actTitle = String(act.title || '').trim() || formatActTitle(actIdx + 1);
    lines.push(`## ${actTitle}`, '');
    if (act.scene && String(act.scene).trim()) {
      lines.push(`> 📍 **場景**：${String(act.scene).trim()}`, '');
    }
    const validMsgs = (Array.isArray(act.messages) ? act.messages : []).filter(m => m && !m.isError);
    if (validMsgs.length === 0) {
      lines.push('（本幕尚無劇情紀錄）', '');
      return;
    }
    validMsgs.forEach((m, idx) => {
      if (m.role === 'ai') {
        lines.push(`### 第 ${idx + 1} 節${m.timestamp ? ` · ${m.timestamp}` : ''}`);
        if (includeThinking && m.thinking) {
          lines.push('', `> **AI 思考**：${String(m.thinking).replace(/\n/g, '\n> ')}`);
        }
        lines.push('', m.content || '', '');
      } else if (m.role === 'director') {
        if (includeThinking) lines.push(`> 🎬 **導演指令**：${m.content}`, '');
      } else {
        lines.push(`> **玩家行動**：${m.content}`, '');
      }
    });
  });

  return lines.join('\n');
}

export function downloadTextFile(filename, content, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportScriptAsMarkdown(script, includeThinking = false) {
  const filename = `${(script.title || 'story').replace(/[\\/:*?"<>|]/g, '_')}.md`;
  downloadTextFile(filename, buildScriptMarkdown(script, includeThinking), 'text/markdown;charset=utf-8');
}

export function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text)
      .then(() => exportHooks.showToast('已複製內容到剪貼簿', 'success'))
      .catch(() => fallbackCopy(text));
  } else {
    fallbackCopy(text);
  }
}

export function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    exportHooks.showToast('已複製內容到剪貼簿', 'success');
  } catch {
    exportHooks.showToast('複製失敗，請手動選取', 'error');
  }
  ta.remove();
}
